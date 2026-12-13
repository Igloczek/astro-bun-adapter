# GitHub release notes are hand-written in the style of earlier releases

**Decision:** every GitHub release gets hand-written, user-language notes that match the earlier hand-written releases (v1.1.0, v1.2.0): an optional one-paragraph lead, then `### Breaking` / `### New` / `### Changed` / `### Fixes` / `### Clarified` (only those that apply), bullets that open with a bold user-facing sentence, and a closing `**Full changelog:** https://github.com/Igloczek/astro-bun-adapter/compare/vA...vB` line. The PR list that `publish.yml` generates is always replaced with `gh release edit --notes-file`. Read the last few releases with `gh release view` before writing new ones.

**Why:** the maintainer asked for it on 2026-12-11 after v1.2.1, v1.3.0 and v1.4.0 shipped with GitHub's generated notes (`chore:` PR titles, "Other changes", Dependabot bumps), which tell users nothing. Those three were rewritten from their CHANGELOG sections the same day; no tags moved.

**How to apply:** write the notes from the version's `CHANGELOG.md` section. The CHANGELOG uses `Added` / `Fixed` where the release notes use `New` / `Fixes`; `Breaking` and `Changed` keep their names. Leave out internal tooling and dependency bumps users don't feel. The steps live in `CONTRIBUTING.md` "Releasing".
