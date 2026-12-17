# Contributing

Requirements: Bun 1.4.5 or newer and Node.js 22.23.4 or newer (the minimum for current Astro 7 releases).

```sh
bun install --frozen-lockfile
scripts/verify            # everything CI runs (same as --full)
scripts/verify --changed  # fast loop: format, lint, typecheck, affected unit tests
```

Run `bun run format` to apply Oxfmt, including to Astro fixture files. `bun run check` checks formatting, runs type-aware Oxlint with warnings denied, checks types with TypeScript, runs unit tests and verifies the built package. The full verification also runs the integration fixture.

`--changed` compares against `origin/main`; set `VERIFY_BASE` to use another ref. It only runs unit tests whose imports changed, so run the full `scripts/verify` before pushing.

Keep changes focused and add a regression test for behavior changes. Changes to supported Astro or Bun versions must update the compatibility matrix and README.

The supported floors (`engines.bun`, `peerDependencies.astro`, the pinned `@types/bun` and CI's "oldest supported" job) rise only when an older release has a security advisory, and then all together. Bumping the Bun used to develop and release (`packageManager`, the other CI jobs and `publish.yml`) leaves them alone. `test/unit/supported-versions.test.ts` checks both.

## Testing against another Astro or Bun

CI's integration matrix runs the packed fixture against the oldest supported and the newest releases. To do the same locally:

- Astro: `ASTRO_VERSION=<version> scripts/verify --integration` builds the fixture against that Astro.
- Bun: install it in a scratch directory with Bun's installer (`curl -fsSL https://bun.sh/install | BUN_INSTALL="$TMPDIR/bun-<version>" bash -s bun-v<version>`), put its `bin` first on `PATH`, then run `bun install --frozen-lockfile` and the same command.

## Releasing

Only stable `X.Y.Z` versions are released, from `main`, to npm `latest`: no pre-release versions, other dist-tags or GitHub pre-releases. A patch for fixes; a minor when it adds a feature or raises a supported floor.

1. On the commit to release, `scripts/guard v<previous version>` passes: the unit tests with every line of `src/` changed since the last release covered, and the packed fixture.
2. A `Release X.Y.Z` pull request sets `package.json` `version`, adds the `CHANGELOG.md` section (`### Breaking` / `### Added` / `### Changed` / `### Fixed`, in user language, crediting reporters and contributors) and updates the README "Latest version" row.
3. After it merges, tag the merge commit and push the tag by name: `git tag vX.Y.Z <sha> && git push origin vX.Y.Z` (never `--tags`; never move or reuse a pushed tag).
4. `.github/workflows/publish.yml` checks the tag is a plain `vX.Y.Z` matching `package.json` (`scripts/release-version.ts`) on a commit in `main`, runs `scripts/verify --full`, publishes to npm with provenance through trusted publishing (skipped if the version exists) and creates the GitHub release.
5. Replace the generated notes (a pull request list) with hand-written ones from the CHANGELOG section: `gh release edit vX.Y.Z -R Igloczek/astro-bun-adapter --notes-file <file>`. Match the earlier releases: an optional one-paragraph lead, then `### Breaking` / `### New` / `### Changed` / `### Fixes` (and `### Clarified` for documented behaviour that didn't change), only the sections that apply, bullets that open with a bold user-facing sentence, and a closing `**Full changelog:** https://github.com/Igloczek/astro-bun-adapter/compare/vA...vB` line. Leave out internal tooling and dependency bumps users don't feel.
6. Done when `npm view @igloczek/astro-bun-adapter version` shows `X.Y.Z` and `main` CI is green. If the publish run fails, fix it on `main` and release the next patch.

By participating, you agree to follow the [Contributor Covenant](https://www.contributor-covenant.org/version/2/1/code_of_conduct/).
