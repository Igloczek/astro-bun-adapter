# Dependabot uses the native `bun` ecosystem

**Decision:** `.github/dependabot.yml` updates JavaScript dependencies through `package-ecosystem: bun`, not `npm` (#4, 2026-07-31).

**Why:** the `npm` ecosystem updated `package.json` without `bun.lock`, so every `bun install --frozen-lockfile` CI job failed (#2). The `bun` ecosystem regenerates the lockfile. It can still drop `libc` fields; see `knowledge/dependabot-and-lockfile-traps.md`.
