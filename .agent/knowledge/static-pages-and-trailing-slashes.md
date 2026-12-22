# How the static handler finds a prerendered page

Fixed 2026-12-22, for 1.5.2. Until then `src/serve-static.ts` looked for `index.html` only when a directory was requested without a trailing slash, so `/` in every `trailingSlash` mode, and `/about/` in `ignore` and `always`, fell through to the app, which answers 404 for a prerendered route.

- `@astrojs/node` has no code of its own for this: its `send` dependency serves `index.html` for any path that ends in `/`. Porting its handler without `send` lost that, and nothing in the source shows it.
- With `build.format` `file` or `preserve`, `/about` is `about.html`, and an `about/` directory next to it only holds child pages. The handler tries `about/index.html`, then `about.html`. By reading its source, `@astrojs/node` 11.2.2 does not find `about.html` for `/about/`, or for `/about` next to such a directory; this adapter does on purpose.
- A slash path with repeated slashes (`//`, `/about//`) is still left to the app, and a directory with no page file (`index.html`, or `about.html` next to it) still reaches an on-demand route.
- Middleware mode: the handler answers 404 for every prerendered page, with or without a slash (checked on a real build). Serving `dist/client`, directory indexes included, is the custom server's job.
- The suite missed it because the fixture's home page is on-demand and no test requested a slash path that should answer 200. `test/fixture-pages/` is now built for every `trailingSlash` and `build.format`, and with a `base`.
- The dotfile check and the immutable `Cache-Control` look at the file being served, not at the requested path: `/_astro/` can resolve to `_astro.html`, and `/.well-known/` must not resolve to `.well-known.html` (#119).
- A file in `dist/client` wins over an on-demand route of the same name, as in `@astrojs/node`. That covers `index.html` and `about.html` too.
- Static headers follow the file being served too: every path that reaches a page's output file (`/about/index.html/`, `//about`) sends all headers `_headers.json` has for that page. Before 1.5.2 they followed the route the request matched, so such paths answered 200 without them.
- A route can itself end in `.html` (`src/pages/old.html.astro`, common for URLs kept after a migration). Its key in `_headers.json` is `/old.html`, and its file is `old.html/index.html`, or `old.html.html` in the `file` and `preserve` formats. So keys are matched as written, and the file name is turned back into a route by `build.format`; stripping `.html` from both sides mixes up `/old` and `/old.html`.
