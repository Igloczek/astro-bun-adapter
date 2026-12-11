# Contributing

Requirements: Bun 1.4.5 or newer and Node.js 22.23.4 or newer (the minimum for current Astro 7 releases).

```sh
bun install --frozen-lockfile
scripts/verify            # everything CI runs (same as --full)
scripts/verify --changed  # fast loop: format, lint, typecheck, affected unit tests
```

`--changed` compares against `origin/main`; set `VERIFY_BASE` to use another ref. It only runs unit tests whose imports changed, so run the full `scripts/verify` before pushing.

Keep changes focused and add a regression test for behavior changes. Changes to supported Astro or Bun versions must update the compatibility matrix and README.

The supported floors (`engines.bun`, `peerDependencies.astro`, the pinned `@types/bun` and CI's "oldest supported" job) rise only when an older release has a security advisory, and then all together. Bumping the Bun used to develop and release (`packageManager`, the other CI jobs and `publish.yml`) leaves them alone. `test/unit/supported-versions.test.ts` checks both.

By participating, you agree to follow the [Contributor Covenant](https://www.contributor-covenant.org/version/2/1/code_of_conduct/).
