# Why the adapter exists and who runs it

`@igloczek/astro-bun-adapter` runs Astro 7 server apps on Bun's native `Bun.serve()`, with no Node HTTP compatibility bridge. It is derived from `@astrojs/node` and keeps its integration contract close to upstream, so Astro fixes carry over (README, "Tested on every change").

Who uses it, as far as the public record shows:

- The maintainer's own apps. When 1.2.0 was designed, all five apps migrated to 1.x ran in **middleware mode** with their own `server.ts`, not standalone (#53). Middleware mode is therefore a first-class path, not an edge case.
- Self-hosters behind a TLS-terminating proxy such as Coolify (the reason for 0.2.0/0.2.1's `X-Forwarded-Proto` handling).
- Platform deployments such as Railway in standalone mode (#69).

The package is listed in the Astro integrations library under Adapters since 1.2.1, which is how new users find it (#56).
