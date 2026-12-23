import { expect, test } from "bun:test";

import { freeSource, holdSourceBytes } from "../../src/image-queue.ts";

const MB = 1024 * 1024;

/** Asks for `size` bytes and records when they are granted. */
function ask(size: number) {
  const controller = new AbortController();
  const request = {
    state: "waiting",
    leave: () => controller.abort(),
    release: () => {},
    settled: Promise.resolve(),
  };
  request.settled = holdSourceBytes(size, controller.signal).then((release) => {
    request.state = release ? "started" : "left";
    if (release) request.release = release;
  });
  return request;
}

/** Everything was given back: a file over the limit only starts alone. */
async function expectNothingHeld() {
  for (const size of [1000 * MB, 8 * MB]) {
    const all = Array.from({ length: size > 8 * MB ? 1 : 8 }, () => ask(size));
    await Bun.sleep(0);
    expect(all.map(({ state }) => state)).toEqual(all.map(() => "started"));
    for (const { release } of all) release();
  }
}

test("large files start in order while they fit in 256 MB together", async () => {
  const [a, b, c, d] = [
    ask(100 * MB),
    ask(100 * MB),
    ask(100 * MB),
    ask(9 * MB),
  ];
  await Bun.sleep(0);
  expect([a, b, c, d].map(({ state }) => state)).toEqual([
    "started",
    "started",
    "waiting",
    "waiting",
  ]);
  a.release();
  a.release();
  await Promise.all([c.settled, d.settled]);
  for (const { release } of [b, c, d]) release();
  await expectNothingHeld();
});

test("a file over the limit runs alone", async () => {
  const before = ask(10 * MB);
  const huge = ask(5000 * MB);
  const after = ask(10 * MB);
  await Bun.sleep(0);
  expect(huge.state).toBe("waiting");
  before.release();
  await huge.settled;
  await Bun.sleep(0);
  expect(after.state).toBe("waiting");
  huge.release();
  await after.settled;
  after.release();
  await expectNothingHeld();
});

test("small files don't wait for large ones, and have their own limit", async () => {
  const huge = ask(5000 * MB);
  const queued = ask(100 * MB);
  const small = Array.from({ length: 9 }, () => ask(8 * MB));
  await Bun.sleep(0);
  expect(queued.state).toBe("waiting");
  expect(small.filter(({ state }) => state === "started")).toHaveLength(8);
  small[0]!.release();
  await small[8]!.settled;
  for (const { release } of small.slice(1)) release();
  huge.release();
  await queued.settled;
  queued.release();
  await expectNothingHeld();
});

test("a visitor who leaves gives up the place in the queue", async () => {
  const first = ask(200 * MB);
  const blocked = ask(250 * MB);
  const next = ask(20 * MB);
  await Bun.sleep(0);
  expect(next.state).toBe("waiting");
  blocked.leave();
  await Promise.all([blocked.settled, next.settled]);
  expect(blocked.state).toBe("left");
  expect(next.state).toBe("started");

  // Leaving after the start changes nothing: the request gives it back itself.
  next.leave();
  first.release();
  next.release();

  // Leaving just as the turn comes gives it back too.
  const [head, tail] = [ask(256 * MB), ask(100 * MB)];
  await Bun.sleep(0);
  head.release();
  tail.leave();
  await tail.settled;
  expect(tail.state).toBe("left");

  const gone = new AbortController();
  gone.abort();
  expect(await holdSourceBytes(MB, gone.signal)).toBeUndefined();
  await expectNothingHeld();
});

test("frees a source only when no other buffer shares its memory", () => {
  const own = Buffer.from(new ArrayBuffer(8));
  freeSource(own);
  expect(own).toHaveLength(0);
  // An image service may have moved it to a worker.
  expect(() => freeSource(own)).not.toThrow();

  const shared = Buffer.from(new TextEncoder().encode("first second").buffer);
  const first = shared.subarray(0, 5);
  freeSource(first);
  expect(String(first)).toBe("first");
  expect(String(shared)).toBe("first second");
});
