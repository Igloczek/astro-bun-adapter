# What /_image does with local images

Since 1.6.0, builds default to the adapter's own image endpoint (`src/image-endpoint.ts`, exported as `./image-endpoint.js`). It reads local images from `dist/client` under the same path rules as the static file handler and never requests the site itself. The reason is in `decisions/2026-12-22-own-image-endpoint.md`.

- An image that a route renders on demand is not a file, so it gets a `404`. To optimize one, use its absolute URL and allow its path in `image.remotePatterns`, with a narrow `pathname`. `astro dev` still accepts it as a local image.
- An `image.endpoint.entrypoint` set by the app or another integration is kept. Such an endpoint may request local images from the site, so only for it the adapter resolves the endpoint's route (`astro:routes:resolved`) and prepares its requests:
  - a `Host` not in `security.allowedDomains` is replaced with the server's own protocol, address and port, and `X-Forwarded-Host/-Proto/-Port` are dropped (#36, 1.0.0);
  - `X-Forwarded-For` carries the client address the adapter resolved;
  - the image route itself, and a local URL that the app redirects to another site, are refused as sources.
- The build warns when the entrypoint is `astro/assets/endpoint/generic`, whoever set it.
