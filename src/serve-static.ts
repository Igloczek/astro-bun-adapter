import { realpath, stat } from "node:fs/promises";
import path from "node:path";

import type { BaseApp } from "astro/app";

import { resolveClientDir } from "./shared.js";
import type { BunAppHeadersJson, Options } from "./types.js";

function prependForwardSlash(value: string) {
  return value.startsWith("/") ? value : `/${value}`;
}

function hasFileExtension(value: string) {
  return /\/[^/]+\.\w+$/.test(value);
}

function isInternalPath(value: string) {
  const prefix = value.slice(0, 2).replaceAll("\\", "/");
  return (
    new Set(["/_", "/@", "/.", "//"]).has(prefix) && !/^\/{2,}$/.test(value)
  );
}

/**
 * Browsers read `//host` and `/\\host` as another host, so such a path must
 * never be echoed into `Location`.
 */
function isSchemeRelativePath(value: string) {
  return value.slice(0, 2).replaceAll("\\", "/") === "//";
}

function isInside(root: string, candidate: string) {
  return candidate === root || candidate.startsWith(`${root}${path.sep}`);
}

async function safePath(root: string, requestPath: string) {
  const relativePath = requestPath.replace(/^[/\\]+/, "");
  const lexicalPath = path.resolve(root, relativePath);
  if (!isInside(root, lexicalPath)) return undefined;

  try {
    const resolvedPath = await realpath(lexicalPath);
    if (!isInside(root, resolvedPath)) return undefined;
    return { path: resolvedPath, stat: await stat(resolvedPath) };
  } catch {
    return undefined;
  }
}

function redirect(location: string) {
  return new Response(null, { status: 301, headers: { Location: location } });
}

function matchesIfNoneMatch(value: string, etag: string) {
  const weakTag = etag.replace(/^W\//, "");
  return (
    value === "*" ||
    value
      .split(",")
      .some((candidate) => candidate.trim().replace(/^W\//, "") === weakTag)
  );
}

function isNotModified(request: Request, etag: string, modified: Date) {
  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch !== null) return matchesIfNoneMatch(ifNoneMatch, etag);

  const ifModifiedSince = request.headers.get("if-modified-since");
  if (!ifModifiedSince) return false;
  const modifiedSince = new Date(ifModifiedSince);
  return (
    !Number.isNaN(modifiedSince.valueOf()) &&
    Math.trunc(modified.valueOf() / 1000) <=
      Math.trunc(modifiedSince.valueOf() / 1000)
  );
}

type ParsedRange =
  | { kind: "range"; start: number; end: number }
  | { kind: "unsatisfiable" }
  | { kind: "ignore" }
  | undefined;

function parseRange(value: string | null, size: number): ParsedRange {
  if (!value) return undefined;
  if (!value.startsWith("bytes=") || value.includes(","))
    return { kind: "ignore" };

  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match) return { kind: "ignore" };
  const startValue = match[1] ?? "";
  const endValue = match[2] ?? "";
  if (!startValue && !endValue) return { kind: "ignore" };

  let start: number;
  let end: number;
  if (!startValue) {
    const suffixLength = Number(endValue);
    if (
      !Number.isSafeInteger(suffixLength) ||
      suffixLength <= 0 ||
      size === 0
    ) {
      return { kind: "unsatisfiable" };
    }
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(startValue);
    end = endValue ? Number(endValue) : size - 1;
  }

  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    start >= size ||
    end < start
  ) {
    return { kind: "unsatisfiable" };
  }
  return { kind: "range", start, end: Math.min(end, size - 1) };
}

function matchesIfRange(value: string | null, etag: string, modified: Date) {
  if (!value) return true;
  if (value.startsWith('"') || value.startsWith("W/")) {
    return !value.startsWith("W/") && value === etag;
  }
  const date = new Date(value);
  return (
    !Number.isNaN(date.valueOf()) &&
    Math.trunc(modified.valueOf() / 1000) <= Math.trunc(date.valueOf() / 1000)
  );
}

async function fileResponse(
  root: string,
  requestPath: string,
  headers: Headers,
  request: Request,
) {
  const candidate = await safePath(root, requestPath);
  if (!candidate?.stat.isFile()) return undefined;

  const file = Bun.file(candidate.path);
  const modified = candidate.stat.mtime;
  const size = candidate.stat.size;
  const etag = `W/"${size.toString(16)}-${Math.trunc(modified.valueOf()).toString(16)}"`;
  headers.set("Accept-Ranges", "bytes");
  headers.set("ETag", etag);
  headers.set("Last-Modified", modified.toUTCString());
  headers.set("Content-Length", size.toString());
  if (file.type && !headers.has("Content-Type"))
    headers.set("Content-Type", file.type);

  if (isNotModified(request, etag, modified)) {
    headers.delete("Content-Length");
    return new Response(null, { status: 304, headers });
  }

  const parsedRange = matchesIfRange(
    request.headers.get("if-range"),
    etag,
    modified,
  )
    ? parseRange(request.headers.get("range"), size)
    : { kind: "ignore" as const };

  if (parsedRange?.kind === "unsatisfiable") {
    headers.delete("Content-Length");
    headers.delete("Cache-Control");
    headers.set("Content-Range", `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  if (parsedRange?.kind === "range") {
    const length = parsedRange.end - parsedRange.start + 1;
    headers.set("Content-Length", length.toString());
    headers.set(
      "Content-Range",
      `bytes ${parsedRange.start}-${parsedRange.end}/${size}`,
    );
    return new Response(
      request.method === "HEAD"
        ? null
        : file.slice(parsedRange.start, parsedRange.end + 1),
      { status: 206, headers },
    );
  }

  // Bun automatically applies a single Range header to BunFile responses.
  // Use its stream when RFC semantics require us to ignore that header.
  const body =
    parsedRange?.kind === "ignore" && request.headers.has("range")
      ? file.stream()
      : file;
  return new Response(request.method === "HEAD" ? null : body, { headers });
}

/** These formats write the page `/about` to `about.html`. */
function writesFlatPages(app: BaseApp) {
  const { buildFormat } = app.manifest;
  return buildFormat === "file" || buildFormat === "preserve";
}

// Astro writes these to `404.html` even with `build.format: "directory"`.
const STATUS_PAGES = new Set(["/404", "/500", "/3xx"]);

/**
 * Finds the headers `_headers.json` holds for the page a file of the client
 * output was built from. Keys are indexed once and matched as written: a route
 * can itself end in `.html` or `/index`.
 */
export function staticHeadersLookup(
  app: BaseApp,
  client: string,
  headersMap: BunAppHeadersJson | undefined,
) {
  const byRoute = new Map(
    headersMap?.map(({ pathname, headers }) => [
      prependForwardSlash(pathname).replace(/(?<=.)\/$/, ""),
      headers,
    ]),
  );
  const { buildFormat } = app.manifest;

  const routeOf = async (file: string): Promise<string | undefined> => {
    if (file === "/index.html") return "/";
    const flat = file.slice(0, -".html".length);
    const index = file.endsWith("/index.html")
      ? file.slice(0, -"/index.html".length)
      : undefined;

    if (buildFormat === "file") return flat;
    if (buildFormat !== "preserve") {
      return index ?? (STATUS_PAGES.has(flat) ? flat : undefined);
    }
    if (!index || !byRoute.has(index)) return flat;
    // `a/index.html` is the page `/a` from `a/index.astro`, unless `/a` has a
    // file of its own: then it is the page `/a/index` from `a/[slug].astro`.
    const ownFile = `${index}.html`;
    const hasOwnFile =
      (await Bun.file(path.join(client, ownFile)).exists()) &&
      (await routeOf(ownFile)) === index;
    return hasOwnFile ? flat : index;
  };

  return async (file: string) => {
    if (byRoute.size === 0 || !file.endsWith(".html")) return [];
    return byRoute.get((await routeOf(file)) ?? "") ?? [];
  };
}

function isDotfilePath(value: string) {
  return value
    .split("/")
    .some((segment) => segment.startsWith(".") && segment !== ".well-known");
}

/**
 * Decodes each segment of a still-encoded path on its own, so `%2F`, `%5C`
 * and `%00` inside a name can never become a separator or reach the file
 * system, then normalizes the result. Returns `undefined` for such a path or
 * a malformed encoding.
 */
function decodePathname(value: string) {
  const segments: string[] = [];
  for (const segment of value.split("/")) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return undefined;
    }
    if (/[/\\\0]/.test(decoded)) return undefined;
    segments.push(decoded);
  }
  return path.posix.normalize(prependForwardSlash(segments.join("/")));
}

export function createStaticHandler(
  app: BaseApp,
  options: Options,
  headersMap: BunAppHeadersJson | undefined,
) {
  const client = resolveClientDir(options);
  const clientRoot = realpath(client);
  const flatPages = writesFlatPages(app);
  const staticHeadersFor = staticHeadersLookup(app, client, headersMap);

  return async (request: Request): Promise<Response | undefined> => {
    if (request.method !== "GET" && request.method !== "HEAD") return undefined;

    const url = new URL(request.url);
    const urlPath = url.pathname;
    // One decoded, normalized path decides which files are looked up. The file
    // served then decides the dotfile check, its page's static headers and the
    // immutable header, so every path that reaches a file answers the same.
    // `urlPath` stays encoded and is only echoed into `Location`.
    const fsPath = decodePathname(app.removeBase(urlPath));
    if (fsPath === undefined) return undefined;

    const root = await clientRoot;
    const initialPath = await safePath(root, fsPath);
    const isDirectory = initialPath?.stat.isDirectory() ?? false;
    const hasSlash = urlPath.endsWith("/");
    let servesPage = false;

    switch (app.manifest.trailingSlash) {
      case "never":
        if (
          isDirectory &&
          urlPath !== "/" &&
          hasSlash &&
          !isSchemeRelativePath(urlPath)
        ) {
          return redirect(`${urlPath.slice(0, -1)}${url.search}`);
        }
        servesPage = hasSlash ? urlPath === "/" : isDirectory;
        break;
      case "ignore":
        servesPage = hasSlash || isDirectory;
        break;
      case "always":
        if (
          !hasSlash &&
          !hasFileExtension(urlPath) &&
          !isInternalPath(urlPath)
        ) {
          return redirect(`${urlPath}/${url.search}`);
        }
        servesPage = hasSlash;
        break;
    }
    // The app redirects or refuses a slash path with repeated slashes.
    if (hasSlash && urlPath.includes("//")) servesPage = false;

    const pagePath = fsPath.replace(/\/$/, "");
    const htmlFile = flatPages && pagePath ? [`${pagePath}.html`] : [];
    const indexFile = `${pagePath}/index.html`;
    // `about.html` can sit next to an `about/` directory of child pages, whose
    // `index.html` is then the page `/about/index`. But with "preserve",
    // `about/index.html` is usually the page `/about`, not `/about/index`.
    const indexFirst =
      app.manifest.buildFormat === "preserve" && pagePath.endsWith("/index");
    const pageFiles = indexFirst
      ? [indexFile, ...htmlFile]
      : [...htmlFile, indexFile];
    const candidates = servesPage
      ? [...pageFiles, pagePath]
      : [pagePath, ...(hasSlash ? [] : htmlFile)];

    for (const candidate of candidates) {
      if (isDotfilePath(candidate)) continue;
      const headers = new Headers();
      // `_headers.json` keys are decoded, like the candidates.
      for (const header of await staticHeadersFor(candidate)) {
        headers.set(header.key, header.value);
      }
      if (candidate.startsWith(`/${app.manifest.assetsDir}/`)) {
        headers.set("Cache-Control", "public, max-age=31536000, immutable");
      }
      const response = await fileResponse(root, candidate, headers, request);
      if (response) return response;
    }
    return undefined;
  };
}
