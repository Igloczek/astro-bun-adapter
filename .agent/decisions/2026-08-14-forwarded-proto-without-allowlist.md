# X-Forwarded-Proto is applied without a trustedProxies allowlist

**Decision:** 0.2.1 (2026-08-14) applies `X-Forwarded-Proto` from any peer. `X-Forwarded-For` stays gated by `trustedProxies`, and `X-Forwarded-Host` is ignored.

**Why:** Coolify and other TLS-terminating proxies should not need their Docker IP listed just for `Astro.url` to be `https:` and Astro's origin check to pass. 0.2.0 had applied the scheme only from trusted peers, which required exactly that.
