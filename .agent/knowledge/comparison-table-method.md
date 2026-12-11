# How the README comparison table was built

The table (#35, 2026-10-25) compares this adapter with `@nauverse/astro-bun`, `@wyattjoh/astro-bun-adapter`, `@scale.digital/astro-bun`, `@nurodev/astro-bun` and `@hedystia/astro-bun`. Each adapter's latest npm release was installed, built and run in a minimal Astro 7.4.2 project on Bun 1.4.4 with SSR, prerendered, image and API routes; cells come from those runs and the shipped code.

Findings at the time:

- `@nauverse`, `@wyattjoh` and `@scale.digital` ran on Astro 7.4.2, though `@wyattjoh` and `@scale.digital` declared Astro 6 peer ranges.
- `@nurodev` and `@hedystia` built on Astro 7 but failed to start, because Astro 7 removed `getAdapterLogger`.

WebSockets were dropped from the table along with the scope (fb285ec). When a row is re-checked, re-run the adapters the same way rather than reading peer ranges or READMEs.
