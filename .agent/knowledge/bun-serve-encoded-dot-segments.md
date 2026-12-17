# How Bun.serve hands encoded paths to the adapter

Checked on Bun 1.4.5 while fixing static files with percent-encoded names (December 2026):

- `request.url` from `Bun.serve()` already has dot segments resolved, including the encoded forms the WHATWG URL spec treats as dots: `/%2e%2e/a`, `/.%2e/a` and `/a/%2E%2e/b` arrive as `/a`, `/a` and `/b`. A raw request line cannot smuggle `..` past `new URL(request.url)`.
- Everything else stays encoded: `%2f`, `%5c`, `%00` and `..%2f` keep their escapes (`/a/..%2fb` stays as is), a space arrives as `%20`, and raw non-ASCII bytes in the request line arrive UTF-8 percent-encoded (`/zdjęcie.jpg` becomes `/zdj%C4%99cie.jpg`).
- So `src/serve-static.ts` must decode before touching the file system, and it decodes per segment with `decodeURIComponent` (not `decodeURI`, which keeps `%2B`, `%2F` and other reserved escapes) and refuses a segment that decodes to `/`, `\` or NUL. The dotfile check, the `_astro/` immutable header and the lookup all use that one decoded, normalized path, as `@astrojs/node` 11.2.1 does (withastro/astro#19080). `safePath` still contains the result.
- Astro writes `_headers.json` keys decoded (a page at `src/pages/zdjęcie.astro` is `/zdjęcie`), and `app.match()` decodes the request path with `decodeURI` before matching. So the static-headers lookup compares that same decoded path too: comparing the encoded path dropped the CSP of every prerendered page requested by an encoded spelling (#103).
