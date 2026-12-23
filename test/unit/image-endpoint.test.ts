import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  rename,
  rm,
  symlink,
  truncate,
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
const imageConfig = { service: { entrypoint: "" } };
await mock.module("astro:assets", () => ({ imageConfig }));
let finishWork = () => {};
/** Sources the image service was given. */
const sources: Buffer[] = [];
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
    if (buffer) sources.push(buffer);
    if (url.searchParams.has("fail")) throw new Error("bad image");
    if (url.searchParams.has("work")) {
      await new Promise<void>((resolve) => {
        finishWork = resolve;
      });
    }
    if (url.searchParams.has("hang")) await new Promise(() => {});
    return new Response(buffer ? buffer.toString() : kind);
  },
}));
const { GET } = await import("../../src/image-endpoint.ts");
const { holdSourceBytes } = await import("../../src/image-queue.ts");

const logged: string[] = [];
const logger = {
  warn: (message: string) => logged.push(message),
  error: (message: string) => logged.push(message),
};

async function respond(
  href: string,
  init: RequestInit = {},
  outcome?: "fail" | "hang" | "work",
) {
  const url = new URL("http://localhost:4321/docs/images");
  url.searchParams.set("href", href);
  if (outcome) url.searchParams.set(outcome, "");
  const context = { request: new Request(url, init), logger };
  return GET(context as unknown as APIContext);
}

async function load(href: string) {
  return (await respond(href)).text();
}

const MB = 1024 * 1024;

/** A file size of each queue, and what fills that queue. */
const QUEUES = [
  { name: "large", size: 9 * MB, fill: [1000 * MB] },
  { name: "small", size: MB, fill: Array<number>(8).fill(8 * MB) },
];

/** Holds all that files of a queue may, like other requests in progress. */
async function fillQueue(sizes: number[]) {
  const { signal } = new AbortController();
  const releases = await Promise.all(
    sizes.map((size) => holdSourceBytes(size, signal)),
  );
  return () => {
    for (const release of releases) release!();
  };
}

/** Hangs if a request kept its part: this needs all of the limit. */
async function expectQueueEmpty(sizes: number[]) {
  (await fillQueue(sizes))();
}

async function createFile(name: string, size: number) {
  const file = path.join(client, name);
  await writeFile(file, "");
  await truncate(file, size);
  return file;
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

test("frees a source once a built-in service is done, and answers in full", async () => {
  for (const entrypoint of [
    "astro/assets/services/sharp",
    "astro/assets/services/noop",
    "@astrojs/image-napi/service",
  ]) {
    imageConfig.service.entrypoint = entrypoint;
    sources.length = 0;
    expect(await load("/pub.png")).toBe("public");
    expect((await respond("/pub.png", {}, "fail")).status).toBe(500);
    expect(sources.map(({ length }) => length)).toEqual([0, 0]);
  }
});

test("leaves the source to a service that may keep it", async () => {
  imageConfig.service.entrypoint = "./src/image-service.ts";
  sources.length = 0;
  expect(await load("/pub.png")).toBe("public");
  expect(sources.map(String)).toEqual(["public"]);
});

describe.each(QUEUES)("the queue of $name files", ({ name, size, fill }) => {
  const other = QUEUES.find((queue) => queue.name !== name)!;

  test("waits for its turn before it reads a file", async () => {
    await createFile("waiting.png", size);
    sources.length = 0;
    const release = await fillQueue(fill);
    const response = respond("/waiting.png");
    await Bun.sleep(50);
    expect(sources).toHaveLength(0);
    release();
    expect((await response).status).toBe(200);
    await expectQueueEmpty(fill);
  });

  test("doesn't wait for the other queue", async () => {
    await createFile("passing.png", size);
    const release = await fillQueue(other.fill);
    expect((await respond("/passing.png")).status).toBe(200);
    release();
    await expectQueueEmpty(fill);
  });

  test("gives its place back when anything fails", async () => {
    const file = await createFile("failing.png", size);
    expect((await respond("/failing.png", {}, "fail")).status).toBe(500);
    await expectQueueEmpty(fill);

    // The file changes size, then disappears, while the request waits.
    for (const [change, status] of [
      [() => truncate(file, 10 * size), 200],
      [() => rm(file), 500],
    ] as const) {
      await createFile("failing.png", size);
      const release = await fillQueue(fill);
      const response = respond("/failing.png");
      await Bun.sleep(50);
      await change();
      release();
      expect((await response).status).toBe(status);
      await expectQueueEmpty(fill);
    }
  });

  test("doesn't read a file for a visitor who left", async () => {
    await createFile("left.png", size);
    sources.length = 0;
    logged.length = 0;
    const release = await fillQueue(fill);
    const visitor = new AbortController();
    const response = respond("/left.png", { signal: visitor.signal });
    await Bun.sleep(50);
    visitor.abort();
    // Without a body, so it is never cached for other visitors.
    expect((await response).body).toBeNull();
    release();
    await expectQueueEmpty(fill);
    expect(sources).toHaveLength(0);
    expect(logged).toHaveLength(0);
  });

  test("a custom service that never answers holds no place for a visitor who left", async () => {
    await createFile("hanging.png", size);
    imageConfig.service.entrypoint = "./src/image-service.ts";
    sources.length = 0;
    const visitor = new AbortController();
    void respond("/hanging.png", { signal: visitor.signal }, "hang");
    while (sources.length === 0) await Bun.sleep(5);
    visitor.abort();
    await expectQueueEmpty(fill);
  });

  test("a built-in service keeps its place until it is done", async () => {
    await createFile("working.png", size);
    imageConfig.service.entrypoint = "astro/assets/services/sharp";
    sources.length = 0;
    const visitor = new AbortController();
    const response = respond(
      "/working.png",
      { signal: visitor.signal },
      "work",
    );
    while (sources.length === 0) await Bun.sleep(5);
    visitor.abort();
    let isEmpty = false;
    const empty = expectQueueEmpty(fill).then(() => {
      isEmpty = true;
    });
    await Bun.sleep(20);
    expect(isEmpty).toBe(false);
    finishWork();
    expect((await response).status).toBe(200);
    await empty;
  });
});

test("a file that grew while it waited waits for its new size", async () => {
  const file = await createFile("growing.png", MB);
  const releaseSmall = await fillQueue(QUEUES[1]!.fill);
  const releaseLarge = await fillQueue(QUEUES[0]!.fill);
  sources.length = 0;
  const response = respond("/growing.png");
  await Bun.sleep(50);
  await truncate(file, 20 * MB);
  releaseSmall();
  await Bun.sleep(50);
  expect(sources).toHaveLength(0);
  releaseLarge();
  expect((await response).status).toBe(200);
  for (const { fill } of QUEUES) await expectQueueEmpty(fill);
});
