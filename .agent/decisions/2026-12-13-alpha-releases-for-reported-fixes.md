# Fixes for user-reported issues release only once we are sure they work

**Decision:** a fix tied to a specific user-reported issue or PR gets no stable or beta release until we are sure it works, however urgent the issue. Two cases:

- **Reproduced:** a red-first test fails on `main` with the reported failure (the same error, status or wrong output, under the conditions the report names) and passes with the fix, or we saw that failure on a setup we have and saw it gone with the fix. A test that only exercises the code path, or passes on `main`, does not count; when in doubt it is not reproduced. The PR merges and ships at once as a patch. The comment names the test or the verification and still asks the reporter to confirm on their setup.
- **Not reproduced:** the fix depends on an environment, platform, deployment or setup we don't have. Only an alpha is published, built from the unmerged fix branch, `X.Y.Z-alpha.<issue>.<n>` (X.Y.Z is the version the fix would ship in, n counts builds for that issue), under the npm `alpha` dist-tag and as a GitHub pre-release. The PR merges only after the reporter or another affected user confirms the alpha fixes it; then it ships at once as a stable patch. Comments say "this should fix it, please try the alpha". No answer: one reminder after about 7 days, then the daily sweep lists it and `Chief of staff` escalates to the maintainer. Never merged on the assumption that it works.

Closing: after the stable release, an issue closes only when a named test reproduces the failure or the reporter confirmed the fix; the comment names which, and replying reopens it. A fix verified only by hand stays open until someone confirms. The star request still comes only after the reporter confirms.

Beta (`X.Y.Z-beta.<n>`) is only for builds of `main` already known to work.

**Why:** issues had been answered as fixed and closed, and reporters came back saying the problem was still there. A fix verified only against our own fixture is a guess about the reporter's setup. Gating every reported fix on an alpha, as first decided in #84, also delayed fixes we had proven ourselves, so the alpha gate now applies only where we cannot reproduce the failure.

**How it is enforced:** `scripts/release-channel.ts` maps the tag to the npm dist-tag and the GitHub pre-release flag and fails on any version it does not recognise, so an alpha can never become npm `latest` or the GitHub "Latest" release (`test/unit/release-channel.test.ts`). The `npm` environment has no deployment branch policy, so tags on unmerged branches can publish. Mechanics live in `AGENTS.md` "Releases" and "GitHub communication", and the reporter flow in `.github/triage.md` "Building and shipping".

**Scope:** Dependabot updates, internal refactors and anything not tied to a user report keep the normal flow.
