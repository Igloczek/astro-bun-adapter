# The regression guard (`scripts/guard`)

The playbook runs `{config.guard}` on the exact commit before every release; here that is `scripts/guard [BASE]` (BASE defaults to `origin/main`; for a release, the previous tag). Added with the playbook adoption (`decisions/2026-12-13-adopt-oss-autopilot-playbook.md`).

It runs, in order:

1. `bun test --parallel test/unit --coverage` (lcov), then `scripts/changed-coverage.ts`: every executable line of `src/` changed since the merge base with BASE, working tree included, must be run by a unit test. Type-only modules, `.d.ts` files and files outside `src/` are ignored. A module no unit test loads counts all its changed code lines as uncovered.
2. `scripts/verify --integration`: the real-path tests, the packed Astro fixture (a real `astro build` served by standalone, middleware, supervisor and preview servers, checked over HTTP).

**The real-path fallback:** Bun only measures coverage inside the `bun test` process, so code that runs only in spawned servers (`serve-static.ts`, `standalone.ts`, `server.ts`, `supervisor.ts`, `worker.ts` paths) shows as uncovered there. Uncovered changed lines pass only when the same change also edits a real-path test: `scripts/integration.ts`, `test/fixture/` or `test/unit/supervisor.test.ts` (`REAL_PATH_TESTS`), which the guard then runs. A change to unit tests alone does not excuse them.

**Limits:** Bun's line coverage counts a one-line arrow function as run when its module loads, so a body on the same line as its declaration looks covered. The unit test suite covered about 66% of `src/` lines when the guard was added; `serve-static.ts` is almost entirely fixture-only.
