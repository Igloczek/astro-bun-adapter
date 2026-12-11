# The Host header never sets the origin unless security.allowedDomains allows it

**Decision:** shipped in 1.0.0 as a breaking change (#38, #40). A `Host` not listed in `security.allowedDomains` is replaced, so `Astro.url` reports `localhost:<port>`; with no list configured, `Host` is always replaced.

**Why:** a forged `Host` flowed into `Astro.url`, redirects and Astro's origin check, and, through `/_image`'s self-fetch, into server-side requests to arbitrary hosts (#36). Upstream `@astrojs/node` 11.1.7 behaves the same way, and staying on its contract was preferred over keeping Host reflection as a default. The cost, every proxied deployment having to list its domain, is documented as the first upgrade step to 1.0.0 and is the most common support answer (`knowledge/support-astro-url-localhost.md`).
