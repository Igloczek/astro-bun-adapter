# Multiple processes come from an app-owned supervise() script

**Decision:** 1.2.0 (#53, 2026-10-26) removed the `workers` and `beforeStart` options and `ASTRO_BUN_WORKERS` with no deprecation period, and added `supervise()` from `@igloczek/astro-bun-adapter/supervisor`.

**Why:** in 1.0/1.1, importing `dist/server/entry.mjs` with `workers > 1` silently turned the process into a supervisor (#45). All the apps then on 1.x ran middleware mode with their own `server.ts`, where the hidden supervisor only forwarded signals and nothing drained the app's `Bun.serve()`. An explicit script makes setup code, workers and shutdown plain code the app can read, and keeps the supervisor process small: it imports nothing from Astro or the app, which `package-check` enforces.

**Behaviour to keep:** the build fails with a pointer to `supervise()` while `workers` or `beforeStart` is set; Linux only (one process elsewhere); workers watch their parent and use the supervisor's deadline if it dies.
