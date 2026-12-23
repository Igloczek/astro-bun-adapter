import { expect, mock, test } from "bun:test";
import * as fs from "node:fs/promises";
import path from "node:path";

import type { BaseApp } from "astro/app";

import type { Options } from "../../src/types.ts";

// A case-insensitive file system whose realpath() keeps the case it was given,
// as Bun's does on some Linux mounts.
const root = path.resolve(import.meta.dir, "../..");
const { readFile, realpath, stat } = { ...fs };
const onDisk = (file: string) => file.replace(`${root}/SRC`, `${root}/src`);
await mock.module("node:fs/promises", () => ({
  ...fs,
  readFile: (file: string) => readFile(onDisk(file)),
  realpath: async (file: string) => {
    await stat(onDisk(file));
    return file === onDisk(file) ? realpath(file) : file;
  },
  stat: (file: string, options?: { bigint: true }) =>
    stat(onDisk(file), options),
}));
const { createStaticHandler } = await import("../../src/serve-static.ts");

test("tells client files apart whatever the letter case", async () => {
  const app = {
    removeBase: (value: string) => value,
    manifest: { trailingSlash: "ignore", buildFormat: "directory", routes: [] },
  } as unknown as BaseApp;
  const options = { server: "src", client: root } as Options;
  const serve = createStaticHandler(app, options, undefined);
  const status = async (file: string) =>
    (await serve(new Request(`http://localhost${file}`)))?.status;
  expect(await status("/package.json")).toBe(200);
  expect(await status("/src/index.ts")).toBeUndefined();
  expect(await status("/SRC/index.ts")).toBeUndefined();
});
