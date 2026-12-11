# HTTP/2 was declined

**Decision:** an opt-in `http2` option (#39, using `Bun.serve`'s HTTP/2 from Bun 1.4.3) was built and closed unmerged on 2026-10-25.

**Why:** closed as "HTTP/2 belongs to the reverse proxy, not the adapter". An option exposed only because Bun has it is also public API to keep supporting. A request for HTTP/2, HTTP/3, compression, Unix sockets or other raw `Bun.serve()` options gets the same answer.

Context that would matter if this is ever revisited: HTTP/2 in Bun 1.4.1 and 1.4.2 leaked a pending request under client flow control, so `server.stop()` hung (fixed in 1.4.3, oven-sh/bun cf16723).
