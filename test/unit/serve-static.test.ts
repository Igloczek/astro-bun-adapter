import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { BaseApp } from "astro/app";

import { createAppHandler } from "../../src/serve-app.ts";
import { createStaticHandler } from "../../src/serve-static.ts";
import type { Options } from "../../src/types.ts";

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
      // also matches: only its index.html file gets its headers.
      match: (request: Request) =>
        prerendered.has(decodeURI(new URL(request.url).pathname))
          ? { prerender: true }
          : undefined,
      manifest: {
        trailingSlash,
        assetsDir: "_astro",
        buildFormat: "directory",
      },
    } as unknown as BaseApp;
    // `server: "src"` stops the walk up from src/shared.ts at src/, and an
    // absolute `client` resolves to itself.
    const options = { server: "src", client } as Options;
    staticHandler = createStaticHandler(app, options, headersMap);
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

  test("leaves the on-demand path of a page file to the app's headers", async () => {
    const response = await get("/built");
    expect(await response?.text()).toBe("built");
    expect(response?.headers.get("x-page")).toBeNull();
  });
});

test("reads a prerendered error page for a Request input", async () => {
  await writeFile(path.join(client, "404.html"), "custom error");
  const app = {
    getAllowedDomains: () => [],
    match: () => undefined,
    adapterLogger: console,
    render: (
      _request: Request,
      options: { prerenderedErrorPageFetch: typeof fetch },
    ) =>
      options.prerenderedErrorPageFetch(
        new Request("http://localhost/404.html"),
      ),
  } as unknown as BaseApp;
  const handle = createAppHandler(app, {
    server: "src",
    client,
    trustedProxies: new Array<string>(),
  } as Options);
  const response = await handle(new Request("http://localhost/missing"));
  expect(await response.text()).toBe("custom error");
});
