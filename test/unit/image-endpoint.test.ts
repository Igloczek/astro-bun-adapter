import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { APIContext } from "astro";

const src = path.resolve(import.meta.dir, "../../src");
const directory = await mkdtemp(path.join(os.tmpdir(), "astro-bun-image-"));
const client = path.join(directory, "client");
process.env.BASE_URL = "/docs/";

// Both modules only exist inside an Astro build.
await mock.module("virtual:igloczek-astro-bun-adapter:config", () => ({
  client: path.relative(src, client),
  server: path.basename(src),
}));
await mock.module("astro/assets/endpoint/shared", () => ({
  async handleImageRequest({
    request,
    loadLocalImage,
  }: {
    request: Request;
    loadLocalImage: (
      src: string,
      url: URL,
    ) => Promise<{ kind: string; buffer?: Buffer }>;
  }) {
    const url = new URL(request.url);
    const href = url.searchParams.get("href");
    if (!href) throw new Error("no source");
    const { kind, buffer } = await loadLocalImage(href, url);
    return new Response(buffer ? buffer.toString() : kind);
  },
}));
const { GET } = await import("../../src/image-endpoint.ts");

const logged: string[] = [];
const logger = {
  warn: (message: string) => logged.push(message),
  error: (message: string) => logged.push(message),
};

async function load(href: string) {
  const url = new URL("http://localhost:4321/docs/images");
  url.searchParams.set("href", href);
  const context = { request: new Request(url), logger };
  const response = await GET(context as unknown as APIContext);
  return response.text();
}

beforeAll(async () => {
  await mkdir(path.join(client, "_astro"), { recursive: true });
  await writeFile(path.join(client, "_astro", "zdjęcie 1.png"), "asset");
  await writeFile(path.join(client, "pub.png"), "public");
  await writeFile(path.join(client, ".hidden.svg"), "hidden");
  await writeFile(path.join(directory, "outside.png"), "outside");
  await symlink(
    path.join(directory, "outside.png"),
    path.join(client, "leak.png"),
  );
});

afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

test("reads files of the client output, with or without the base", async () => {
  expect(await load("/docs/_astro/zdjęcie 1.png")).toBe("asset");
  expect(await load("/docs/pub.png?v=2")).toBe("public");
  expect(await load("/pub.png")).toBe("public");
});

test("refuses everything the static handler refuses, and explains it once", async () => {
  logged.length = 0;
  for (const href of [
    "/docs/account",
    "/docs/_astro",
    "/docs/leak.png",
    "/docs/.hidden.svg",
    "/docs/%2ehidden.svg",
    "/docs/../../outside.png",
    "/docs/_astro/..%2f..%2foutside.png",
    "/docs/%E0%A4%A.png",
  ]) {
    expect(await load(href)).toBe("not-found");
  }
  expect(logged).toHaveLength(1);
  expect(logged[0]).toContain("image.remotePatterns");
});

test("refuses a source on another origin or that is not a URL", async () => {
  expect(await load("//elsewhere.example/pub.png")).toBe("invalid-path");
  expect(await load("http://")).toBe("invalid-path");
});

test("finds nothing when the client output is not deployed", async () => {
  const moved = path.join(directory, "elsewhere");
  await rename(client, moved);
  try {
    expect(await load("/docs/pub.png")).toBe("not-found");
  } finally {
    await rename(moved, client);
  }
});

test("answers 500 when the image can't be processed", async () => {
  const request = new Request("http://localhost:4321/docs/images");
  const response = await GET({ request, logger } as unknown as APIContext);
  expect(response.status).toBe(500);
});
