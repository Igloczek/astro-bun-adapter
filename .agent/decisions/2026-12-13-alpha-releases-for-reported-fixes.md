# Fixes for user-reported issues ship as alphas and merge only after confirmation

**Decision:** a fix tied to a specific user-reported issue or PR is published as an alpha built from the unmerged fix branch, `X.Y.Z-alpha.<issue>.<n>` (X.Y.Z is the version the fix would ship in, n counts builds for that issue), under the npm `alpha` dist-tag and as a GitHub pre-release. Its PR merges only after the reporter or another affected user confirms the alpha fixes it; then it ships at once as a stable patch. Comments say a problem is fixed only when a named test reproduces it and passes or a user confirmed it; otherwise "this should fix it, please try the alpha". No answer: one reminder after about 7 days, then the daily sweep lists it and `Chief of staff` escalates to the maintainer. Never merged on the assumption that it works. Beta (`X.Y.Z-beta.<n>`) is only for builds of `main` already known to work.

**Why:** issues had been answered as fixed and closed, and reporters came back saying the problem was still there. A fix verified only against our own fixture is a guess about the reporter's setup.

**How it is enforced:** `scripts/release-channel.ts` maps the tag to the npm dist-tag and the GitHub pre-release flag and fails on any version it does not recognise, so an alpha can never become npm `latest` or the GitHub "Latest" release (`test/unit/release-channel.test.ts`). The `npm` environment has no deployment branch policy, so tags on unmerged branches can publish. Mechanics live in `AGENTS.md` "Releases" and "GitHub communication", and the reporter flow in `.github/triage.md` "Building and shipping".

**Scope:** Dependabot updates, internal refactors and anything not tied to a user report keep the normal flow.
