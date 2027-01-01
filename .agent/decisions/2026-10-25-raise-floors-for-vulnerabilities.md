# Supported floors follow security advisories

**Decision:** made in #37 (2026-10-25) when Astro went to `^7.2.8` and Bun to 1.4.4: the adapter does not claim compatibility with Astro or Bun releases that have published advisories, and raises the floor when one appears. Applied again for Astro 7.3.3 (#49), 7.4.7 (#62), 7.4.14 (#80), 7.5.4 (`2026-12-31-astro-floor-7-5-4.md`) and 7.5.7 (`2027-01-01-astro-floor-7-5-7.md`).

**Why:** nobody should run a vulnerable release, and the adapter enables features (`/_image`, outbound `fetch`) that put several of those advisories in reach. Keeping a vulnerable release in range would imply it is fine to use.

**How it ships:** a floor raise is listed as breaking in the CHANGELOG but released as a minor version (1.3.0 for 7.4.7), the CI "oldest supported" job moves to the new floor, and a regression test exercises the advisory where the adapter could be exposed (#62's case-variant image test). Agents decide and ship it without the maintainer (`2026-12-12-security-floor-raise-is-agents-call.md`). History of each raise: `knowledge/supported-version-floors.md`.
