import { open } from "node:fs/promises";

const MB = 1024 * 1024;

interface Waiting {
  size: number;
  start: () => void;
}

/** Image requests that share a limit on the source bytes held at once. */
interface Lane {
  limit: number;
  held: number;
  waiting: Waiting[];
}

function lane(limit: number): Lane {
  return { limit, held: 0, waiting: [] };
}

/** Files up to this size have their own lane, so large ones can't delay them. */
export const SMALL_SOURCE = 8 * MB;
const small = lane(64 * MB);
const large = lane(256 * MB);

/** A file over the limit starts once it can be alone. */
function canStart({ held, limit, waiting }: Lane) {
  const next = waiting[0];
  return next !== undefined && (held === 0 || held + next.size <= limit);
}

function startNext(current: Lane) {
  while (canStart(current)) {
    const next = current.waiting.shift()!;
    current.held += next.size;
    next.start();
  }
}

/**
 * Waits, in order, until a source file of `size` bytes may be read. Returns
 * what gives those bytes back, or `undefined` when the visitor left first.
 */
export async function holdSourceBytes(size: number, signal: AbortSignal) {
  if (signal.aborted) return undefined;
  const current = size > SMALL_SOURCE ? large : small;
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const entry = { size, start: () => resolve(true) };
  const leave = () => {
    const index = current.waiting.indexOf(entry);
    if (index === -1) return;
    current.waiting.splice(index, 1);
    resolve(false);
    startNext(current);
  };
  signal.addEventListener("abort", leave, { once: true });
  current.waiting.push(entry);
  startNext(current);
  const started = await promise;
  signal.removeEventListener("abort", leave);
  if (!started) return undefined;
  let isHeld = true;
  const release = () => {
    if (!isHeld) return;
    isHeld = false;
    current.held -= size;
    startNext(current);
  };
  // The visitor can leave just as the turn comes.
  if (!signal.aborted) return release;
  release();
  return undefined;
}

/**
 * Frees a source now instead of at the next garbage collection, which can be
 * many large files later. A buffer that is part of a larger one stays.
 */
export function freeSource({ buffer, byteLength }: Buffer<ArrayBuffer>) {
  if (buffer.detached) return;
  if (byteLength === buffer.byteLength) buffer.transfer(0);
}

/**
 * Reads a file whole, but never more than the `held` bytes. Without a buffer,
 * the file is larger, and `size` is what it needs.
 */
export async function readSource(file: string, held: number) {
  const handle = await open(file);
  let unused: Buffer<ArrayBuffer> | undefined;
  try {
    const { size } = await handle.stat();
    if (size > held) return { size };
    // Its own memory, not a part of Buffer's shared pool, so it can be freed.
    const buffer = Buffer.allocUnsafeSlow(size);
    unused = buffer;
    let length = 0;
    let isAtEnd = false;
    while (length < size && !isAtEnd) {
      const rest = size - length;
      const { bytesRead } = await handle.read(buffer, length, rest, length);
      length += bytesRead;
      isAtEnd = bytesRead === 0;
    }
    const current = await handle.stat();
    if (current.size > length) {
      // Another try would only end the same way.
      if (current.size === size) {
        throw new Error(`Read ${length} of the ${size} bytes of ${file}`);
      }
      return { size: current.size };
    }
    unused = undefined;
    if (length === size) return { buffer, size };
    // The file got shorter meanwhile.
    return { buffer: Buffer.from(buffer.buffer.transfer(length)), size };
  } finally {
    if (unused) freeSource(unused);
    // It was only read, so nothing is lost when this fails.
    await handle.close().catch(() => undefined);
  }
}
