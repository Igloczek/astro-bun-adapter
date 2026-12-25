import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  readHeadersJson,
  resolveClientDir,
  warnMissingHeaders,
  writeHeadersJson,
} from "../../src/shared.ts";
import type { Options } from "../../src/types.ts";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function outputDirectory() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "astro-bun-headers-"));
  directories.push(directory);
  return { directory, url: pathToFileURL(`${directory}${path.sep}`) };
}

describe("static headers manifest", () => {
  test("returns a valid generated manifest", async () => {
    const { directory, url } = await outputDirectory();
    await writeFile(
      path.join(directory, "_headers.json"),
      JSON.stringify([
        {
          pathname: "/docs",
          file: "/docs/index.html",
          headers: [
            { key: "Content-Security-Policy", value: "default-src 'self'" },
          ],
        },
      ]),
    );
    expect(await readHeadersJson(url)).toHaveLength(1);
  });

  test("an entry without a file is named and leaves the others working", async () => {
    const { directory, url } = await outputDirectory();
    const headers = [{ key: "Content-Security-Policy", value: "x" }];
    const valid = { pathname: "/docs", file: "/docs/index.html", headers };
    await writeFile(
      path.join(directory, "_headers.json"),
      JSON.stringify([{ pathname: "/added", headers }, valid]),
    );
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(await readHeadersJson(url)).toEqual([valid]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toContain("/added");
    } finally {
      warn.mockRestore();
    }
  });

  test("is written when the output directory doesn't exist yet", async () => {
    const { url } = await outputDirectory();
    const outDir = new URL("build output/dist/", url);
    const headers = [{ key: "Content-Security-Policy", value: "x" }];
    const value = [{ pathname: "/docs", file: "/docs/index.html", headers }];
    await writeHeadersJson(new URL("_headers.json", outDir), value);
    expect(await readHeadersJson(outDir)).toEqual(value);
  });

  test("rejects malformed or unexpected data", async () => {
    const { directory, url } = await outputDirectory();
    await writeFile(path.join(directory, "_headers.json"), "{}");
    expect(await readHeadersJson(url)).toBeUndefined();
  });
});

describe("client directory", () => {
  test("is found from a server directory whose name needs URL encoding", () => {
    const root = path.join(os.tmpdir(), "astro bun", "dist");
    for (const server of ["my server", "sérver", "a%b"]) {
      const entry = pathToFileURL(path.join(root, server, "chunks", "app.mjs"));
      expect(
        resolveClientDir(
          { client: "../client", server } as Options,
          entry.href,
        ),
      ).toBe(`${path.join(root, "client")}${path.sep}`);
    }
  });

  test("names the server directory when the entry is outside it", () => {
    const entry = pathToFileURL(path.join(os.tmpdir(), "elsewhere", "app.mjs"));
    expect(() =>
      resolveClientDir(
        { client: "../client", server: "server" } as Options,
        entry.href,
      ),
    ).toThrow('Could not find the server directory "server"');
  });

  test("says how to compile when an executable has no server directory", () => {
    for (const entry of [
      "file:///$bunfs/root/app",
      "file:///B:/~BUN/root/app.exe",
    ]) {
      expect(() =>
        resolveClientDir(
          { client: "../client", server: "server" } as Options,
          entry,
        ),
      ).toThrow(
        /Could not find the server directory "server".*Bun 1\.5 or newer.*`bun compile \.\/dist\/server\/entry\.mjs --asset dist\/client`.*without `--no-aot`/,
      );
    }
  });
});

describe("missing static headers warning", () => {
  const page = { prerender: true, type: "page" };

  async function warnings({
    staticHeaders = true,
    csp = {},
    routes = [page],
    file,
  }: {
    staticHeaders?: boolean;
    csp?: object | null;
    routes?: { prerender: boolean; type: string }[];
    file?: string;
  } = {}) {
    const { directory } = await outputDirectory();
    if (file !== undefined)
      await writeFile(path.join(directory, "_headers.json"), file);
    // Resolved from `src/shared.ts`, whose server directory is `src`.
    const outDir = path.relative(
      path.resolve(import.meta.dir, "../../src"),
      directory,
    );
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      warnMissingHeaders(
        {
          manifest: {
            csp: csp ?? undefined,
            routes: routes.map((routeData) => ({ routeData })),
          },
        } as unknown as Parameters<typeof warnMissingHeaders>[0],
        { outDir, server: "src", staticHeaders } as Options,
      );
      return { directory, messages: warn.mock.calls.map(String) };
    } finally {
      warn.mockRestore();
    }
  }

  test("says what is missing and what to change", async () => {
    const { directory, messages } = await warnings();
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(`_headers.json is missing from ${directory}`);
    expect(messages[0]).toContain("Content Security Policy");
    expect(messages[0]).toContain("--asset dist/_headers.json");
  });

  test.each([
    ["the file exists", { file: "[]" }],
    ["the file is invalid, which is logged already", { file: "{" }],
    ["staticHeaders is off", { staticHeaders: false }],
    ["CSP is off", { csp: null }],
    [
      "no page is prerendered",
      {
        routes: [
          { prerender: false, type: "page" },
          { prerender: true, type: "endpoint" },
          { prerender: true, type: "redirect" },
        ],
      },
    ],
  ])("stays quiet when %s", async (_, input) => {
    expect((await warnings(input)).messages).toEqual([]);
  });
});
