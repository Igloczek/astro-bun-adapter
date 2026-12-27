<h1 align="center">@igloczek/astro-bun-adapter</h1>

<p align="center">
  <strong>Astro 7 on Bun's native HTTP server.</strong>
  <br>
  Standalone or as middleware, with no Node HTTP compatibility bridge.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@igloczek/astro-bun-adapter"><img src="https://img.shields.io/npm/v/@igloczek/astro-bun-adapter?color=cb3837&logo=npm" alt="npm version"></a>
  <a href="https://astro.build"><img src="https://img.shields.io/badge/Astro-7.4.14%2B-BC52EE?logo=astro&logoColor=white" alt="Astro 7.4.14 or newer"></a>
  <a href="https://bun.sh"><img src="https://img.shields.io/badge/Bun-1.4.5%2B-14151A?logo=bun&logoColor=white" alt="Bun 1.4.5 or newer"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#standalone-server">Standalone</a> ·
  <a href="#middleware">Middleware</a> ·
  <a href="#multiple-processes">Multiple processes</a> ·
  <a href="#options">Options</a> ·
  <a href="#comparison-with-other-bun-adapters">Compare adapters</a>
</p>

---

- **Native Bun, end to end.** Requests go straight from `Bun.serve()` to Astro as web-standard `Request`/`Response` objects.
- **Standalone or embedded.** Run the generated server, or mount Astro's Fetch handler inside your own `Bun.serve()`.
- **The full Astro server feature set.** Astro Image (Sharp or `@astrojs/image-napi`), sessions (filesystem storage by default), actions, server islands, `astro:env` secrets, route caching, CSP, custom error pages and collection storage drivers.
- **Hardened asset serving.** Traversal and symlink containment, dotfile denial, ETags, byte ranges and immutable asset caching.
- **Proxy-aware.** Trusted `X-Forwarded-For` handling for real client IPs, and HTTPS restored behind TLS-terminating proxies.
- **Tested on every change.** CI covers the oldest supported and newest Astro 7 releases, and releases are published with npm provenance.

## Requirements

- Astro 7.4.14 or newer
- Bun 1.4.5 or newer
- Node.js for Astro's build tooling, at the version your Astro release requires

Older Astro and Bun releases have known security vulnerabilities.

## Install

```sh
bun add @igloczek/astro-bun-adapter
```

## Standalone server

```ts
// astro.config.ts
import { defineConfig } from "astro/config";
import bun from "@igloczek/astro-bun-adapter";

export default defineConfig({
  output: "server",
  adapter: bun({ mode: "standalone" }),
});
```

Build and run:

```sh
bunx astro build
bun ./dist/server/entry.mjs
```

`HOST` and `PORT` override the configured host and port. Preview with `bunx --bun astro preview`.

With Astro 7.5 or newer, the build output is portable: build in CI, then copy `dist/` with your runtime dependencies in a `node_modules/` next to it to another directory or machine, and start `bun ./dist/server/entry.mjs` from the directory that holds both. Default filesystem sessions are stored in that `node_modules/.astro/sessions`.

A collection storage database with a relative `file:` URL, such as `sqlite({ url: "file:collections.db" })`, is opened from the working directory, as with `@astrojs/node`: deploy it next to `dist/` too, or give the driver an absolute or remote URL.

### Single executable

With Bun 1.5 or newer, [`bun compile`](https://bun.com/docs/compiler/libraries) (experimental) turns the build output into one executable that needs no `node_modules/`:

```sh
bun compile ./dist/server/entry.mjs --asset dist/client --outfile server
```

In middleware mode, compile your own server file the same way. `--asset dist/client` holds the public files, prerendered pages and image sources, and the server doesn't start without ahead-of-time compilation: don't use `--no-aot`, or `bun build --compile` without `--aot`. With `staticHeaders` and CSP, also add `--asset dist/_headers.json`. Sharp needs a writable temporary directory (`TMPDIR`), because Bun unpacks its native library there. An executable built on a glibc system, such as Debian, needs a glibc runtime image: it doesn't start on Alpine. For several processes, see [below](#multiple-processes).

## Images

Astro Image reads local images from `dist/client`, in both modes, so deploy it next to `dist/server` even if a CDN serves those files. Treat every file there as public: the image endpoint can return any image in it.

An image that a route renders on demand is not a file. To optimize one, use its absolute URL and allow its path, which is then fetched without the visitor's request headers:

```ts
export default defineConfig({
  image: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "example.com",
        pathname: "/api/images/**",
      },
    ],
  },
});
```

Keep `pathname` as narrow as possible, and don't list your own site in `image.domains`, which allows every path. Otherwise, use a plain `<img>`.

By default, a local file over 10 MB is not loaded: `/_image` answers `413` for it, and the server log names the file and its size. This also covers files that are returned unchanged, such as SVGs. Make the file smaller, or raise the limit in bytes with `imageSourceSizeLimit`:

```ts
adapter: bun({ mode: "standalone", imageSourceSizeLimit: 25 * 1024 * 1024 });
```

`0` turns the limit off. The limit applies to images that are rendered on demand: on on-demand pages, in server islands (also on prerendered pages), and with `getImage()` in on-demand endpoints. Images rendered during the build are not limited, nor are remote images or `astro dev`.

An `image.endpoint.entrypoint` you set yourself is kept, and this limit doesn't apply to it. `astro/assets/endpoint/generic` requests local images from your own site with the visitor's request headers and marks the result as public, so remove that setting if your site has private pages.

## Middleware

Middleware mode exports a Fetch handler for your own `Bun.serve()`. Your server is responsible for the static files in `dist/client`.

```ts
// astro.config.ts
adapter: bun({ mode: "middleware" });
```

```ts
// server.ts
import { handler, options } from "./dist/server/entry.mjs";

const server = Bun.serve({
  port: 3000,
  reusePort: options.reusePort,
  fetch(request, server) {
    const clientAddress = server.requestIP(request)?.address;
    return handler(request, { clientAddress, serverPort: server.port });
  },
});

// Your server also owns shutdown: finish in-flight requests, then exit.
let stopping = false;
const shutdown = () => {
  if (stopping) return;
  stopping = true;
  void server.stop().then(() => process.exit(0));
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
```

## Multiple processes

Run several processes on one port from your own supervisor script. Put one-time setup, such as migrations, before `supervise()`: it runs once, and your app loads only in the workers.

```ts
// supervisor.ts
import { supervise } from "@igloczek/astro-bun-adapter/supervisor";

await supervise({
  command: [process.execPath, "./server.ts"], // or "./dist/server/entry.mjs"
  workers: 2,
});
```

Start it with `bun ./supervisor.ts`. Give `command` the server executable and its arguments directly: the supervisor signals its direct children, and workers monitor their parent. It starts `workers` copies of `command` (Linux only; one elsewhere), restarts any that exit, forwards `SIGTERM` and `SIGINT` to them, and kills those still running after `shutdownTimeout` seconds (default `60`). Each worker finishes its own requests: the standalone server does that itself, and a custom server needs `SIGTERM` and `SIGINT` handlers like those above. Workers share the port through `options.reusePort`, which is `true` in every process `supervise()` starts.

In a [single executable](#single-executable), `process.execPath` is the executable itself, so tell the worker from the supervisor with an argument:

```ts
// supervisor.ts
import { supervise } from "@igloczek/astro-bun-adapter/supervisor";

if (process.argv[2] === "worker") {
  await import("./dist/server/entry.mjs"); // or "./server.ts"
} else {
  // One-time setup goes here: code outside this branch runs in every worker.
  await supervise({ command: [process.execPath, "worker"], workers: 2 });
}
```

Compile it with `bun compile ./supervisor.ts --asset dist/client`. Keep the `await import()`: a static import would load the server in the supervisor too. If the server is an executable of its own, use `command: ["/path/to/server"]`.

## Unhandled promise rejections

When a route leaves a promise rejection unhandled, Bun's default is to exit, which drops every other request in flight. From the first request that the app handles, the adapter logs the error and keeps the server running instead, in both modes. Until then the process still exits, so a failed startup isn't hidden: in your own server, finish startup before you call `Bun.serve()`.

This covers the whole process, background jobs included, also if you start Bun with `--unhandled-rejections=throw`. If a standalone and a middleware build run in one process, the protection ends during shutdown once the standalone server has drained, even if your own server is still finishing requests. To decide yourself, add your own listener with `process.on`. The adapter then does nothing, and this one exits:

```ts
process.on("unhandledRejection", (reason) => {
  console.error(reason);
  process.exit(1);
});
```

Use `process.on`, not a one-shot listener: with `once` or `prependOnceListener`, the adapter may log the error as well.

If your app or server has its own shutdown handler, catch its errors and call `process.exit(1)`. Otherwise a cleanup that fails may only be logged, and the process may exit with code `0`, or not exit until it is killed or reaches `shutdownTimeout`. Uncaught exceptions, such as an error thrown in a timer, still end the process.

## Behind a reverse proxy

Add your public domain to Astro's [`security.allowedDomains`](https://docs.astro.build/en/reference/configuration-reference/#securityalloweddomains). Without it, `Astro.url` reports `localhost` and form posts fail Astro's origin check.

```ts
export default defineConfig({
  security: {
    allowedDomains: [{ hostname: "example.com", protocol: "https" }],
  },
});
```

To get the visitor's IP in `Astro.clientAddress` instead of the proxy's, list the proxy's IP in `trustedProxies`:

```ts
adapter: bun({ mode: "standalone", trustedProxies: ["10.0.1.5"] });
```

Use the address the proxy connects from. For a Docker proxy, find it with `docker inspect <proxy-container>`.

## Options

| Option                         | Default     | Purpose                                                  |
| ------------------------------ | ----------- | -------------------------------------------------------- |
| `mode`                         | required    | `standalone` or `middleware`                             |
| `shutdownTimeout`              | `60`        | Seconds the standalone server gets to finish on SIGTERM  |
| `reusePort`                    | `false`     | Allow multiple Bun processes on one port                 |
| `bodySizeLimit`                | Bun default | Maximum request body bytes                               |
| `imageSourceSizeLimit`         | 10 MB       | Maximum bytes of a local image file at runtime           |
| `idleTimeout`                  | `10`        | Seconds before an idle connection closes                 |
| `trustedProxies`               | `[]`        | Proxy IPs trusted for `X-Forwarded-For` client addresses |
| `staticHeaders`                | `false`     | Serve prerendered pages' CSP headers (standalone server) |
| `experimentalDisableStreaming` | `false`     | Disable Astro HTML streaming                             |

The `ASTRO_BUN_SHUTDOWN_TIMEOUT` environment variable overrides `shutdownTimeout` at runtime.

If you set `manualChunks` for the server build, leave this adapter's modules out of it. A chunk that holds the adapter can pull in Astro too, and Rolldown then initializes modules in the wrong order, so the server fails to start.

## Comparison with other Bun adapters

|                                     | **This**  | [Nauverse](https://github.com/TheNaubit/astro-bun) | [Wyatt](https://github.com/wyattjoh/astro-bun-adapter) | [Scaliir](https://github.com/ScaliirDigital/root/tree/main/packages/astro-bun) |
| ----------------------------------- | :-------: | :------------------------------------------------: | :----------------------------------------------------: | :----------------------------------------------------------------------------: |
| Best for                            | SSR apps  |                 Static + some SSR                  |                       SSR + ISR                        |                                 SSR + caching                                  |
| Declared Astro                      | `^7.4.14` |                       `^7.4`                       |                         `^6.3`                         |                                     `^6.3`                                     |
| Minimum Bun                         |   1.4.5   |                       1.4.3                        |                          1.0                           |                                      1.3                                       |
| **Astro features**                  |           |                                                    |                                                        |                                                                                |
| Astro Image (`/_image`)             |    ✅     |                         ✅                         |                           ✅                           |                                       ✅                                       |
| Sessions                            |    ✅     |                  ⚠️ needs driver                   |                           ✅                           |                                       ✅                                       |
| Actions                             |    ✅     |                         ✅                         |                           ✅                           |                                       ✅                                       |
| Server islands                      |    ✅     |                         ✅                         |                           ✅                           |                                       ✅                                       |
| `astro:env` runtime secrets         |    ✅     |                         ✅                         |                           ✅                           |                                       ✅                                       |
| Route caching (`Astro.cache`)       |    ✅     |                         ✅                         |                           ✅                           |                                       ✅                                       |
| Middleware                          |    ✅     |                         ✅                         |                           ✅                           |                                       ✅                                       |
| `Astro.clientAddress`               |    ✅     |                         ✅                         |                     ⚠️ not in ISR                      |                                       ✅                                       |
| CSP headers                         |    ✅     |                         ✅                         |                           ✅                           |                                       ✅                                       |
| Custom 404 page                     |    ✅     |                         ✅                         |                           ❌                           |                                       ❌                                       |
| Custom 500 page                     |    ✅     |                         ✅                         |                           ✅                           |                                       ✅                                       |
| `astro preview`                     |    ✅     |                         ✅                         |                           ❌                           |                                   ⚠️ config                                    |
| **Server**                          |           |                                                    |                                                        |                                                                                |
| Standalone server                   |    ✅     |                         ✅                         |                           ✅                           |                                       ✅                                       |
| Handler for own `Bun.serve()`       |    ✅     |                         ✅                         |                           ❌                           |                                       ❌                                       |
| Trusted proxies (client IP)         |    ✅     |                         ✅                         |                           ❌                           |                                       ❌                                       |
| Body limit / idle timeout           |    ✅     |                         ✅                         |                           ❌                           |                                       ❌                                       |
| `reusePort` (Linux)                 |    ✅     |                         ✅                         |                           ❌                           |                                       ❌                                       |
| Multi-process workers               |    ✅     |                         ✅                         |                           ❌                           |                                       ❌                                       |
| Workers with your own `Bun.serve()` |    ✅     |                         ❌                         |                           ❌                           |                                       ❌                                       |
| Setup before workers start          |    ✅     |                         ❌                         |                           ❌                           |                                       ❌                                       |
| Zero dependencies                   |    ✅     |                         ✅                         |                           ❌                           |                                       ✅                                       |
| License                             |    MIT    |                        MIT                         |                          MIT                           |                                     BSD-3                                      |

## Compatibility and releases

CI tests the oldest and newest supported Astro 7 releases. Releases are published with npm provenance. The adapter is derived from `@astrojs/node` and keeps its integration contract close to upstream.

See [CHANGELOG.md](./CHANGELOG.md), [CONTRIBUTING.md](./CONTRIBUTING.md), and [SECURITY.md](./SECURITY.md).
