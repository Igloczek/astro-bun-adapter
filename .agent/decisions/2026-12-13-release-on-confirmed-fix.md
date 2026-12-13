# Release right after a confirmed change merges; no weekly release

**Decision:** there is no release cadence and no scheduled release. A stable `X.Y.Z` release is cut right after a user-facing change merges to `main`: a reported fix once its red-first test reproduces the failure and passes with the fix (we publish no alphas, so that test is the confirmation), an unreported bug fix, a feature, a raised Astro or Bun floor, or a dependency change users get. Dev-only changes (internal tooling, tests, docs, dev-dependency and GitHub Actions bumps) need no release of their own and go out with the next user-facing one.

The one exception: if work on another issue has already started and can ship in the same release, the merged change waits and both ship together. It never waits for work that hasn't started. The daily sweep lists user-facing changes on `main` that are still unreleased.

The weekly "maintenance + release" scheduled task was deleted, not kept as a fallback. Its maintenance (refactor round, stale memory notes, dependency bumps, security audit, upstream Astro/Bun review) runs in the daily sweep, with no release step.

When the release with a reporter's fix is out, the issue gets one final marked "release is live" comment: the GitHub release link for that exact version, `bun add` and `npm i` commands for it, its npm page, the reproducing test, a request to confirm, and the one-time star ask if it applies (`2026-12-11-star-request-after-confirmed-fix.md`). When the reporter confirms, the issue closes as `completed` with no further comment.

**Why:** the maintainer decided it on 2026-12-13. A fix that is proven by a reproducing test helps nobody while it waits for a weekday, and holding releases only made reporters wait. This replaces the Wednesday weekly release from `AGENTS.md` "Releases". Release mechanics, stable-only versions (`2026-12-13-no-alpha-builds-repro-first.md`) and release-notes style (`2026-12-11-release-notes-style.md`) are unchanged.

**How to apply:** `AGENTS.md` "Releases" ("When a release ships") and "GitHub communication"; the reporter flow and the comment template in `.github/triage.md` "Building and shipping".
