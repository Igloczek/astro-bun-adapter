import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  link,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  writeFile,
  symlink,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { IntegrationResolvedRoute } from "astro";
import type { BaseApp } from "astro/app";

import { outputFile } from "../../src/page-files.ts";
import { createAppHandler } from "../../src/serve-app.ts";
import {
  createStaticHandler,
  readClientImage,
} from "../../src/serve-static.ts";
import { createStandaloneHandler } from "../../src/standalone.ts";
import type {
  BunAppHeadersJson,
  Options,
  StaticHeaders,
} from "../../src/types.ts";

/** A prerendered route as Astro's manifest lists it. */
function prerenderedRoute(
  pattern: string,
  { isIndex = false, type = "page" } = {},
) {
  // A static path has no parameters, a dynamic one has a capture group.
  const params = pattern.includes("(") ? ["param"] : [];
  return {
    routeData: {
      pattern: new RegExp(`^${pattern}\\/?$`),
      params,
      prerender: true,
      isIndex,
      type,
      fallbackRoutes: [],
    },
  };
}

/** Adds the file the build records for each path, unless the test names it. */
function withFiles(
  headers: (BunAppHeadersJson[number] & { file?: string })[],
  routes: ReturnType<typeof prerenderedRoute>[],
  format: "directory" | "file" | "preserve",
): StaticHeaders {
  return headers.map((entry) => {
    const route = routes.find(({ routeData }) =>
      routeData.pattern.test(entry.pathname),
    )?.routeData;
    const resolved = {
      type: route?.type ?? "page",
      origin: "project",
      entrypoint: `src/pages/${route?.isIndex ? "index" : "page"}.astro`,
    } as IntegrationResolvedRoute;
    return { file: outputFile(entry.pathname, resolved, format), ...entry };
  });
}

let client: string;
let outside: string;

beforeAll(async () => {
  outside = await realpath(
    await mkdtemp(path.join(os.tmpdir(), "astro-bun-static-")),
  );
  client = path.join(outside, "client");
  await mkdir(path.join(client, "_astro"), { recursive: true });
  await mkdir(path.join(client, ".well-known"), { recursive: true });
  await mkdir(path.join(client, "dir name"), { recursive: true });
  await mkdir(path.join(client, "zdjęcie"), { recursive: true });
  await mkdir(path.join(client, "built"), { recursive: true });
  await writeFile(path.join(client, "plain.txt"), "plain");
  await writeFile(path.join(client, "my file.txt"), "space");
  await writeFile(path.join(client, "zdjęcie.txt"), "non-ascii");
  await writeFile(path.join(client, "a+b.txt"), "plus");
  await writeFile(path.join(client, "_astro", "a b.js"), "asset");
  await writeFile(path.join(client, "dir name", "index.html"), "directory");
  await writeFile(path.join(client, "zdjęcie", "index.html"), "page");
  await writeFile(path.join(client, "built", "index.html"), "built");
  await writeFile(path.join(client, ".secret"), "secret");
  await writeFile(path.join(client, ".well-known", "security.txt"), "contact");
  await writeFile(path.join(outside, "outside.txt"), "outside");
});

afterAll(async () => {
  await rm(outside, { recursive: true, force: true });
});

// Astro writes `_headers.json` keys decoded, and matches decoded paths.
const headersMap = [
  { pathname: "/zdjęcie", headers: [{ key: "x-page", value: "zdjecie" }] },
  { pathname: "/built", headers: [{ key: "x-page", value: "built" }] },
];
const prerendered = new Set(["/zdjęcie"]);

type TrailingSlash = "never" | "ignore" | "always";
const handlers = new Map<
  TrailingSlash,
  ReturnType<typeof createStaticHandler>
>();

// One handler per mode, built once: each starts resolving the client
// directory, and a request that returns early never awaits it.
function handler(trailingSlash: TrailingSlash = "ignore") {
  let staticHandler = handlers.get(trailingSlash);
  if (!staticHandler) {
    const app = {
      removeBase: (value: string) => value,
      // `/built` stands for a prerendered page that an on-demand catch-all
      // also matches: the page's file is served, with its headers.
      match: (request: Request) =>
        prerendered.has(decodeURI(new URL(request.url).pathname))
          ? { prerender: true }
          : undefined,
      manifest: {
        trailingSlash,
        assetsDir: "_astro",
        buildFormat: "directory",
        routes: [],
      },
    } as unknown as BaseApp;
    // `server: "src"` stops the walk up from src/shared.ts at src/, and an
    // absolute `client` resolves to itself.
    const options = { server: "src", client } as Options;
    staticHandler = createStaticHandler(
      app,
      options,
      withFiles(headersMap, [], "directory"),
    );
    handlers.set(trailingSlash, staticHandler);
  }
  return staticHandler;
}

async function get(requestPath: string, trailingSlash?: TrailingSlash) {
  return handler(trailingSlash)(new Request(`http://localhost${requestPath}`));
}

describe("static files with percent-encoded names", () => {
  test("serves a plain name", async () => {
    const response = await get("/plain.txt");
    expect(await response?.text()).toBe("plain");
  });

  test.each([
    ["/my%20file.txt", "space"],
    ["/zdj%C4%99cie.txt", "non-ascii"],
    ["/a%2Bb.txt", "plus"],
    ["/a+b.txt", "plus"],
    ["/%70lain.txt", "plain"],
  ])("serves %s by its decoded name", async (requestPath, body) => {
    const response = await get(requestPath);
    expect(response?.status).toBe(200);
    expect(await response?.text()).toBe(body);
  });

  test("serves an encoded name under the assets directory as immutable", async () => {
    for (const requestPath of ["/_astro/a%20b.js", "/%5Fastro/a%20b.js"]) {
      const response = await get(requestPath);
      expect(response?.status).toBe(200);
      expect(await response?.text()).toBe("asset");
      expect(response?.headers.get("cache-control")).toContain("immutable");
    }
  });

  test("serves an encoded directory's index", async () => {
    const response = await get("/dir%20name", "never");
    expect(response?.status).toBe(200);
    expect(await response?.text()).toBe("directory");
  });

  test("keeps the .well-known exception for its encoded form", async () => {
    for (const requestPath of [
      "/.well-known/security.txt",
      "/%2Ewell-known/security.txt",
    ]) {
      const response = await get(requestPath);
      expect(await response?.text()).toBe("contact");
    }
  });

  test.each([
    "/.secret",
    "/%2Esecret",
    "/%2esecret",
    "/%2f.secret",
    "/x/..%2f.secret",
    "/..%2foutside.txt",
    "/..%2Foutside.txt",
    "/..%5coutside.txt",
    "/plain.txt%00",
    "/_astro/..%2f.secret",
    "/_astro%2fa%20b.js",
  ])("does not serve %s", async (requestPath) => {
    const response = await get(requestPath);
    expect(response).toBeUndefined();
  });

  test("leaves a malformed encoding to the caller", async () => {
    expect(await get("/%E0%A4%A.txt")).toBeUndefined();
  });
});

describe("static headers of a prerendered page", () => {
  test.each([
    "/zdj%C4%99cie",
    "/zdj%c4%99cie",
    "/zdj%C4%99cie/index.html",
    "/zdj%C4%99cie/ind%65x.html",
  ])("%s gets its page's headers", async (requestPath) => {
    const response = await get(requestPath);
    expect(await response?.text()).toBe("page");
    expect(response?.headers.get("x-page")).toBe("zdjecie");
  });

  test.each([
    "/built/index.html",
    "/%62uilt/index.html",
    "/built/ind%65x.html",
  ])(
    "%s gets the headers of the page it was written for",
    async (requestPath) => {
      const response = await get(requestPath);
      expect(await response?.text()).toBe("built");
      expect(response?.headers.get("x-page")).toBe("built");
    },
  );

  test("a page file served for an on-demand path keeps its headers", async () => {
    const response = await get("/built");
    expect(await response?.text()).toBe("built");
    expect(response?.headers.get("x-page")).toBe("built");
  });
});

describe("immutable Cache-Control of assets", () => {
  const immutable = "public, max-age=31536000, immutable";
  const asset = (init?: RequestInit) =>
    handler()(new Request("http://localhost/_astro/a%20b.js", init));

  test("stays on HEAD, 304 and 206 responses", async () => {
    const etag = (await asset())?.headers.get("etag") ?? "";
    for (const [init, status] of [
      [{ method: "HEAD" }, 200],
      [{ headers: { "if-none-match": etag } }, 304],
      [{ headers: { range: "bytes=0-1" } }, 206],
    ] as const) {
      const response = await asset(init);
      expect(response?.status).toBe(status);
      expect(response?.headers.get("cache-control")).toBe(immutable);
    }
  });

  test.each(["GET", "HEAD"])(
    "is not sent with a 416 for %s",
    async (method) => {
      const response = await asset({
        method,
        headers: { range: "bytes=999-" },
      });
      expect(response?.status).toBe(416);
      expect(response?.headers.get("content-range")).toBe("bytes */5");
      expect(response?.headers.get("cache-control")).toBeNull();
    },
  );
});

describe("prerendered error pages", () => {
  /** An app whose every request ends in the error page at `errorUrl`. */
  function errorApp(errorUrl: string | Request) {
    return {
      getAllowedDomains: () => [],
      match: () => undefined,
      removeBase: (value: string) => value,
      manifest: {
        trailingSlash: "ignore",
        assetsDir: "_astro",
        buildFormat: "directory",
        routes: [],
      },
      adapterLogger: console,
      render: (
        _request: Request,
        options: { prerenderedErrorPageFetch: typeof fetch },
      ) => options.prerenderedErrorPageFetch(errorUrl),
    } as unknown as BaseApp;
  }

  async function errorClient(files: Record<string, string>) {
    const directory = await mkdtemp(path.join(outside, "errors-"));
    for (const [name, body] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(directory, name)), {
        recursive: true,
      });
      await writeFile(path.join(directory, name), body);
    }
    return {
      server: "src",
      client: directory,
      trustedProxies: new Array<string>(),
    } as Options;
  }

  const errorHeaders = (suffix: string) =>
    [
      { pathname: "/", file: "/index.html", value: "home" },
      { pathname: "/docs/404", file: `/docs/404${suffix}`, value: "docs" },
      { pathname: "/404", file: `/404${suffix}`, value: "not found" },
      { pathname: "/500/", file: `/500${suffix}`, value: "failed" },
    ].map(({ value, ...entry }) => ({
      ...entry,
      headers: [{ key: "x-page", value }],
    }));

  test("reads one for a Request input", async () => {
    const handle = createAppHandler(
      errorApp(new Request("http://localhost/404.html")),
      await errorClient({ "404.html": "custom error" }),
    );
    const response = await handle(new Request("http://localhost/missing"));
    expect(await response.text()).toBe("custom error");
  });

  test.each([
    ["404.html", "not found"],
    ["404/index.html", "not found"],
    ["500.html", "failed"],
    ["500/index.html", "failed"],
  ])("%s keeps its static headers for another path", async (file, value) => {
    const handle = createStandaloneHandler(
      errorApp(`http://localhost/${file}`),
      await errorClient({ [file]: "custom error" }),
      errorHeaders(file.endsWith("/index.html") ? "/index.html" : ".html"),
    );
    const response = await handle(new Request("http://localhost/missing"));
    expect(await response.text()).toBe("custom error");
    expect(response.headers.get("content-type")).toBe(
      "text/html; charset=utf-8",
    );
    expect(response.headers.get("x-page")).toBe(value);
  });

  test("gets no other page's headers when it has none", async () => {
    const handle = createStandaloneHandler(
      errorApp("http://localhost/404.html"),
      await errorClient({ "404.html": "custom error" }),
      errorHeaders(".html").filter(({ pathname }) => pathname !== "/404"),
    );
    const response = await handle(new Request("http://localhost/missing"));
    expect(await response.text()).toBe("custom error");
    expect(response.headers.get("x-page")).toBeNull();
  });
});

describe("pages requested with or without a trailing slash", () => {
  type Format = "directory" | "file" | "preserve";
  let pages: string;
  let flat: string;

  async function write(directory: string, files: Record<string, string>) {
    for (const [name, body] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(directory, name)), {
        recursive: true,
      });
      await writeFile(path.join(directory, name), body);
    }
    return directory;
  }

  beforeAll(async () => {
    const common = {
      "area/built.txt": "area file",
      "_astro/app.js": "asset",
      "api/info": "endpoint",
      ".hidden/index.html": "hidden",
    };
    pages = await write(path.join(outside, "pages"), {
      ...common,
      "index.html": "home",
      "about/index.html": "about",
      "about/team/index.html": "team",
    });
    flat = await write(path.join(outside, "flat"), {
      ...common,
      "index.html": "home",
      "about.html": "about",
      "about/team.html": "team",
    });
    await writeFile(path.join(outside, "index.html"), "outside");
  });

  function pageHandler(
    trailingSlash: TrailingSlash,
    format: Format,
    base = "",
    clientDir = format === "directory" ? pages : flat,
    routeData: { prerender: boolean } | undefined = { prerender: true },
    pageHeaders: Parameters<typeof withFiles>[0] = [
      { pathname: "/", headers: [{ key: "x-page", value: "home" }] },
      { pathname: "/about/", headers: [{ key: "x-page", value: "about" }] },
      { pathname: "/about/team", headers: [{ key: "x-page", value: "team" }] },
    ],
    routes = pageHeaders.map(({ pathname }) =>
      prerenderedRoute(pathname.replace(/\/$/, "")),
    ),
  ) {
    const app = {
      removeBase: (value: string) =>
        base && value.startsWith(base) ? value.slice(base.length) : value,
      match: () => routeData,
      manifest: {
        trailingSlash,
        assetsDir: "_astro",
        buildFormat: format,
        routes,
      },
    } as unknown as BaseApp;
    const options = {
      server: "src",
      client: clientDir,
    } as Options;
    const staticHandler = createStaticHandler(
      app,
      options,
      withFiles(pageHeaders, routes, format),
    );
    return (requestPath: string, init?: RequestInit) =>
      staticHandler(new Request(`http://localhost${base}${requestPath}`, init));
  }

  for (const format of ["directory", "file", "preserve"] as const) {
    for (const base of ["", "/docs"]) {
      describe(`build.format "${format}", base "${base}"`, () => {
        // The canonical spelling of each mode, and the other one in "ignore".
        test.each([
          ["ignore", "/", "home"],
          ["ignore", "/about", "about"],
          ["ignore", "/about/", "about"],
          ["ignore", "/about/team", "team"],
          ["ignore", "/about/team/", "team"],
          ["always", "/", "home"],
          ["always", "/about/", "about"],
          ["always", "/about/team/", "team"],
          ["never", base ? "" : "/", "home"],
          ["never", "/about", "about"],
          ["never", "/about/team", "team"],
        ] as const)('"%s" serves %s', async (mode, requestPath, page) => {
          const request = pageHandler(mode, format, base);
          for (const method of ["GET", "HEAD"]) {
            const response = await request(requestPath, { method });
            expect(response?.status).toBe(200);
            expect(response?.headers.get("content-type")).toStartWith(
              "text/html",
            );
            expect(response?.headers.get("x-page")).toBe(page);
            expect(await response?.text()).toBe(method === "GET" ? page : "");
          }
        });

        test("redirects to the canonical spelling", async () => {
          const always = await pageHandler(
            "always",
            format,
            base,
          )("/about?a=1");
          expect(always?.status).toBe(301);
          expect(always?.headers.get("location")).toBe(`${base}/about/?a=1`);
          const never = await pageHandler("never", format, base)("/about/?a=1");
          expect(never?.status).toBe(301);
          expect(never?.headers.get("location")).toBe(`${base}/about?a=1`);
        });

        test.each(["ignore", "always", "never"] as const)(
          'leaves other slash paths to the app in "%s"',
          async (mode) => {
            const request = pageHandler(mode, format, base);
            for (const requestPath of [
              "/missing/",
              "/about//",
              "/.hidden/",
              "/%2ehidden/",
              "/..%2f",
              "/%5c..%5c/",
            ]) {
              const response = await request(requestPath);
              // "never" redirects any directory without looking inside.
              if (mode === "never" && response) {
                expect(response.status).toBe(301);
              } else {
                expect(response).toBeUndefined();
              }
            }
          },
        );
      });
    }
  }

  test.each(["ignore", "always"] as const)(
    'leaves a directory without an index.html to the app in "%s"',
    async (mode) => {
      for (const format of ["directory", "file", "preserve"] as const) {
        const request = pageHandler(mode, format);
        expect(await request("/area/")).toBeUndefined();
        expect(await request("/_astro/")).toBeUndefined();
      }
      expect(await pageHandler("ignore", "directory")("/area")).toBeUndefined();
    },
  );

  test("does not serve scheme-relative slash paths", async () => {
    for (const mode of ["ignore", "always", "never"] as const) {
      const request = pageHandler(mode, "directory");
      for (const requestPath of ["//", "//about/"]) {
        expect(await request(requestPath)).toBeUndefined();
      }
    }
  });

  test("every path that serves a page's file gets all of its headers", async () => {
    const pageHeaders = [
      {
        pathname: "/about",
        headers: [
          { key: "content-security-policy", value: "default-src 'self'" },
          { key: "x-page", value: "about" },
        ],
      },
      { pathname: "/", headers: [{ key: "x-page", value: "home" }] },
    ];
    for (const mode of ["ignore", "always", "never"] as const) {
      for (const format of ["directory", "file", "preserve"] as const) {
        for (const routeData of [
          undefined,
          { prerender: false },
          { prerender: true },
        ]) {
          const request = pageHandler(
            mode,
            format,
            "",
            undefined,
            routeData,
            pageHeaders,
          );
          const file =
            format === "directory" ? "/about/index.html" : "/about.html";
          for (const requestPath of [
            file,
            `${file}/`,
            `${file}//`,
            `/${file}`,
            ...(mode === "always" ? [] : ["//about"]),
          ]) {
            const response = await request(requestPath);
            const label = `${requestPath} ${mode} ${format}`;
            expect(await response?.text(), label).toBe("about");
            expect(response?.headers.get("x-page"), label).toBe("about");
            expect(
              response?.headers.get("content-security-policy"),
              label,
            ).toBe("default-src 'self'");
          }
          const home = await request("/index.html/");
          expect(home?.headers.get("x-page")).toBe("home");
          const other = await request("/area/built.txt/");
          expect(other?.headers.get("x-page")).toBeNull();
        }
      }
    }
  });

  test("a page whose route ends in .html gets its own headers", async () => {
    const pageHeaders = ["/bar.html", "/bar", "/a/index.html"].map(
      (pathname) => ({
        pathname,
        headers: [{ key: "x-page", value: pathname }],
      }),
    );
    for (const format of ["directory", "file", "preserve"] as const) {
      const suffix = format === "directory" ? "/index.html" : ".html";
      const directory = await write(path.join(outside, `html-${format}`), {
        [`bar${suffix}`]: "/bar",
        [`bar.html${suffix}`]: "/bar.html",
        [`a/index.html${suffix}`]: "/a/index.html",
      });
      const request = pageHandler(
        "ignore",
        format,
        "",
        directory,
        undefined,
        pageHeaders,
      );
      for (const requestPath of [
        "/bar",
        "/bar/",
        `/bar${suffix}`,
        "/bar.html/",
        `/bar.html${suffix}`,
        "/a/index.html",
        `/a/index.html${suffix}`,
      ]) {
        const response = await request(requestPath);
        const page = await response?.text();
        expect(page, `${requestPath} ${format}`).toBeString();
        expect(
          response?.headers.get("x-page"),
          `${requestPath} ${format}`,
        ).toBe(page);
      }
    }
  });

  test("a page next to a child page named index gets its own file and headers", async () => {
    const outputs = {
      directory: {
        "nested/index.html": "/nested",
        "nested/index/index.html": "/nested/index",
        "topic/index.html": "/topic",
        "topic/index/index.html": "/topic/index",
      },
      file: {
        "nested.html": "/nested",
        "nested/index.html": "/nested/index",
        "topic.html": "/topic",
        "topic/index.html": "/topic/index",
      },
      // Built from nested/index.astro, nested/index/index.astro, topic.astro
      // and topic/[slug].astro.
      preserve: {
        "nested/index.html": "/nested",
        "nested/index/index.html": "/nested/index",
        "topic.html": "/topic",
        "topic/index.html": "/topic/index",
      },
    };
    const pageHeaders = [
      "/nested/index",
      "/nested",
      "/topic/index",
      "/topic",
    ].map((pathname) => ({
      pathname,
      headers: [{ key: "x-page", value: pathname }],
    }));
    for (const format of ["directory", "file", "preserve"] as const) {
      const files: Record<string, string> = outputs[format];
      const directory = await write(path.join(outside, `index-${format}`), {
        ...files,
        "topic/public.html": "/none",
      });
      const request = pageHandler(
        "ignore",
        format,
        "",
        directory,
        undefined,
        pageHeaders,
        [
          prerenderedRoute("/nested/index", { isIndex: true }),
          prerenderedRoute("/nested", { isIndex: true }),
          prerenderedRoute("/topic"),
          prerenderedRoute("/topic/([^/]+?)"),
        ],
      );
      const requests = Object.entries(files).flatMap(([file, page]) => [
        [`/${file}`, page],
        [page, page],
        [`${page}/`, page],
      ]);
      for (const [requestPath, page] of requests) {
        const response = await request(requestPath!);
        const label = `${requestPath} ${format}`;
        expect(await response?.text(), label).toBe(page);
        expect(response?.headers.get("x-page"), label).toBe(page);
      }
      const other = await request("/topic/public.html");
      expect(other?.headers.get("x-page")).toBeNull();
    }
  });

  test("a public file gets no headers of a page with a similar name", async () => {
    const directory = await write(path.join(outside, "public-file"), {
      "pub/index.html": "page",
      "pub.html": "public",
      "404.html": "not found",
    });
    const request = pageHandler(
      "ignore",
      "directory",
      "",
      directory,
      undefined,
      [
        { pathname: "/pub", headers: [{ key: "x-page", value: "pub" }] },
        { pathname: "/404", headers: [{ key: "x-page", value: "404" }] },
      ],
    );
    const headerOf = async (requestPath: string) =>
      (await request(requestPath))?.headers.get("x-page");
    expect(await headerOf("/pub")).toBe("pub");
    expect(await headerOf("/pub.html")).toBeNull();
    expect(await headerOf("/404.html")).toBe("404");
  });

  test("a page wins over a public file with a similar name", async () => {
    const pageHeaders = [
      { pathname: "/pub" },
      { pathname: "/man" },
      { pathname: "/docs/intro", file: "/docs/intro.html" },
    ].map((entry) => ({
      ...entry,
      headers: [{ key: "x-page", value: entry.pathname }],
    }));
    // pub/index.astro, man.astro, and docs/intro from [...path].astro, which
    // docs/[section]/index.astro also matches but does not build.
    const routes = [
      prerenderedRoute("/docs/([^/]+?)", { isIndex: true }),
      prerenderedRoute("/pub", { isIndex: true }),
      prerenderedRoute("/man"),
      prerenderedRoute("(?:/(.*?))?"),
    ];
    const outputs = {
      file: {
        pages: { "/pub": "pub.html", "/man": "man.html" },
        files: { "pub/index.html": "public", "man/index.html": "public" },
      },
      preserve: {
        pages: { "/pub": "pub/index.html", "/man": "man.html" },
        files: { "pub.html": "public", "man/index.html": "public" },
      },
    };
    for (const format of ["file", "preserve"] as const) {
      const pageFiles = {
        ...outputs[format].pages,
        "/docs/intro": "docs/intro.html",
      };
      const directory = await write(path.join(outside, `similar-${format}`), {
        ...outputs[format].files,
        ...Object.fromEntries(
          Object.entries(pageFiles).map(([page, file]) => [file, page]),
        ),
      });
      const request = pageHandler(
        "ignore",
        format,
        "",
        directory,
        undefined,
        pageHeaders,
        routes,
      );
      for (const [page, file] of Object.entries(pageFiles)) {
        for (const requestPath of [page, `${page}/`, `/${file}`]) {
          const response = await request(requestPath);
          const label = `${requestPath} ${format}`;
          expect(await response?.text(), label).toBe(page);
          expect(response?.headers.get("x-page"), label).toBe(page);
        }
      }
      for (const file of Object.keys(outputs[format].files)) {
        const response = await request(`/${file}`);
        expect(await response?.text()).toBe("public");
        expect(response?.headers.get("x-page"), file).toBeNull();
      }
    }
  });

  test("a static page keeps its path next to a dynamic index route", async () => {
    // [lang]/index.astro builds /en only, but its pattern matches both pages.
    const routes = [
      prerenderedRoute("/about"),
      prerenderedRoute("/info"),
      prerenderedRoute("/about/([^/]+?)"),
      prerenderedRoute("/([^/]+?)", { isIndex: true }),
    ];
    const directory = await write(path.join(outside, "static-dynamic"), {
      "about.html": "/about",
      "about/index.html": "/about/index",
      "info.html": "/info",
      "info/index.html": "public",
      "en/index.html": "/en",
    });
    const request = pageHandler(
      "ignore",
      "preserve",
      "",
      directory,
      undefined,
      [],
      routes,
    );
    for (const page of ["/about", "/info", "/en"]) {
      for (const requestPath of [page, `${page}/`]) {
        const response = await request(requestPath);
        expect(await response?.text(), requestPath).toBe(page);
      }
    }
  });

  test("overlapping dynamic routes never cost a page its headers", async () => {
    // Both routes match /amb/r, and nothing at run time says which built it.
    const routes = [
      prerenderedRoute("/amb/([^/]+?)", { isIndex: true }),
      prerenderedRoute("/amb(?:/(.*?))?"),
    ];
    for (const [pageFile, publicFile] of [
      ["/amb/r.html", "/amb/r/index.html"],
      ["/amb/r/index.html", "/amb/r.html"],
    ] as const) {
      const directory = await write(
        await mkdtemp(path.join(outside, "overlap-")),
        { [pageFile]: "page", [publicFile]: "public" },
      );
      const request = pageHandler(
        "ignore",
        "preserve",
        "",
        directory,
        undefined,
        [
          {
            pathname: "/amb/r",
            file: pageFile,
            headers: [{ key: "x-page", value: "page" }],
          },
        ],
        routes,
      );
      for (const requestPath of ["/amb/r", pageFile, publicFile]) {
        const response = await request(requestPath);
        const body = await response?.text();
        expect(body, requestPath).toBeString();
        expect(response?.headers.get("x-page") ?? "public").toBe(body!);
      }
      // As in v1.5.1, the index file answers at the page's own path.
      const response = await request("/amb/r");
      expect(await response?.text()).toBe(
        pageFile.endsWith("/index.html") ? "page" : "public",
      );
    }
  });

  test("a prerendered endpoint's file gets its own headers", async () => {
    const endpoints = ["/widget.html", "/icon.svg", "/plain"];
    const directory = await write(path.join(outside, "endpoints"), {
      "widget.html": "/widget.html",
      "icon.svg": "/icon.svg",
      plain: "/plain",
      "public.html": "public",
    });
    for (const format of ["directory", "file", "preserve"] as const) {
      const request = pageHandler(
        "ignore",
        format,
        "",
        directory,
        undefined,
        [...endpoints, "/public.html"].map((pathname) => ({
          pathname,
          headers: [{ key: "x-page", value: pathname }],
        })),
        [
          ...endpoints.map((pathname) =>
            prerenderedRoute(pathname, { type: "endpoint" }),
          ),
          prerenderedRoute("/public.html"),
        ],
      );
      for (const pathname of endpoints) {
        const response = await request(pathname);
        expect(await response?.text()).toBe(pathname);
        expect(response?.headers.get("x-page"), format).toBe(pathname);
      }
      const other = await request("/public.html");
      expect(other?.headers.get("x-page"), format).toBeNull();
    }
  });

  test("leaves a directory with an extension to the app without its slash", async () => {
    const directory = await write(path.join(outside, "extension"), {
      "v1.0/index.html": "version",
    });
    for (const format of ["directory", "file", "preserve"] as const) {
      const request = pageHandler("always", format, "", directory);
      expect(await request("/v1.0")).toBeUndefined();
      expect(await (await request("/v1.0/"))?.text()).toBe("version");
    }
  });

  test("judges the file it serves, not the path requested", async () => {
    const directory = await write(path.join(outside, "siblings"), {
      ".well-known/security.txt": "contact",
      ".well-known.html": "dotfile",
      "_astro/app.js": "asset",
      "_astro.html": "page",
    });
    for (const format of ["file", "preserve"] as const) {
      const request = pageHandler("ignore", format, "", directory);
      for (const requestPath of ["/.well-known", "/.well-known/"]) {
        expect(await request(requestPath)).toBeUndefined();
      }
      for (const requestPath of ["/_astro", "/_astro/"]) {
        const response = await request(requestPath);
        expect(await response?.text()).toBe("page");
        expect(response?.headers.get("cache-control")).toBeNull();
      }
      const asset = await request("/_astro/app.js");
      expect(asset?.headers.get("cache-control")).toContain("immutable");
    }
  });

  test("still serves an endpoint's file behind a trailing slash", async () => {
    const response = await pageHandler("always", "directory")("/api/info/");
    expect(await response?.text()).toBe("endpoint");
  });
});

/** The status the static handler answers with, or undefined for no file. */
function staticStatus(options: Partial<Options>, csp?: object) {
  const app = {
    removeBase: (value: string) => value,
    manifest: {
      csp,
      trailingSlash: "ignore",
      assetsDir: "_astro",
      buildFormat: "directory",
      routes: [],
    },
  } as unknown as BaseApp;
  const serve = createStaticHandler(app, options as Options, undefined);
  return async (file: string) =>
    (await serve(new Request(`http://localhost${file}`)))?.status;
}

test("serves client files from around a server directory inside the client", async () => {
  // `server: "src"` is this repository's src/.
  const root = path.resolve(import.meta.dir, "../..");
  for (const mode of ["standalone", "middleware"] as const) {
    const status = staticStatus({ mode, server: "src", client: root });
    expect(await status("/package.json")).toBe(200);
    for (const file of ["/src/index.ts", "/%73rc/index.ts", "/src", "/src/"])
      expect(await status(file)).toBeUndefined();
  }
});

test("serves an app's own _headers.json, but not the generated one", async () => {
  const directory = await mkdtemp(path.join(outside, "headers-"));
  await writeFile(path.join(directory, "_headers.json"), "[]");
  await link(
    path.join(directory, "_headers.json"),
    path.join(directory, "linked.json"),
  );
  const options = { server: "src", client: directory, outDir: directory };
  // The build writes the file only with both `staticHeaders` and CSP.
  const own = [
    staticStatus({ ...options, staticHeaders: false }, {}),
    staticStatus({ ...options, staticHeaders: true }),
  ];
  const generated = staticStatus({ ...options, staticHeaders: true }, {});
  for (const file of ["/_headers.json", "/linked.json"]) {
    for (const status of own) expect(await status(file)).toBe(200);
    expect(await generated(file)).toBeUndefined();
  }
});

test("never reads code or data as an image source", async () => {
  const directory = await mkdtemp(path.join(outside, "images-"));
  const images = ["a.png", "b.SVG", "c.jxl", "d.jfif", "e"];
  const others = ["f.js", "g.mjs", "h.cjs", "i.ts", "j.mts", "k.cts"];
  others.push("l.json", "m.mjs.map", "n.html", "o.MJS", "p.wasm", "q.node");
  for (const name of [...images, ...others])
    await writeFile(path.join(directory, name), "x");
  await symlink(path.join(directory, "g.mjs"), path.join(directory, "r.png"));
  const loaded: string[] = [];
  for (const name of [...images, ...others, "r.png"]) {
    const options = { server: "src", client: directory } as Options;
    if (await readClientImage(options, `/${name}`)) loaded.push(name);
  }
  expect(loaded).toEqual(images);
});
