# Why /_image requests get their Host rewritten

Astro's production image endpoint (`astro/assets/endpoint/generic`) loads local sources by fetching them from `request.url`'s origin and forwards the incoming headers. Bun builds that origin from the client's `Host`, so before #36 a forged `Host` made the server request any host, cookies included (SSRF).

The fix (#36, shipped in 1.0.0) keeps the generic endpoint, so images produced by on-demand routes can still be optimised, and only changes the origin:

- On image endpoint requests whose `Host` is not in `security.allowedDomains`, the origin becomes the server's own listening protocol, address and port, and `X-Forwarded-Host/-Proto/-Port` are dropped so Astro cannot re-apply them.
- The endpoint route is taken from Astro's resolved routes (`astro:routes:resolved`), not the configured string, so a custom `image.endpoint.route` is covered too.
- In middleware mode the handler needs the listening port: pass `serverPort: server.port` (falls back to Astro's `server.port`, or `PORT`).

A custom disk loader was tried first and dropped: it broke on-demand image sources and needed its own containment logic.
