# Built apps store default sessions relative to the working directory

**Decision:** 1.4.0 (#70, 2026-12-10) stores default filesystem sessions at a path relative to the project root that resolves against the working directory at runtime (`node_modules/.astro/sessions`), as `@astrojs/node` 11.2.0 does.

**Why:** the previous absolute build-machine path broke portable build output with Astro 7.5 (#69). Following upstream was preferred over inventing an adapter-specific location. Accepted cost: a server started from another directory starts with fresh sessions once; `session.driver` pins a location. Exceptions kept absolute: the dev server, and a `cacheDir` outside the project, where upstream's relative path would depend on the working directory.
