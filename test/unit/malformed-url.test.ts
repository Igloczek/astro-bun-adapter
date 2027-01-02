import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { BaseApp } from "astro/app";

import createMiddleware from "../../src/middleware.ts";
import { createStandaloneHandler } from "../../src/standalone.ts";
import type { Options, RequestHandler } from "../../src/types.ts";

let client: string;
let options: Options;

beforeAll(async () => {
  client = await mkdtemp(path.join(os.tmpdir(), "astro-bun-malformed-"));
  options = {
    client,
    host: "127.0.0.1",
    imageEndpointRoute: "/_image",
    port: 4321,
    server: "src",
    trustedProxies: new Array<string>(),
  } as Options;
});

afterAll(() => rm(client, { recursive: true, force: true }));

const modes: [string, (app: BaseApp) => RequestHandler][] = [
  ["standalone", (app) => createStandaloneHandler(app, options, undefined)],
  ["middleware", (app) => createMiddleware(app, options)],
];

describe.each(modes)("malformed URLs in %s mode", (_, createHandler) => {
  function setup() {
    const rendered: string[] = [];
    const handle = createHandler({
      getAllowedDomains: () => undefined,
      match: () => undefined,
      removeBase: (value: string) => value,
      manifest: {
        trailingSlash: "ignore",
        assetsDir: "_astro",
        buildFormat: "directory",
        routes: [],
      },
      adapterLogger: console,
      render: async (request: Request) => {
        rendered.push(new URL(request.url).pathname);
        return new Response("rendered");
      },
    } as unknown as BaseApp);
    return { handle, rendered };
  }

  test.each([
    ["GET", "/%"],
    ["GET", "/%zz"],
    ["GET", "/blog/%E0%A4%A"],
    ["GET", "/_astro/%ff.js"],
    ["POST", "/api/%C3%28"],
  ])("answers 400 for %s %s without rendering", async (method, pathname) => {
    const { handle, rendered } = setup();
    const response = await handle(
      new Request(`http://localhost${pathname}`, { method }),
    );
    expect(response.status).toBe(400);
    expect(rendered).toEqual([]);
  });

  test("renders a valid encoding, whatever the query holds", async () => {
    const { handle, rendered } = setup();
    const response = await handle(
      new Request("http://localhost/zdj%C4%99cie?q=%zz"),
    );
    expect(response.status).toBe(200);
    expect(rendered).toEqual(["/zdj%C4%99cie"]);
  });
});
