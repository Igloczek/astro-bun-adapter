import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { checkServerFiles } from "../../src/directories.ts";

let dist: string;

beforeAll(async () => {
  dist = await mkdtemp(path.join(os.tmpdir(), "astro-bun-directories-"));
  for (const folder of [
    "app/lib/app",
    "app/lib/client",
    "chunks/chunks",
    "chunks/pages",
    "client",
    "Files",
  ])
    await mkdir(path.join(dist, folder), { recursive: true });
  for (const file of [
    "entry.mjs",
    "chunks/a.mjs",
    "chunks/chunks/b.mjs",
    "chunks/pages/c.mjs",
    "Files/d.mjs",
    "app/a.mjs",
    "app/lib/app/b.mjs",
    "app/lib/client/c.mjs",
  ])
    await writeFile(path.join(dist, file), "");
  await symlink(path.join(dist, "chunks"), path.join(dist, "linked"));
});

afterAll(async () => {
  await rm(dist, { recursive: true, force: true });
});

function check(
  client: string,
  server: string,
  files: string[],
  lookups: string[] = [],
) {
  const directory = (name: string) =>
    pathToFileURL(`${path.join(dist, name)}${path.sep}`);
  return checkServerFiles(
    { client: directory(client), server: directory(server) },
    {
      written: new Set(files.map((file) => path.join(dist, file))),
      lookups: new Set(lookups.map((file) => path.join(dist, file))),
    },
  ).then(
    () => "built",
    (error: Error) => error.message,
  );
}

test("builds when no server file is in the client directory", async () => {
  expect(await check("client", ".", ["entry.mjs", "chunks/a.mjs"])).toBe(
    "built",
  );
  // Astro moved this one to the client output.
  expect(await check("client", ".", ["client/moved.css"])).toBe("built");
});

test.each([
  ["a server file in the client directory", "chunks", ".", "chunks/a.mjs"],
  ["a client directory that links to them", "linked", ".", "chunks/a.mjs"],
])("stops for %s", async (_, client, server, file) => {
  const message = await check(client, server, ["entry.mjs", file]);
  expect(message).toContain(`"${file}" was written inside build.client`);
});

test("stops for another letter case, without calling it the same directory", async () => {
  const message = await check("files", ".", ["entry.mjs", "Files/d.mjs"]);
  expect(message).toContain(
    '"Files/d.mjs" would be inside build.client when letter case is ignored',
  );
});

test("names the setting that moved the file before the general advice", async () => {
  const message = await check("chunks", ".", ["chunks/a.mjs"]);
  expect(message.indexOf("chunkFileNames")).toBeGreaterThan(0);
  expect(message.indexOf("chunkFileNames")).toBeLessThan(
    message.indexOf("remove build.client"),
  );
});

test("stops when a folder named like the server directory moves the client", async () => {
  const files = ["chunks/chunks/b.mjs", "chunks/pages/c.mjs"];
  const message =
    'client files in "pages", next to the server file "pages/c.mjs"';
  // Without a known lookup, any such folder counts.
  for (const lookups of [[], ["chunks/chunks/b.mjs"]])
    expect(await check("pages", "chunks", files, lookups)).toContain(message);
});

test("builds when the server does not look from such a folder", async () => {
  const files = ["app/a.mjs", "app/lib/app/b.mjs", "app/lib/client/c.mjs"];
  expect(await check("client", "app", files, ["app/a.mjs"])).toBe("built");
  expect(await check("client", "app", files)).toContain(
    'next to the server file "lib/client/c.mjs"',
  );
});
