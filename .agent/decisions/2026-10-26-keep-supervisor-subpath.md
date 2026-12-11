# supervise() stays on the ./supervisor subpath

**Decision:** a proposed 1.3.0 that moved `supervise()` to the package root and removed `./supervisor` (#54) was closed on 2026-10-26 with "Keeping the /supervisor subpath."

**Context:** the closing comment gives no further reason. The PR would have removed, without deprecation, an export released the same day in 1.2.0. Its other parts (the main entry loading `astro/config` lazily, `package-check` walking `dist/index.js` imports) did not ship either; the published `supervisor.js` graph is what `package-check` keeps free of Astro.
