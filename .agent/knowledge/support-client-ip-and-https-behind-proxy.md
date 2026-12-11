# Support: client IP and HTTPS scheme behind a proxy

- **`Astro.clientAddress` is the proxy's IP:** list the proxy's address in the adapter's `trustedProxies`. `X-Forwarded-For` is only honoured from those peers. For a proxy in Docker, the address is the proxy container's IP (`docker inspect <proxy-container>`).
- **`Astro.url` is `http:` behind a TLS-terminating proxy:** `X-Forwarded-Proto` is applied without a `trustedProxies` allowlist since 0.2.1, so the scheme should already be right; check that the proxy sets the header, and that the domain is in `security.allowedDomains` (see `support-astro-url-localhost.md`).
- **`X-Forwarded-Host` is always ignored** (0.2.0). The host comes only from `security.allowedDomains`.
- **TLS on the adapter itself** is not supported since 1.0.0: terminate TLS at the proxy (`decisions/2026-10-25-remove-native-tls.md`).
