# Why the Astro, Bun and Node floors are where they are

Every floor raise so far was caused by a published security advisory, not by a feature need. Since 2026-12-11 an advisory raises the floor even when only opt-in settings or app code reach it (`decisions/2026-12-11-bun-floor-1-4-5.md`).

Astro (`peerDependencies.astro`):

- `^7.0.0` at 0.1.0.
- `^7.2.8` (#37, 2026-10-25): RCE through AVIF image optimisation (fixed in 7.2.8) and a `base`-stripping authorization bypass (fixed in 7.2.4). `/_image` is on by default, so the image advisory applied directly.
- `^7.3.3` (#49, 2026-10-25): GHSA-98hj-9722-w3j8 (XSS in JSX/MDX script/style content, fixed in 7.3.2) and GHSA-mpr7-6m5w-76rw (View Transitions CSS injection, fixed in 7.3.3).
- `^7.4.7` (#62, released in 1.3.0 on 2026-11-13): GHSA-r3h5-4585-7x3w, a case-variant sibling directory (`DIST/client` next to `dist/client`) served through Astro's `node` image endpoint on case-sensitive filesystems. This adapter's default endpoint (`astro/assets/endpoint/generic`) was not exposed; apps that opt into `astro/assets/endpoint/node` were. The fixture's `assertImageCaseVariantContained` covers both endpoints.

Bun:

- `>=1.3.14` at 0.1.0.
- 1.4.4 (#37): GHSA-663w-cv8g-jj2p (brotli decoder out-of-bounds write) and GHSA-26q8-h657-pf84 (bundled root certificates trusting compromised intermediates). Both are reachable through outbound `fetch`, e.g. remote images loaded by `/_image`. The HTTP/3 QPACK advisory (GHSA-cf8x-9m69-3gg3, also fixed in 1.4.4) was then set aside because the adapter never enables HTTP/3; that reasoning no longer holds.
- `>=1.4.5` (#64, released in 1.4.0; docs and `@types/bun` aligned afterwards): GHSA-p268-p2w7-qr8x, an LSQUIC use-after-free in HTTP/3 header decoding. The adapter's standalone server never sets `http3` and `/_image` uses plain `fetch`, but middleware-mode apps that set `http3: true`, and apps using `node:quic` or HTTP/3 `fetch`, are exposed.

Node.js is only needed for Astro's build tooling. `engines.node` is `>=22.23.4` because Astro 7.4.2+ requires it (#32, #62).

A toolchain bump (`packageManager`, the newest CI jobs, `publish.yml`) never moves a floor; `test/unit/supported-versions.test.ts` checks it.
