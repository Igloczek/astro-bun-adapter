# WebSockets are out of scope

**Decision:** WebSockets were dropped from the scope and from the README comparison table (fb285ec, 2026-10-25).

**Why:** Astro has no WebSocket API, so an adapter-level endpoint would only re-expose `Bun.serve()`'s `websocket` option without integrating with anything in Astro. Apps that need sockets own their `Bun.serve()` in middleware mode and route upgrades themselves before calling the adapter's `handler`.
