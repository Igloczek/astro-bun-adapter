# A security floor raise is the agents' call

**Decision:** made 2026-12-12. Raising the supported Astro or Bun floor to drop releases with a published advisory is decided and shipped by agents, without asking the maintainer. It still goes through the council (now `.agent/oss/topics/autonomy.md`) for the exact new floor, needs a red-first test that exercises the advisory where the adapter could be exposed (as #80 did for Astro 7.4.14), and ships as a minor release. `Chief of staff` then tells the maintainer in one line; it is neither escalated nor recorded as a pending decision.

**Why:** the floor rule (`2026-10-25-raise-floors-for-vulnerabilities.md`) already says nobody should run a vulnerable release, so the outcome is never in doubt and waiting on the maintainer only delays the fix. The same rule applies in the sister project `Igloczek/astro-electron`.

**Still the maintainer's:** narrowing a supported range for any other reason, breaking API or UX changes, and quality risks (bucket 3 in `.agent/oss/topics/autonomy.md`).

**Release level:** any floor raise, security or otherwise, is at least a minor version (1.3.0 and 1.4.0 both were).
