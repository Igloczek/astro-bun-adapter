# Astro 7.5.0 and 7.5.1: what matters for this adapter

Reviewed 2026-12-12 when the floor went to 7.4.14 (#80). Nothing in 7.5.0 or 7.5.1 breaks the adapter; the packed fixture passes on 7.5.1.

- `serverIslands.routePrefix` (7.5.0) moves server island requests off `/_server-islands/` (it must start and end with `/`). The adapter has no special case for that path (everything not a static file goes to Astro) and needs no changes. The packed fixture covers it: `/island` renders a `server:defer` component, and `scripts/integration.ts` checks the fallback, the island GET and POST requests with encrypted props, tampered props being refused, and, on Astro 7.5 or newer, a custom `routePrefix` with the default prefix answering 404 (PR adding the server island fixture).
- Portable build output (7.5.0) is covered by `astro-7-5-portable-output.md`.
- `@astrojs/node` 11.2.0 declares `astro: ^7.5.0`. This adapter keeps its own floor at the oldest release without a published advisory (`decisions/2026-10-25-raise-floors-for-vulnerabilities.md`) and gates 7.5-only behaviour in the fixture instead of raising the floor.
- 7.5.0 also fixes `security.allowedDomains` entries with a `port` rejecting requests whose `X-Forwarded-Proto` differs, and custom `500.astro` pages being streamed for thrown errors; both are upstream-only.
- 7.5.1 has only CLI (`--background --root`) and `astro add` fixes.
