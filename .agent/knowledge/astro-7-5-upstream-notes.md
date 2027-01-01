# Astro 7.5: what matters for this adapter

Reviewed 2026-12-12 when the floor went to 7.4.14 (#80), and again for every feature in the Astro 7.5 blog post. Nothing in 7.5.0 or 7.5.1 breaks the adapter; the packed fixture passes on 7.5.1.

- `serverIslands.routePrefix` (7.5.0) moves server island requests off `/_server-islands/` (it must start and end with `/`). The adapter has no special case for that path (everything not a static file goes to Astro) and needs no changes. The packed fixture covers it: `/island` renders a `server:defer` component, and `scripts/integration.ts` checks the fallback, the island GET and POST requests with encrypted props, tampered props being refused, and a custom `routePrefix` with the default prefix answering 404 (#81).
- Portable build output (7.5.0) is covered by `astro-7-5-portable-output.md`.
- `@astrojs/image-napi` (`image: { service: napiImageService() }`, a native `@napi-rs/image` addon) works on Bun with no adapter changes: the adapter only declares `sharpImageService` support and never references Sharp otherwise, and Astro leaves `@napi-rs/image` external, so it loads from `node_modules` at runtime. Checked on Bun 1.4.5 with the standalone server, the Fetch handler, a moved `dist/` and `bunx --bun astro preview` (PNG, WebP, AVIF, JPEG). Astro still installs Sharp as its own dependency either way.
- `experimental.collectionStorageDrivers` with `sqlite({ url })` from `@astrojs/collection-storage-sqlite` (`@libsql/client`) works on Bun, although Astro's docs say the SQLite driver "only runs in Node.js". `content: false` on `getCollection`/`getEntry` returns entries without `body` and `rendered`. A relative `file:` URL is embedded verbatim and opened from the **working directory** at runtime, not from `dist/`; started from another directory, libSQL creates an empty database there and every read fails with `could not find the snapshot`. `@astrojs/node` on Node behaves the same, and Astro's docs say relative paths start from the folder where you run Astro, so this is upstream behaviour, documented in the README next to portable output.
- The packed fixture covers both: `testImageNapiAndCollectionStorage` in `scripts/integration.ts` adds the two packages with `bun add` (not `package.json`, so every other build runs without these optional packages), builds once, and checks a napi `/_image` request, an entry read from the database and `content: false`, with the server started from another directory in standalone and Fetch handler mode. The fixture's `src/content.config.ts` uses the bundled data store when `FIXTURE_COLLECTION_DB` is unset.
- `experimental.collectionMetadata` (`getCollectionsMetadata()`, `astro:collections:resolved`) is build-time metadata served from the bundle; `getCollectionsMetadata()` works in on-demand routes with no adapter involvement.
- `@astrojs/node` 11.2.0 declares `astro: ^7.5.0`. This adapter's floor is the oldest release without a published advisory (`decisions/2026-10-25-raise-floors-for-vulnerabilities.md`), 7.5.7 since 2027-01-01.
- 7.5.0 also fixes `security.allowedDomains` entries with a `port` rejecting requests whose `X-Forwarded-Proto` differs, and custom `500.astro` pages being streamed for thrown errors; both are upstream-only.
- 7.5.1 has only CLI (`--background --root`) and `astro add` fixes.

## Astro 7.5.3 and `@astrojs/node` 11.2.2

Reviewed 2026-12-22. The packed fixture passes on Astro 7.5.3 with no adapter change needed for Astro itself. Two `@astrojs/node` 11.2.2 fixes pointed at bugs here too, both reproduced before the fix:

- withastro/astro#18944: with `staticHeaders`, a prerendered 404 or 500 page served as the error response for another path had no CSP at all, because the build moves it from the HTML to `_headers.json` and the error-page reader never got that map. Astro strips it on 7.4.14 as well, so this is not specific to 7.5. The standalone server now passes the map to the app handler, as upstream does.
- withastro/astro#18962: upstream lost `immutable` on `HEAD` and `304`; this adapter kept it (now tested). The reverse half applied here: a `416` for a file under `_astro/` carried `immutable`, and no longer does.
- **Middleware mode** gets no static headers, also as upstream: `createMiddleware` does not pass the map. Checked on a real build: the handler serves the prerendered error page there without its CSP. Passing it would diverge from `@astrojs/node`, which is the maintainer's call, so the README says the option is for the standalone server.
- Fixture facts: only `build.format: "preserve"` with `src/pages/404/index.astro` writes `404/index.html`; `directory` and `file` always write `404.html`. Astro replaces an empty 404 from a page with the error page, but not one from an API endpoint.

## Astro 7.5.4, 7.5.5 and `@astrojs/node` 11.2.3

Reviewed 2026-12-31. The packed fixture passes on both. 7.5.4 (withastro/astro#19192) changed how `HEAD` runs a `GET` endpoint, which needed an adapter change: `head-requests-abort-signal.md`. Two advisories for `@astrojs/node` up to 11.2.2 don't apply here, checked on Bun 1.4.5 and 1.5.0, and the fixture guards both:

- GHSA-4rw4-h27f-gc2w (a request target that is not a path changes the host of `Astro.url`): Bun answers `400` to targets such as `munity:///reset`, `.evil.com/x` and `@evil.com/x`, and for `http://evil.com/x` keeps the host of the `Host` header. `assertRequestTargetKeepsHost`.
- GHSA-q4cm-4mx5-px2g (a method the Fetch API refuses, such as `TRACE`, crashes the server with `staticHeaders`): Bun builds the `Request` itself, and the server stays up. `assertSurvivesForbiddenMethods`.

## Astro 7.5.6, 7.5.7 and 7.5.8

Reviewed 2027-01-01; no adapter change needed.

- 7.5.6 (withastro/astro#19200) gives a `HEAD` request without the abort hook a signal Astro can abort. With the hook, as here, nothing changes: `head-requests-abort-signal.md`.
- 7.5.7 rebuilds the context after a `next()` rewrite, so actions and endpoints get the `url`, `request`, `routePattern` and `params` of the target route. The adapter passes `routeData` of the original request to `app.render()`, and Astro replaces it on a rewrite. An app that rewrites for another reason, such as a locale, must keep `?_action=` in the new URL (`next("/route" + context.url.search)`): checked on 7.5.6 and 7.5.7, without it the page answers `200` and the form's action no longer runs. A rewrite that turns a request away must not keep it, or the action runs again. In standalone and middleware mode, `assertRewrittenEndpoint` checks what a `GET` endpoint gets after a rewrite, and `assertRewriteStopsAction` that an action its request was turned away from doesn't run. No fixture check covers a rewrite that keeps `?_action=`.
- 7.5.8 only fixes the removal of slot wrappers around framework component content.
