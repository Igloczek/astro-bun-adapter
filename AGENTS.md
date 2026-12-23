# AGENTS.md

`@igloczek/astro-bun-adapter` runs Astro 7 server apps on Bun's native `Bun.serve()`. The goal: the best Bun adapter for **server-rendered Astro apps** (`output: "server"`). An app switches to it, keeps working on every Astro, Bun and adapter upgrade, and every Astro server feature works with no extra setup; when something can't work, the build or server says exactly what to change.

## The playbook wins

How this repository is run (autonomy and the council, engineering, issues and comms, releases, closing, security, dependencies, memory, `Chief of staff`) is the shared playbook in [`.agent/oss/`](.agent/oss/README.md), vendored byte for byte: never edit it here. It wins on everything it covers. Project values are in [`.agent/oss.json`](.agent/oss.json); [`docs/FAQ.md`](docs/FAQ.md) is generated from both. This file only adds what is specific to this project.

## What matters

**Every server-side Astro feature works, with no extra setup** (top priority): Astro Image (`/_image`), sessions (filesystem by default), Actions, server islands, `astro:env` runtime secrets, route caching through Astro's cache providers (`Astro.cache`, `memoryCache()`), middleware and `Astro.clientAddress`, CSP headers, custom 404 and 500 pages, `astro preview`. A new Astro server feature is in scope.

**Running well as a server app:**

- Behind a reverse proxy: trusted `X-Forwarded-For` for client IPs, `X-Forwarded-Proto` for the HTTPS scheme.
- Standalone server, and a Fetch handler (middleware mode) for embedding in your own `Bun.serve()`.
- Safe serving of built assets: traversal and symlink containment, dotfile denial, clean `400` for malformed URLs.
- Request body limits, idle timeouts, several processes on one port (`reusePort`, `supervise()`).
- Server features from the README comparison table that are still missing.

## What doesn't matter

These belong to the reverse proxy or CDN, only help static sites, or have nothing to do with Astro. Don't add them or suggest them as gaps:

- TLS termination (the `tls` option was removed in 1.0.0; don't reintroduce it).
- WebSockets, or any `Bun.serve()` option exposed just because Bun has it. Astro has no WebSocket API; apps that need sockets own their `Bun.serve()` in middleware mode.
- HTTP/2 and HTTP/3; Brotli/gzip compression, pre-compressed assets included; Unix sockets.
- An adapter-level ISR or response cache: Astro's cache providers are the supported path.
- Optimising static output or mostly-static sites.

## Constraints

- Support every Astro 7 release from 7.4.14, and Bun 1.4.5 or newer. CI tests the oldest and newest. Floors rise only for a published advisory (the playbook's security floor); `test/unit/supported-versions.test.ts` keeps `package.json`, CI and the docs in step.
- Zero runtime dependencies.
- Stay close to the upstream `@astrojs/node` integration contract, so Astro fixes carry over. Diverging from it is the maintainer's call.

## Public API

Changes here need the playbook's council: adapter options and their defaults; the package exports (`.`, `./server.js`, `./image-endpoint.js`, `./supervisor`, `./preview.js`) and their signatures; environment variables (`ASTRO_BUN_*`, `HOST`, `PORT`); CLI and `supervise()` behaviour; the supported Astro and Bun ranges. "Not breaking" means all of these keep working unchanged.

## Build, test, architecture

- Use `bun run format` (Oxfmt) and `bun run lint` (type-aware Oxlint via `oxlint-tsgolint`). Use `bun run typecheck` for full typechecking. Keep `tsc` for the build, which emits inferred declarations and declaration maps.
- Commands and requirements: [CONTRIBUTING.md](CONTRIBUTING.md). `scripts/verify` is the one entrypoint and CI runs it: `--changed` while iterating, the full run before every push. `--changed` follows imports, so it misses tests that read files from disk (`bun.lock`, `package.json`, fixtures): use the full run for dependency, packaging or fixture changes.
- `scripts/guard [BASE]` is the regression guard before a release: unit tests with coverage of every `src/` line changed since `BASE`, then the packed fixture.
- `src/` is the adapter: `index.ts` (integration), `serve-app.ts` and `serve-static.ts` (request handling), `image-endpoint.ts` (local images from disk), `unhandled-rejections.ts`, `standalone.ts`, `server.ts`, `supervisor.ts`, `worker.ts`, `preview.ts`.
- Unit tests (`test/unit/`) run with `bun test --parallel`, each file in its own worker: no shared ports, fixed temp paths or global state across files. Tests in `supervisor.test.ts` also run concurrently, so each gets its own files and env.
- Test where the bug lives: `test/unit/` for adapter logic; the packed Astro fixture (`test/fixture/`, `scripts/integration.ts`) for anything a real `astro build` and a running server must show. A bug that reached a user extends the fixture so its whole class is covered.
- Running against another Astro or Bun: [CONTRIBUTING.md](CONTRIBUTING.md#testing-against-another-astro-or-bun). Releasing: [CONTRIBUTING.md](CONTRIBUTING.md#releasing).
- `@types/bun` stays pinned to the minimum supported Bun, so newer Bun APIs fail typechecking instead of breaking users on the oldest Bun.

## Project rules

- **README comparison table:** one table, no notes. Every cell about another adapter, and any other public claim about one, comes from actually installing and running it, not its peer range or README, in wording fair to other maintainers. When a gap closes here, update this adapter's column in the same change.
- **Never publish a security vulnerability found in another adapter.** Report it privately to its maintainers.
- Triage facts for this project (docs, labels, what to ask for, how to reproduce): [`.github/triage.md`](.github/triage.md).
- Project memory: `.agent/knowledge/` and `.agent/decisions/` (the playbook's memory topic). `.agent/oss/` is the playbook, not memory.
