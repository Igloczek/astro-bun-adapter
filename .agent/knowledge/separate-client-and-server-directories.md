# Why client and server directories must be separate

Since 1.7.0 (#129), a build stops when one of its server files would end up inside the client directory. The public advisory [GHSA-x32x-qhr2-29j7](https://github.com/Igloczek/astro-bun-adapter/security/advisories/GHSA-x32x-qhr2-29j7) has the affected layouts and versions.

- **Why the build refuses instead of only hiding the files:** everything in the client directory counts as public. The standalone server serves it, a middleware app's own server may too, and the adapter can't control the latter. The check applies to both modes and ignores letter case, because the output can be copied to a case-insensitive disk. A few safe setups are refused as well.
- **Why it checks twice:** the configured directories are compared first. The files the server build wrote are checked at the end, because settings such as `chunkFileNames` or `build.serverEntry` can put them elsewhere. Files that other tools write are not checked.
- **Why the runtime excludes the server directory as well:** the build can't see directories that are moved together after it. The static file handler also refuses the generated `_headers.json`, but only with `staticHeaders` and CSP both on. Otherwise a file of that name belongs to the app.
- **Why the server uses the final config:** integrations can change `build.client` and `build.server` after the adapter's setup hook. The adapter reads them again in `astro:config:done`; with the earlier values, the server would look for its files in the wrong directories.
