# No build step for a single executable, for now

**Decision:** the adapter doesn't get an opt-in step that makes `astro build` produce a single executable (#139). The README's `bun compile` steps stay the supported way.

**Why:** those steps already give a working single executable. Tested with adapter 1.8.3, Astro 7.5.3 and Bun 1.5.0 on Linux x64, alone in a clean Debian container: the four compared responses (an on-demand page, a prerendered page, a public file, a resized image) matched the regular build, and with two workers a killed worker was replaced. An integration of about 20 lines in the app did the same during `astro build` when Astro ran under Bun, so a project that wants one command can have it without the adapter.

**Cost of an option:** `bun compile` is experimental and missing from Bun 1.4.5, our floor (`2026-12-11-bun-floor-1-4-5.md`). A setting for the number of workers would partly reverse `2026-10-26-supervise-instead-of-workers-option.md`.

**Reconsider when** someone outside the project needs it, or when Bun marks ahead-of-time compilation stable and our Bun floor includes it.

**Not tested:** ARM64, musl builds (beyond the later small check in `.agent/knowledge/bun-compile-embedded-files.md`), native packages other than Sharp, shutdown with requests in flight.
