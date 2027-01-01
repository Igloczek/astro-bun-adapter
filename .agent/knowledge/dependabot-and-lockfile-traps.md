# Dependabot and bun.lock traps

- **Use the `bun` ecosystem.** The original `npm` ecosystem config changed only `package.json`, so every frozen-lockfile CI job failed (#2, fixed by #4).
- **Dependabot can strip `libc` fields from `bun.lock`.** In #58 it dropped them from every Linux native binary (sharp, oxlint, lightningcss, compiler bindings), so Bun could not tell glibc from musl builds and installed both. #60 restored the 42 fields without re-resolving; a full re-resolve would have pulled unrelated upgrades (`@emnapi/*` 2.0.0 betas). Check a Dependabot lockfile diff for removed `libc` lines before merging. It did again in #137 (all 62); copying `libc` from the old lockfile by package name, without re-resolving, gave values matching npm registry metadata.
- **A small Astro bump can leave an old nested helper.** `bun install` for 7.5.8 kept `@astrojs/internal-helpers` 0.14.1 (GHSA-j5fq-ph8w-w355) nested under `@astrojs/markdown-satteri`, whose range `^0.14.1` the new 0.14.2 also satisfies. Deleting the nested entry from `bun.lock` and running `bun install --frozen-lockfile` is enough.
- **CodeQL `init` and `analyze` must move together.** Separate PRs each failed CodeQL because they mixed action versions, so `.github/dependabot.yml` groups `github/codeql-action*` (#32).
- **`@types/bun` is ignored by Dependabot** on purpose; see `decisions/2026-10-25-pin-types-bun-to-minimum.md`.
- Changes to `bun.lock`, `package.json` or fixtures are invisible to `scripts/verify --changed`: editing `bun.lock` affects 0 unit test files (#68). Run the full `scripts/verify`.
