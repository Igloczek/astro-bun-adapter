import { afterEach, describe, expect, test } from "bun:test";

import type { BaseApp } from "astro/app";

import { createAppHandler } from "../../src/serve-app.ts";
import { createServer } from "../../src/standalone.ts";
import type { Options } from "../../src/types.ts";

const ABORT_REQUEST = Symbol.for("astro.abortRequest");

const servers: ReturnType<typeof createServer>[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.stop(true)));
});

function handlerFor(
  render: (request: Request) => Promise<Response>,
  { allowed = false, route = "/events" } = {},
) {
  return createAppHandler(
    {
      getAllowedDomains: () =>
        allowed ? [{ hostname: "example.com" }] : undefined,
      match: () => ({ type: "endpoint", route }),
      render,
    } as unknown as BaseApp,
    {
      client: "../client",
      host: "127.0.0.1",
      imageEndpointRoute: "/_image",
      port: 4321,
      server: "src",
      trustedProxies: new Array<string>(),
    } as Options,
  );
}

function abortHook(request: Request): unknown {
  return Reflect.get(request, ABORT_REQUEST);
}

describe("HEAD requests", () => {
  test.each([
    ["as received", { allowed: true }, {}],
    ["with an untrusted Host", {}, {}],
    [
      "behind an HTTPS proxy",
      { allowed: true },
      { "x-forwarded-proto": "https" },
    ],
    ["for an image endpoint", { route: "/_image" }, {}],
  ])(
    "let Astro abort the signal the app sees: %s",
    async (_, app, extraHeaders) => {
      const seen: boolean[] = [];
      const handle = handlerFor(async (request) => {
        const abort = abortHook(request);
        expect(request.method).toBe("HEAD");
        expect(request.headers.get("x-kept")).toBe("1");
        request.signal.addEventListener("abort", () => seen.push(true));
        expect(request.signal.aborted).toBe(false);
        (abort as () => void)();
        expect(request.signal.aborted).toBe(true);
        return new Response(null);
      }, app);
      const response = await handle(
        new Request("http://example.com/events", {
          method: "HEAD",
          headers: { "x-kept": "1", ...extraHeaders },
        }),
      );
      expect(response.status).toBe(200);
      expect(seen).toEqual([true]);
    },
  );

  test("still abort when the client leaves", async () => {
    const started = Promise.withResolvers<void>();
    const aborted = Promise.withResolvers<void>();
    const handle = handlerFor(async (request) => {
      request.signal.addEventListener("abort", () => aborted.resolve());
      started.resolve();
      await aborted.promise;
      return new Response(null);
    });
    const server = createServer(handle, "127.0.0.1", 0, { reusePort: false });
    servers.push(server);

    const client = new AbortController();
    const response = fetch(`http://127.0.0.1:${server.port}/events`, {
      method: "HEAD",
      signal: client.signal,
    }).catch(() => undefined);
    await started.promise;
    client.abort();
    await aborted.promise;
    await response;
  });

  test("are the only ones that get a signal of their own", async () => {
    const rendered: Request[] = [];
    const handle = handlerFor(
      async (request) => {
        rendered.push(request);
        return new Response("ok");
      },
      { allowed: true },
    );
    const request = new Request("http://example.com/events");
    await handle(request);
    expect(rendered[0]).toBe(request);
    expect(abortHook(request)).toBeUndefined();
  });
});
