# Portable build output needs Astro 7.5

Since 1.4.0 (#70, from #69) `dist/` can be built in one place and run from another directory or machine, with runtime dependencies in a `node_modules/` next to it, started as `bun ./dist/server/entry.mjs` from the directory that holds both.

Facts worth knowing:

- It only works with Astro 7.5 or newer. Astro 7.4 still locates its own output by absolute path, so the fixture's `testPortableOutput` (`scripts/integration.ts`) skips on Astro < 7.5.0. The CI "oldest supported" job (the Astro floor, 7.4.x) therefore never exercises it; the "latest" jobs do.
- The bundle stores the client directory as `../client` relative to the server output, and only the server directory's name; runtime resolution walks up from the entry.
- Default filesystem sessions use a path relative to the **working directory** (`node_modules/.astro/sessions`), matching `@astrojs/node` 11.2.0. The dev server, and a `cacheDir` outside the project, keep absolute paths, because upstream's relative form would depend on the working directory there.
- The same PR fixed two bugs found along the way: prerendered files requested by file name (`/docs/index.html`) missed their CSP headers (upstream withastro/astro#18942), and `trailingSlash: "never"` could redirect `//dir/` to scheme-relative `//dir`.
