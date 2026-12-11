# Support: Astro.url shows localhost, or form/Action posts return 403

Cause: since 1.0.0 the adapter ignores the `Host` header unless `security.allowedDomains` lists it, matching `@astrojs/node` 11.1.7 (#38, #40). Without the list, every request's origin is `localhost:<port>`, so `Astro.url`, absolute redirects and Astro's origin check (`security.checkOrigin`) see `localhost`.

Answer: add the public domain(s) to Astro's config:

```ts
security: {
  allowedDomains: [{ hostname: "example.com", protocol: "https" }];
}
```

This is the most likely question from anyone behind Coolify, Caddy, Traefik, nginx or a load balancer, and from anyone upgrading from 0.2.x (CHANGELOG 1.0.0, "Before you upgrade" step 2).
