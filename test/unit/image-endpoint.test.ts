import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import * as fs from "node:fs/promises";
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
import sharpService from "astro/assets/services/sharp";

const src = path.resolve(import.meta.dir, "../../src");
const directory = await mkdtemp(path.join(os.tmpdir(), "astro-bun-image-"));
const client = path.join(directory, "client");
process.env.BASE_URL = "/docs/";

// Both modules only exist inside an Astro build.
async function setSizeLimit(imageSourceSizeLimit: number) {
  await mock.module("virtual:igloczek-astro-bun-adapter:config", () => ({
    client: path.relative(src, client),
    server: path.basename(src),
    imageSourceSizeLimit,
  }));
}
await setSizeLimit(Number.MAX_SAFE_INTEGER);
const imageConfig = { service: { entrypoint: "" } };
await mock.module("astro:assets", () => ({ imageConfig }));
type Read = (
  buffer: Buffer,
  offset: number,
  length: number,
  position: number,
) => Promise<{ bytesRead: number }>;
const plainRead = (read: Read, ...options: Parameters<Read>) =>
  read(...options);
/** How a source file is read, so that a test can change the file meanwhile. */
let onRead = plainRead;
let failsToClose = false;
/** Memory the sources were read into. */
let targets: Buffer[] = [];
const { open } = fs;
await mock.module("node:fs/promises", () => ({
  ...fs,
  async open(file: string) {
    const handle = await open(file);
    const read = handle.read.bind(handle) as Read;
    const close = handle.close.bind(handle);
    openFiles += 1;
    return Object.assign(handle, {
      read(...options: Parameters<Read>) {
        targets.push(options[0]);
        return onRead(read, ...options);
      },
      async close() {
        openFiles -= 1;
        await close();
        if (failsToClose) throw new Error("broken disk");
      },
    });
  },
}));
let openFiles = 0;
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
    if (url.searchParams.has("damaged"))
      return new Response("", { status: 500 });
    if (url.searchParams.has("fail")) throw new Error("bad image");
    if (url.searchParams.has("range") && buffer)
      throw new RangeError("Invalid array length");
    if (url.searchParams.has("sharp") && buffer) {
      const { data } = await sharpService.transform(
        buffer,
        { src: href, format: "webp" },
        { service: { entrypoint: "", config: {} } } as never,
        logger as never,
      );
      return new Response(Buffer.from(data));
    }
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

/** What the endpoint told the route cache, if the app has one. */
const cacheOptions: unknown[] = [];
/** An app that composes its own request handler can leave the cache out. */
let hasCache = true;
const cache = {
  enabled: true,
  set: (options: unknown) => cacheOptions.push(options),
};

function start(
  href: string,
  init: RequestInit = {},
  outcome?: "damaged" | "fail" | "hang" | "range" | "sharp" | "work",
) {
  const url = new URL("http://localhost:4321/docs/images");
  url.searchParams.set("href", href);
  if (outcome) url.searchParams.set(outcome, "");
  const request = new Request(url, init);
  // The queue listens for a visitor who leaves once a request is in it.
  let joined = Promise.withResolvers<void>();
  const { signal } = request;
  const listen = signal.addEventListener.bind(signal);
  signal.addEventListener = (...options: Parameters<typeof listen>) => {
    listen(...options);
    joined.resolve();
  };
  const context = { request, logger, ...(hasCache ? { cache } : {}) };
  return {
    response: Promise.resolve(GET(context as unknown as APIContext)),
    /** Waits until the request joins the queue, or joins it again. */
    joinsQueue: async () => {
      await joined.promise;
      joined = Promise.withResolvers();
    },
  };
}

function respond(...options: Parameters<typeof start>) {
  return start(...options).response;
}

async function load(href: string) {
  return (await respond(href)).text();
}

const MB = 1024 * 1024;

/** A file size of each queue, and what fills that queue. */
interface Queue {
  name: string;
  size: number;
  fill: number[];
}
const QUEUES: Queue[] = [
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
  const response = await GET({
    request,
    logger,
    cache,
  } as unknown as APIContext);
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
    const { response, joinsQueue } = start("/waiting.png");
    await joinsQueue();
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
      const { response, joinsQueue } = start("/failing.png");
      await joinsQueue();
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
    const { response, joinsQueue } = start("/left.png", {
      signal: visitor.signal,
    });
    await joinsQueue();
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

describe("a file that changes", () => {
  const [large, small] = QUEUES as [Queue, Queue];
  beforeEach(() => {
    imageConfig.service.entrypoint = "astro/assets/services/sharp";
    sources.length = 0;
    targets = [];
  });
  afterEach(async () => {
    onRead = plainRead;
    failsToClose = false;
    expect(openFiles).toBe(0);
    for (const { fill } of QUEUES) await expectQueueEmpty(fill);
  });

  test("waits for its new size when it grew while it waited", async () => {
    const file = await createFile("growing.png", MB);
    const releaseSmall = await fillQueue(small.fill);
    const releaseLarge = await fillQueue(large.fill);
    const { response, joinsQueue } = start("/growing.png");
    await joinsQueue();
    await truncate(file, 20 * MB);
    releaseSmall();
    await joinsQueue();
    expect(sources).toHaveLength(0);
    releaseLarge();
    expect((await response).status).toBe(200);
  });

  test("gives its old share back when it grew within its queue", async () => {
    const file = await createFile("growing.png", 10 * MB);
    const release = await fillQueue(large.fill);
    const { response, joinsQueue } = start("/growing.png");
    await joinsQueue();
    await truncate(file, 250 * MB);
    release();
    expect((await response).status).toBe(200);
  });

  test("waits for its new size when it grew during the read", async () => {
    const file = await createFile("growing.png", MB);
    const release = await fillQueue(large.fill);
    onRead = async (read, ...options) => {
      await truncate(file, 20 * MB);
      return read(...options);
    };
    const { response, joinsQueue } = start("/growing.png");
    await joinsQueue();
    await joinsQueue();
    expect(sources).toHaveLength(0);
    expect(targets[0]).toHaveLength(0);
    release();
    // Never cut off at the size it had before.
    expect(await (await response).text()).toHaveLength(20 * MB);
  });

  test("passes on only what was read when it got shorter", async () => {
    const file = path.join(client, "shrinking.png");
    await writeFile(file, "a longer image");
    onRead = async (read, ...options) => {
      await truncate(file, 8);
      return read(...options);
    };
    expect(await load("/shrinking.png")).toBe("a longer");
  });

  test("is read again when it was written anew during the read", async () => {
    const file = path.join(client, "rewritten.png");
    await writeFile(file, "the old image");
    onRead = async (read, ...options) => {
      onRead = async () => {
        onRead = plainRead;
        await writeFile(file, "a new one");
        return { bytesRead: 0 };
      };
      return read(options[0], options[1], 4, options[3]);
    };
    expect(await load("/rewritten.png")).toBe("a new one");
  });

  test("is read whole when it arrives in parts", async () => {
    await writeFile(path.join(client, "parts.png"), "in small parts");
    onRead = (read, buffer, offset, length, position) =>
      read(buffer, offset, Math.min(length, 3), position);
    expect(await load("/parts.png")).toBe("in small parts");
  });

  test("fails when it never delivers the size it reports", async () => {
    await createFile("short.png", MB);
    onRead = async () => ({ bytesRead: 0 });
    expect((await respond("/short.png")).status).toBe(500);
  });

  test("closes the file when the read fails", async () => {
    await createFile("broken.png", MB);
    onRead = () => Promise.reject(new Error("broken disk"));
    expect((await respond("/broken.png")).status).toBe(500);
    expect(targets[0]).toHaveLength(0);
  });

  test("is passed on when only closing it fails", async () => {
    failsToClose = true;
    expect(await load("/pub.png")).toBe("public");
  });

  test("keeps its place until the read ends, whatever the service", async () => {
    await createFile("left.png", MB);
    for (const service of ["astro/assets/services/sharp", "./src/own.ts"]) {
      imageConfig.service.entrypoint = service;
      const visitor = new AbortController();
      const started = Promise.withResolvers<void>();
      const finished = Promise.withResolvers<void>();
      onRead = async (read, ...options) => {
        started.resolve();
        await finished.promise;
        return read(...options);
      };
      const response = respond("/left.png", { signal: visitor.signal });
      await started.promise;
      visitor.abort();
      let isEmpty = false;
      const empty = expectQueueEmpty(small.fill).then(() => {
        isEmpty = true;
      });
      await Bun.sleep(20);
      expect(isEmpty).toBe(false);
      finished.resolve();
      expect((await response).body).toBeNull();
      await empty;
    }
  });

  test("isn't passed on for a visitor who leaves during the read", async () => {
    await createFile("left.png", MB);
    const visitor = new AbortController();
    onRead = (read, ...options) => {
      visitor.abort();
      return read(...options);
    };
    const response = await respond("/left.png", { signal: visitor.signal });
    expect(response.body).toBeNull();
    expect(sources).toHaveLength(0);
    expect(targets[0]).toHaveLength(0);
  });
});

describe("the size limit of a source", () => {
  const LIMIT = 10 * MB;
  beforeEach(async () => {
    await setSizeLimit(LIMIT);
    sources.length = 0;
    logged.length = 0;
  });
  afterEach(() => setSizeLimit(Number.MAX_SAFE_INTEGER));

  test("refuses a larger file without reading it", async () => {
    await createFile("at-limit.png", LIMIT);
    expect((await respond("/at-limit.png")).status).toBe(200);
    expect(sources).toHaveLength(1);

    await createFile("over.png", LIMIT + 1);
    // It needn't wait for its turn, because it isn't read.
    const release = await fillQueue([1000 * MB]);
    const response = await respond("/over.png");
    release();
    expect(response.status).toBe(413);
    expect(await response.text()).toBe("Image source too large");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(sources).toHaveLength(1);
  });

  test("names every file, its size, the limit and the option once", async () => {
    await createFile("first.png", 12 * MB);
    await createFile("second.png", 13 * MB);
    // However it is requested, the log has the name of the file.
    for (const href of [
      `/${"./".repeat(150)}first.png`,
      "/first.png",
      "/pub.png/../second.png?v=1",
      "/docs/second.png",
    ]) {
      expect((await respond(href)).status).toBe(413);
    }
    expect(logged).toHaveLength(2);
    expect(logged[0]).toStartWith(
      '"first.png" in the client output is 12582912',
    );
    expect(logged[1]).toStartWith('"second.png" in the client output is');
    expect(logged[1]).toContain("limit of 10485760");
    expect(logged[1]).toContain("imageSourceSizeLimit");
  });

  test("keeps errors out of the route cache", async () => {
    await createFile("over.png", LIMIT + 1);
    cacheOptions.length = 0;
    expect((await respond("/pub.png")).status).toBe(200);
    expect(cacheOptions).toEqual([]);
    // Refused, answered with an error by Astro, and failed with an exception.
    for (const [href, outcome, status] of [
      ["/over.png", undefined, 413],
      ["/pub.png", "damaged", 500],
      ["/pub.png", "fail", 500],
    ] as const) {
      cacheOptions.length = 0;
      expect((await respond(href, {}, outcome)).status).toBe(status);
      expect(cacheOptions).toEqual([false]);
    }
    // Calling it without a cache makes Astro log a warning.
    cache.enabled = false;
    await respond("/over.png");
    cache.enabled = true;
    expect(cacheOptions).toEqual([false]);
  });

  test("answers, and holds no place, when the app has no cache", async () => {
    await createFile("over.png", LIMIT + 1);
    for (const [href, outcome, status] of [
      ["/over.png", undefined, 413],
      ["/pub.png", "damaged", 500],
      ["/pub.png", "fail", 500],
      ["/pub.png", undefined, 200],
    ] as const) {
      hasCache = false;
      expect((await respond(href, {}, outcome)).status).toBe(status);
      hasCache = true;
      for (const { fill } of QUEUES) await expectQueueEmpty(fill);
    }
  });

  test("refuses a file that grew over it just before the read", async () => {
    const file = await createFile("grows-late.png", 9 * MB);
    onRead = async (read, ...options) => {
      await truncate(file, 11 * MB);
      return read(...options);
    };
    const response = await respond("/grows-late.png");
    onRead = plainRead;
    expect(response.status).toBe(413);
    expect(sources).toHaveLength(0);
    await expectQueueEmpty(QUEUES[0]!.fill);
  });

  test("refuses a file that grew over it while it waited", async () => {
    const file = await createFile("growing.png", MB);
    const releaseSmall = await fillQueue(QUEUES[1]!.fill);
    const releaseLarge = await fillQueue(QUEUES[0]!.fill);
    const { response, joinsQueue } = start("/growing.png");
    await joinsQueue();
    await truncate(file, 11 * MB);
    releaseSmall();
    // It needn't wait again, because it isn't read.
    expect((await response).status).toBe(413);
    releaseLarge();
    expect(sources).toHaveLength(0);
    expect(logged[0]).toContain("11534336 bytes");
    for (const { fill } of QUEUES) await expectQueueEmpty(fill);
  });
});

describe("a file that is not an image", () => {
  const PIXEL = path.resolve(
    import.meta.dir,
    "../fixture/src/assets/pixel.png",
  );
  const NOT_IMAGES: [string, string | Buffer][] = [
    ["robots.txt", "User-agent: *"],
    ["sitemap.xml", '<?xml version="1.0"?><urlset></urlset>'],
    ["guide.pdf", "%PDF-1.7\n1 0 obj\n"],
    ["font.woff2", Buffer.from("wOF2\0\x01\0\0 font data")],
    ["font.ttf", Buffer.from([0, 1, 0, 0, 0, 15, 0, 128, 0, 3, 0, 112])],
    ["clip.mp4", Buffer.from("\0\0\0\x14ftypisom\0\0\x02\0isom")],
    ["clip.webm", Buffer.from("1a45dfa39f42868101", "hex")],
    ["files.zip", Buffer.from("PK\x03\x04\x14\0\0\0\0\0")],
    ["CNAME", "example.com"],
    ["empty.txt", ""],
    ["short", "ok"],
    ["five", "12345"],
  ];
  beforeEach(() => {
    imageConfig.service.entrypoint = "astro/assets/services/sharp";
    sources.length = 0;
    logged.length = 0;
    cacheOptions.length = 0;
  });

  test.each(["manifest.webmanifest", "style.css", "STYLE.CSS"])(
    "refuses %s without reading it",
    async (name) => {
      await writeFile(path.join(client, name), "<svg width='1'></svg>");
      expect(await load(`/${name}`)).toBe("not-found");
      expect(sources).toHaveLength(0);
    },
  );

  test.each(NOT_IMAGES)("answers 404 for %s", async (name, content) => {
    await writeFile(path.join(client, name), content);
    for (const href of [`/${name}`, `/docs/./${name}?v=2`, `/${name}`]) {
      const response = await respond(href, {}, "sharp");
      expect(response.status).toBe(404);
      expect(await response.text()).toBe("Not Found");
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(cacheOptions).toEqual([false, false, false]);
    expect(sources.every(({ length }) => length === 0)).toBe(true);
    for (const { fill } of QUEUES) await expectQueueEmpty(fill);
    // However often and in whatever way it is requested.
    expect(logged).toHaveLength(1);
    expect(logged[0]).toStartWith(`${JSON.stringify(name)} in the client`);
  });

  test("optimizes an image whatever its name", async () => {
    const image = await Bun.file(PIXEL).bytes();
    for (const name of ["photo", "photo.txt", "photo.1f2e3d", "photo.png"]) {
      await writeFile(path.join(client, name), image);
      expect((await respond(`/${name}`, {}, "sharp")).status).toBe(200);
    }
    expect(logged).toHaveLength(0);
  });

  test("still answers 500 for a damaged image", async () => {
    const image = Buffer.from(await Bun.file(PIXEL).bytes());
    const signature = image.subarray(0, 8);
    for (const [name, content] of [
      ["damaged.png", Buffer.concat([Buffer.alloc(8, 9), image.subarray(8)])],
      ["damaged.JPG", Buffer.from("not a photo")],
      ["empty.webp", Buffer.alloc(0)],
      // Without an image extension, but with the start of an image.
      ["cut", Buffer.concat([signature, Buffer.alloc(16)])],
    ] as const) {
      await writeFile(path.join(client, name), content);
      const response = await respond(`/${name}`, {}, "sharp");
      expect([name, response.status]).toEqual([name, 500]);
    }
  });

  test("still answers 500 when the service or the disk fails", async () => {
    await writeFile(path.join(client, "robots.txt"), "User-agent: *");
    await writeFile(path.join(client, "tiny.png"), "ok");
    for (const name of ["robots.txt", "tiny.png"]) {
      expect((await respond(`/${name}`, {}, "fail")).status).toBe(500);
    }
    onRead = () => Promise.reject(new RangeError("broken disk"));
    const response = await respond("/robots.txt", {}, "sharp");
    onRead = plainRead;
    expect(response.status).toBe(500);
  });

  test("never blames a service failure on a very short file", async () => {
    imageConfig.service.entrypoint = "./src/image-service.ts";
    for (const [name, content, status, given] of [
      // Too short for any image, so no service is asked.
      ["short", "1234567", 404, 0],
      ["longer", "12345678", 500, 1],
    ] as const) {
      sources.length = 0;
      await writeFile(path.join(client, name), content);
      const response = await respond(`/${name}`, {}, "range");
      expect([name, response.status]).toEqual([name, status]);
      expect(sources).toHaveLength(given);
    }
  });
});
