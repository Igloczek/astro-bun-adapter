# The repository runs on the shared OSS autopilot playbook

**Decision:** made 2026-12-13 by the maintainer. How this repository is run (autonomy and the council, engineering, triage, reporter comms, releases, closing, security, dependencies, memory, `Chief of staff`) is the shared playbook from `Igloczek/oss-autopilot`, vendored byte for byte into `.agent/oss/` and never edited here. It wins over `AGENTS.md` on everything it covers. Project values live in `.agent/oss.json`; `docs/FAQ.md` is generated from the playbook and that config (`python3 .agent/oss/bin/oss_faq.py`), and `python3 .agent/oss/bin/oss_check.py --upstream` checks the copy, the config, the FAQ and the 6 KB cap on `AGENTS.md`.

**Why:** the same rules were copied into every one of the maintainer's projects and drifted. One versioned playbook changes once, upstream, and reaches every project the same way. Issue and pull request replies now come only from the playbook's issue workflow, through its gate and per-issue ledger, so "fixed", "live" and the final comment can't be posted before the ledger allows them.

**Where this project's own rules went:**

- Scope ("What matters", "What doesn't matter"), constraints, the public API list, build and test pointers, the README comparison-table rule and the never-publish-another-adapter's-vulnerability rule stay in `AGENTS.md`.
- Release steps, release-notes style and running against another Astro or Bun: `CONTRIBUTING.md` ("Releasing", "Testing against another Astro or Bun").
- Triage facts (docs, labels, what to ask for, how to reproduce): `.github/triage.md`. Its comment templates and the star, closing and release procedure are the playbook's.
- The repro-first, stable-only, close-on-confirmation, release-on-merge and star rules (the other 2026-12-13 decisions) are the playbook's standing rules and `npm` channel; those notes keep the reasons.
- The pre-release regression guard is `scripts/guard` (`knowledge/regression-guard.md`).

**How to change a rule:** a rule for every project goes upstream as a pull request to `Igloczek/oss-autopilot`; only what is specific to this project goes into `AGENTS.md`, `.agent/oss.json` or the docs.
