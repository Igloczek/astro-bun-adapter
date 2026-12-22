import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { readHeadersJson, resolveClientDir } from "../../src/shared.ts";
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
});
