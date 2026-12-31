import { isIP } from "node:net";
import path from "node:path";

import { BaseApp } from "astro/app";

import { resolveClientDir } from "./shared.js";
import { staticHeadersLookup } from "./serve-static.js";
import type {
  StaticHeaders,
  BunRequestContext,
  Options,
  RequestHandler,
} from "./types.js";
import { surviveUnhandledRejections } from "./unhandled-rejections.js";

const FORWARDED_PROTOCOLS = new Set(["http", "https"]);
const PRERENDERED_ROUTE_TYPES = new Set(["page", "endpoint"]);

function firstForwardedValue(value: string | null) {
  const token = value?.split(",")[0]?.trim().toLowerCase();
  return token || undefined;
}

const DOTTED_ENDING = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/;
const MAPPED_IPV4 = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/;

function hexGroup(high: string, low: string) {
  return ((Number(high) << 8) | Number(low)).toString(16);
}

/**
 * One spelling per address, only for comparing. A server that listens on `::`
 * sees IPv4 peers as `::ffff:10.0.1.5`, which is the same address as
 * `10.0.1.5`. An address with a zone (`fe80::1%eth0`) is kept as written: the
 * zone is part of it, and URLs can't hold one. A dotted ending is written in
 * hexadecimal first: Bun's URL parser rejects valid addresses such as
 * `fd00:1:2:3::10.0.1.5`.
 */
function comparableAddress(address: string) {
  if (isIP(address) !== 6 || address.includes("%")) return address;
  const hexadecimal = address.replace(
    DOTTED_ENDING,
    (_, a: string, b: string, c: string, d: string) =>
      `${hexGroup(a, b)}:${hexGroup(c, d)}`,
  );
  const ipv6 = new URL(`http://[${hexadecimal}]`).hostname.slice(1, -1);
  const mapped = MAPPED_IPV4.exec(ipv6);
  if (!mapped) return ipv6;
  return mapped
    .slice(1)
    .map((group) => Number.parseInt(group, 16))
    .flatMap((group) => [group >> 8, group & 0xff])
    .join(".");
}

/**
 * Resolves the last untrusted hop without trusting client-supplied headers.
 * Each proxy appends the address it saw, so only the entries that trusted
 * proxies appended count: the walk from the right ends at the first untrusted
 * address, or at the peer when an invalid entry comes first.
 */
export function resolveClientAddress(
  request: Request,
  peerAddress: string | undefined,
  trustedProxies: readonly string[],
) {
  if (!peerAddress || trustedProxies.length === 0) return peerAddress;

  const trusted = new Set(trustedProxies.map(comparableAddress));
  const isTrusted = (address: string) =>
    trusted.has(comparableAddress(address));
  if (!isTrusted(peerAddress)) return peerAddress;

  const forwarded = request.headers.get("x-forwarded-for")?.split(",") ?? [];
  const lastUntrusted = forwarded
    .map((entry) => entry.trim())
    .findLast((entry) => !isTrusted(entry));
  return lastUntrusted && isIP(lastUntrusted) ? lastUntrusted : peerAddress;
}

/** Apply `X-Forwarded-Proto` only. `X-Forwarded-Host` is ignored. */
export function applyForwardedOrigin(request: Request) {
  const proto = firstForwardedValue(request.headers.get("x-forwarded-proto"));
  if (!proto || !FORWARDED_PROTOCOLS.has(proto)) return request;

  const url = new URL(request.url);
  if (url.protocol === `${proto}:`) return request;

  url.protocol = `${proto}:`;
  return new Request(url, request);
}

/** Address this server can reach itself on, from its listening host. */
function selfHost(host: string | boolean) {
  if (host === false || host === "localhost") return "localhost";
  if (host === true || host === "" || host === "0.0.0.0") return "127.0.0.1";
  if (host === "::") return "[::1]";
  return isIP(host) === 6 ? `[${host}]` : host;
}

const FORWARDED_ORIGIN_HEADERS = [
  "x-forwarded-host",
  "x-forwarded-port",
  "x-forwarded-proto",
];

/**
 * Astro's generic image endpoint loads local sources by fetching them from
 * `request.url`'s origin, and Bun builds that origin from the client's `Host`
 * header. Unless the Host is trusted (it matches `security.allowedDomains`),
 * point image endpoint requests at this server itself so a forged Host cannot
 * make the server fetch from another host (SSRF). Forwarded origin headers are
 * dropped so Astro cannot re-apply them to the rewritten URL.
 */
export function applyImageEndpointOrigin(
  incoming: Request,
  serverUrl: URL,
  host: string | boolean,
  serverPort: number,
  hostTrusted: boolean,
) {
  if (hostTrusted) return incoming;

  const url = new URL(incoming.url);
  url.protocol = serverUrl.protocol;
  url.host = `${selfHost(host)}:${serverPort}`;
  const rewritten = new Request(url, incoming);
  for (const name of FORWARDED_ORIGIN_HEADERS) rewritten.headers.delete(name);
  return rewritten;
}

/** Marks what an image endpoint requests from its own site. */
const IMAGE_SOURCE_HEADER = "x-astro-bun-image-source";

/**
 * An image endpoint set in the config may request a local source from this
 * server with the headers it gets here. That request must carry the address
 * resolved here, not one the client wrote, and must not name the image
 * endpoint again.
 */
export function markImageRequest(
  incoming: Request,
  clientAddress: string | undefined,
) {
  const marked = new Request(incoming);
  marked.headers.set(IMAGE_SOURCE_HEADER, "1");
  if (clientAddress === undefined) marked.headers.delete("x-forwarded-for");
  else marked.headers.set("x-forwarded-for", clientAddress);
  return marked;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * Whether the app answers an image endpoint's request for a local source with
 * a redirect to another site, which is not a local source.
 */
export function redirectsImageSourceAway(
  request: Request,
  response: Response,
  siteUrl: URL,
) {
  if (
    !request.headers.has(IMAGE_SOURCE_HEADER) ||
    !REDIRECT_STATUSES.has(response.status)
  ) {
    return false;
  }
  const location = response.headers.get("location");
  return (
    location !== null &&
    URL.canParse(location, siteUrl) &&
    new URL(location, siteUrl).origin !== siteUrl.origin
  );
}

function refuseImageRequest() {
  return new Response("Invalid request", {
    status: 400,
    headers: { "Cache-Control": "no-store" },
  });
}

/**
 * Only a `Host` that matches `security.allowedDomains` may control
 * `request.url`. Anything else, including every Host when no allowlist is
 * configured, is replaced with `localhost:<serverPort>`, so a forged Host
 * cannot reach `Astro.url`, origin checks, or redirects.
 */
export function applyTrustedHost(
  request: Request,
  hostTrusted: boolean,
  serverPort: number,
) {
  if (hostTrusted) return request;

  const url = new URL(request.url);
  const fallbackHost = serverPort ? `localhost:${serverPort}` : "localhost";
  if (url.host === fallbackHost) return request;
  url.host = fallbackHost;
  return new Request(url, request);
}

/** Astro calls it, when set, on the request given to `app.render()`. */
const ABORT_REQUEST = Symbol.for("astro.abortRequest");

/**
 * Astro runs `GET` for a `HEAD` request and drops the body. This lets it abort
 * `request.signal` first, as on Node, so an endpoint that cleans up only on
 * that signal stops. Bun owns the signal of its own request, so the app gets
 * one that either side can abort. Not Astro's public API: a version that
 * doesn't know the hook never calls it.
 */
function withAbortHook(request: Request) {
  const controller = new AbortController();
  const abortable = new Request(request, {
    signal: AbortSignal.any([request.signal, controller.signal]),
  });
  Reflect.set(abortable, ABORT_REQUEST, () => controller.abort());
  return abortable;
}

async function readErrorPageFromDisk(
  client: string,
  status: 404 | 500,
  staticHeadersFor: ReturnType<typeof staticHeadersLookup>,
): Promise<Response | undefined> {
  for (const filePath of [`${status}.html`, `${status}/index.html`]) {
    const file = Bun.file(path.join(client, filePath));
    if (await file.exists()) {
      const headers = new Headers({
        "Content-Type": "text/html; charset=utf-8",
      });
      for (const header of staticHeadersFor(`/${filePath}`)) {
        headers.set(header.key, header.value);
      }
      return new Response(file, { headers });
    }
  }
}

/**
 * The port to assume when a middleware caller omits `serverPort`: `PORT`, which
 * hosts and dev proxies (Fly, Coolify, portless) set for the server to listen
 * on, then Astro's build-time `server.port`.
 */
export function defaultServerPort(port: number) {
  const value = Number(process.env.PORT);
  return Number.isInteger(value) && value > 0 && value <= 65_535 ? value : port;
}

export function createAppHandler(
  app: BaseApp,
  options: Options,
  headersMap?: StaticHeaders,
): RequestHandler {
  const client = resolveClientDir(options);
  const staticHeadersFor = staticHeadersLookup(headersMap);
  const fallbackServerPort = defaultServerPort(options.port);

  const prerenderedErrorPageFetch = async (url: URL | RequestInfo) => {
    const { pathname } = new URL(url instanceof Request ? url.url : url);
    if (
      pathname.endsWith("/404.html") ||
      pathname.endsWith("/404/index.html")
    ) {
      return (
        (await readErrorPageFromDisk(client, 404, staticHeadersFor)) ??
        new Response(null, { status: 404 })
      );
    }
    if (
      pathname.endsWith("/500.html") ||
      pathname.endsWith("/500/index.html")
    ) {
      return (
        (await readErrorPageFromDisk(client, 500, staticHeadersFor)) ??
        new Response(null, { status: 404 })
      );
    }
    return new Response(null, { status: 404 });
  };

  return async (request, context: BunRequestContext = {}) => {
    surviveUnhandledRejections();
    try {
      decodeURI(new URL(request.url).pathname);
    } catch {
      return new Response("Bad request.", { status: 400 });
    }

    try {
      const allowedDomains = app.getAllowedDomains();
      const forwarded = applyForwardedOrigin(request);
      const forwardedUrl = new URL(forwarded.url);
      // Decide once, on the client's Host, and reuse it for every rewrite.
      const hostTrusted =
        Boolean(allowedDomains?.length) &&
        BaseApp.validateForwardedHost(
          forwardedUrl.host,
          allowedDomains,
          forwardedUrl.protocol.slice(0, -1),
        );
      let incoming = applyTrustedHost(
        forwarded,
        hostTrusted,
        context.serverPort ?? fallbackServerPort,
      );
      const clientAddress = resolveClientAddress(
        incoming,
        context.clientAddress,
        options.trustedProxies,
      );
      // Include prerendered routes so static-mode redirects stay dynamic, but
      // re-match without them so a prerendered page or endpoint cannot shadow a
      // lower-priority on-demand route (or 500 on unknown params).
      let routeData = app.match(incoming, true);
      if (routeData?.prerender && PRERENDERED_ROUTE_TYPES.has(routeData.type)) {
        routeData = app.match(incoming);
      }
      if (
        routeData?.type === "endpoint" &&
        routeData.route === options.imageEndpointRoute
      ) {
        if (incoming.headers.has(IMAGE_SOURCE_HEADER)) {
          return refuseImageRequest();
        }
        incoming = markImageRequest(
          applyImageEndpointOrigin(
            incoming,
            new URL(request.url),
            options.host,
            context.serverPort ?? fallbackServerPort,
            hostTrusted,
          ),
          clientAddress,
        );
      }
      // Last: a rebuilt request would lose the hook.
      if (incoming.method === "HEAD") incoming = withAbortHook(incoming);
      const renderOptions = {
        addCookieHeader: true,
        ...(clientAddress === undefined ? {} : { clientAddress }),
        ...(context.locals === undefined ? {} : { locals: context.locals }),
        prerenderedErrorPageFetch,
      };

      const response = await app.render(
        incoming,
        routeData ? { ...renderOptions, routeData } : renderOptions,
      );
      if (
        options.imageEndpointRoute &&
        redirectsImageSourceAway(request, response, forwardedUrl)
      ) {
        app.adapterLogger.warn(
          `${forwardedUrl.pathname.slice(0, 200)} redirects to another site, so it can't be a local image source. Use the image's own URL.`,
        );
        return refuseImageRequest();
      }
      return response;
    } catch (error) {
      app.adapterLogger.error(`Could not render ${request.url}`);
      console.error(error);
      return new Response("Internal Server Error", { status: 500 });
    }
  };
}
