# Reported fixes ship only after a test reproduces them; no pre-release builds

**Decision:** a fix for a user-reported issue or PR ships only once a red-first test reproduces the reported failure: the test fails on `main` with the same error, status or wrong output, under the conditions the report names, and passes with the fix. A test that only exercises the code path, or passes on `main`, does not count; when in doubt it is not reproduced. Then the PR merges and ships at once as a patch, and the comment names the test and asks the reporter to confirm on their setup.

When we can't reproduce it, nothing merges or ships. We ask the reporter for a minimal reproduction (a small repo or a StackBlitz), claim nothing, and keep the issue open. One reminder after about 7 days; after that the issue stays open and the daily sweep lists it.

Only stable `X.Y.Z` versions are released, from `main`, to npm `latest`. No alpha, beta or other pre-release versions, no other npm dist-tags, no GitHub pre-releases, and no builds of unmerged branches for users. Every release and the daily sweep check for strays and remove them; stable versions are never deleted.

**Why:** this replaces the alpha flow from #84 and #86, where fixes we couldn't reproduce shipped as `X.Y.Z-alpha.<issue>.<n>` builds of unmerged branches for the reporter to test. An npm package is easy for us to install and test ourselves, so a reporter's minimal reproduction turned into a failing test proves more than an alpha they try for us, and pre-release versions only clutter npm and GitHub.

**How it is enforced:** `scripts/release-version.ts` (`test/unit/release-version.test.ts`) fails `.github/workflows/publish.yml` for any tag that isn't a plain `vX.Y.Z` matching `package.json`, and the workflow refuses a tag whose commit isn't on `main`, publishes with `npm publish --tag latest` and creates no pre-release. Trusted publishing only grants `npm publish`, and agents have no npm login, so unpublishing, deprecating or removing a dist-tag on npm goes to the maintainer. Mechanics and commands live in `AGENTS.md` "Releases", and the reporter flow in `.github/triage.md` "Building and shipping".
