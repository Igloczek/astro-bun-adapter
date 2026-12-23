# Image requests share a limit on source bytes, with no option

**Decision:** in each server process, the adapter's image endpoint holds at most 256 MB of source files over 8 MB at once, and separately at most 64 MB of smaller ones (`src/image-queue.ts`). A larger file than its limit runs alone, if `imageSourceSizeLimit` lets it through. Other requests wait in order, and leave the queue when the visitor does. A source is freed as soon as a built-in image service is done with it.

**Why:** the endpoint must give the image service a whole file as a buffer, so memory grew with the file size times the parallel requests. Reading, not decoding, was most of it.

- **Bytes, not a number of requests:** a few slots still hold several hundred MB with large files, and slow down small ones.
- **Freeing at once:** Bun collects finished buffers late, so a limit without it doesn't bound memory. Forcing a garbage collection pauses the server for 100 ms or more with a large heap.
- **Only for services known to be done** (`sharp`, `noop`, `@astrojs/image-napi`): another service may keep the buffer. Its buffers wait for the normal garbage collection, and because it may never answer, its share is also given back when the visitor leaves.
- **256 MB:** with 128 MB, bursts of 70 MB originals took more than twice as long.
- **A queue of its own for small files:** otherwise an ordinary image waits for seconds behind large ones.
- **Not memory-mapped:** Bun crashes when a mapped file is truncated, as a deploy can do.

**Keep in mind:** remote images don't count. A source returned unchanged is copied into the response, which stays in memory until the visitor has it. With few CPU cores, a small image can still wait for the image library's own threads.

A visitor who leaves the queue gets a `500` without a body, so that the answer can't be cached for others.
