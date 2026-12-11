# engines.bun says 1.4.5, everything else says 1.4.4

As of `main` after 1.4.0, the Bun floor is stated inconsistently:

- `package.json` `engines.bun` is `>=1.4.5`, and CI's "oldest supported" integration job and the quality job run Bun 1.4.5. Both changed in "chore: bump Bun to 1.4.5" (#64, c3bce2b), which bumped the toolchain pin (`packageManager`, CI, `publish.yml`) and `engines` together.
- README (badge, Requirements, comparison table "Minimum Bun"), `AGENTS.md`, `CONTRIBUTING.md`, the Dependabot comment and `@types/bun` (1.4.4) still say 1.4.4.

No advisory or changelog entry explains a 1.4.5 floor; the supported-version policy only raises floors for known vulnerabilities (`supported-version-floors.md`). CI therefore no longer tests the documented oldest Bun. Treat 1.4.4 as the intended floor until a change reconciles the two, and when bumping the toolchain Bun, change `packageManager` and CI's newest jobs, not `engines.bun` or the oldest job.
