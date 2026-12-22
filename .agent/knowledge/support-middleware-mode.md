# Support: middleware mode pitfalls

Middleware mode exports `handler` and `options` from `dist/server/entry.mjs` for the app's own `Bun.serve()`. Recurring problems:

- **Astro Image can't load local images:** pass the listening port, `handler(request, { clientAddress, serverPort: server.port })`. Without it the handler falls back to `PORT` or Astro's `server.port`, and the image self-fetch misses if the server listens elsewhere (CHANGELOG 1.0.0 step 4, #36).
- **Requests are cut on deploy / `docker stop`:** a custom server owns its shutdown. It needs `SIGTERM` and `SIGINT` handlers that `await server.stop()`; `shutdownTimeout` only applies to the standalone server (1.2.0 "Clarified", #53).
- **Static files 404:** the app's server serves `dist/client`, including the `/_astro/` images, itself.
- **No CSP on prerendered pages with `staticHeaders: true`:** only the standalone server sends those headers, as in `@astrojs/node`. The custom server reads `dist/_headers.json` itself (see `astro-7-5-upstream-notes.md`), or the app leaves `staticHeaders` off so the CSP stays in the HTML as a `<meta>` tag.
- **Several processes:** use `supervise()` and pass `reusePort: options.reusePort`, which is `true` in every process `supervise()` starts.
- **Typing:** the build writes `entry.d.mts` next to the entry, so imports of `./dist/server/entry.mjs` are typed (1.1.0).
