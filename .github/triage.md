# Issue triage

Project facts for triaging `@igloczek/astro-bun-adapter`. The procedure, replies, closing and releases follow the playbook in [`.agent/oss/`](../.agent/oss/topics/triage.md); this file only adds what is specific to this project.

- **Docs:** `README.md` (setup, options, comparison table), `CONTRIBUTING.md`, [`docs/FAQ.md`](../docs/FAQ.md); released changes in `CHANGELOG.md`.
- **Versions:** `npm view @igloczek/astro-bun-adapter versions --json` and `gh release list -R Igloczek/astro-bun-adapter` (a version a user names may not exist).
- **Labels:** `bug`, `enhancement`, `question`, `documentation`, `duplicate`, `invalid`, `wontfix`, `help wanted`, `good first issue`, plus the playbook's `triaged`, `needs-repro` and `awaiting-confirmation`. `dependencies`, `github_actions` and `javascript` are Dependabot's.
- **Security:** vulnerabilities go privately through [`SECURITY.md`](../SECURITY.md).

## Scope

- **In scope:** anything that stops an Astro server app (`output: "server"`) from running correctly on this adapter, support for Astro server features, reverse-proxy handling, middleware mode, static asset safety, body limits, timeouts and `reusePort` ([`AGENTS.md`](../AGENTS.md) "What matters").
- **Out of scope** ("What doesn't matter"), with what to suggest instead:
  - TLS termination, HTTP/2 and HTTP/3, compression, Unix sockets: a reverse proxy or CDN in front.
  - WebSockets or other raw `Bun.serve()` options: middleware mode in the app's own `Bun.serve()`.
  - An adapter-level response cache: Astro's cache providers (`Astro.cache`, `memoryCache()`).
  - Static-site optimisation: Astro's static output.
- **Common answers** are in [`docs/FAQ.md`](../docs/FAQ.md) and `.agent/knowledge/support-*.md` (`Astro.url` shows `localhost`, client IP behind a proxy, middleware mode, sessions location).

## What to ask reporters for

Ask only for what is missing, by name ([`docs/FAQ.md`](../docs/FAQ.md#what-to-attach-to-a-bug-report) lists it for users):

- Astro, Bun and adapter versions (`bun pm ls`, `bun --version`) and the OS.
- The adapter options in `astro.config.*` and any `ASTRO_BUN_*`, `HOST` or `PORT` environment variables (secrets removed).
- Mode: standalone (`bun ./dist/server/entry.mjs`), middleware (the Fetch handler in their own `Bun.serve()`), `supervise()`, or `astro preview`.
- Proxy or CDN in front, and which forwarded headers it sets.
- The exact error or response, and a minimal reproduction (a small repository or a StackBlitz project).

## Reproducing

- A minimal Astro app in a scratch directory (`output: "server"`, `adapter: bun()`) depending on this repository's packed build (`bun run build && bun pm pack`) or a published version; `bun run build`, then start it in the reporter's mode.
- `scripts/verify` and `test/fixture/` cover most features end to end; `ASTRO_VERSION=<version> scripts/verify --integration` runs the fixture against a specific Astro.
- A reproduced bug becomes a red-first test: `test/unit/` for adapter logic, the packed fixture (`test/fixture/`, `scripts/integration.ts`) for anything a real build and a running server must show.
