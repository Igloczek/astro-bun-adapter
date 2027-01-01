# Changelog

All notable changes are documented here. This project follows Semantic Versioning.

## 1.10.0 - 2027-01-01

### Breaking

- **Astro 7.5.7 or newer is required.** Older Astro releases have three security advisories. The one about actions is fixed in 7.5.7. The other two are fixed in 7.5.5, except for the `<Code />` component, which needs 7.5.6:
  - [GHSA-v2f4-925c-4gpg](https://github.com/withastro/astro/security/advisories/GHSA-v2f4-925c-4gpg): middleware that turns a request away by rewriting it, such as `return next("/login")`, did not stop the action the request was for. Anyone could run it. Middleware that returns a response or a redirect, and actions that check access themselves, were not affected.
  - [GHSA-j5fq-ph8w-w355](https://github.com/withastro/astro/security/advisories/GHSA-j5fq-ph8w-w355): untrusted text in an attribute inside `<noscript>` or `<iframe>` could inject HTML into the page.
  - [GHSA-9f8w-mgxw-835f](https://github.com/withastro/astro/security/advisories/GHSA-9f8w-mgxw-835f): untrusted text in an attribute inside the slot content of a framework component without a `client:*` directive could inject HTML into the page.

  Update Astro, then the adapter: `bun add astro@^7.5.7 @igloczek/astro-bun-adapter@latest`, and rebuild. An endpoint that middleware reaches with `next("/other/route")` now gets the `url`, `request`, `routePattern` and `params` of that route, not of the original request. After such a rewrite, an action runs only if the new URL still names it: where a page behind a rewrite posts a form to an action, keep the query, as in `next("/other/route" + context.url.search)`. Never keep it in a rewrite that turns a request away, or the action runs again. `astro dev` no longer crashes when a `HEAD` request reaches a streaming endpoint that cleans up only on `request.signal`.

## 1.9.1 - 2026-12-31

### Fixed

- **Overlapping requests of one visitor no longer destroy the session.** With the default filesystem sessions, a request that saved the session while another one read or saved it could damage the session file. One request then failed with `The session data could not be parsed`, and the visitor lost the session, for example by being logged out. This could also happen with several processes on one port. Now a session file is replaced as a whole. Only where the system refuses that, such as in a read-only directory or on Windows while the file stays open elsewhere, it is still overwritten in place, as before. Existing sessions keep working, and no setting needs to change. A session driver you set yourself, including Astro's `sessionDrivers.fsLite()`, works as before.

When two requests save the session at the same time, the last one still wins, with any session driver.

## 1.9.0 - 2026-12-31

### Breaking

- **Astro 7.5.4 or newer is required.** Older Astro releases have four security advisories. Three are fixed in 7.5.4, and the one about action names in 7.5.3:
  - [GHSA-gpc7-gg9f-5q7r](https://github.com/withastro/astro/security/advisories/GHSA-gpc7-gg9f-5q7r): middleware that refuses an action by its exact `action.name` could be bypassed with a trailing slash, such as `/_actions/admin.deleteUser/`. Sites with `trailingSlash: "never"` were not affected.
  - [GHSA-vc6h-vqwg-c3rj](https://github.com/withastro/astro/security/advisories/GHSA-vc6h-vqwg-c3rj): a JSON object from untrusted data, rendered in a template, JSX or MDX, could become an HTML element with the attacker's attributes instead of text.
  - [GHSA-9wjq-c82m-jcjc](https://github.com/withastro/astro/security/advisories/GHSA-9wjq-c82m-jcjc): spreading an object with untrusted keys onto a framework component, such as `<Card {...data} />`, could inject HTML into the page.
  - [GHSA-jhmh-4879-hhgp](https://github.com/withastro/astro/security/advisories/GHSA-jhmh-4879-hhgp): code execution in the development server (`astro dev`) through crafted `.astro` module IDs. Built sites were not affected.

  Update Astro, then the adapter: `bun add astro@^7.5.4 @igloczek/astro-bun-adapter@latest`, and rebuild. In middleware, `action.name` no longer ends with a slash, so a rule that expects one, such as `action.name === "like/"`, needs the name without it. Dynamic redirects to an external URL, such as `"/ext/[slug]": "https://example.org/[slug]"`, now fill in their parameters.

### Fixed

- **A `HEAD` request to a streaming endpoint no longer stops the server.** This happened with Astro 7.5.4 and 7.5.5, for an endpoint that exports `GET` but not `HEAD`, sends data on a timer and cleans up only on `request.signal`, as many server-sent events endpoints do. One such request ended the process with `Controller is already closed`. Now `request.signal` is aborted after a `HEAD` request to such an endpoint, as with `@astrojs/node`, so timers and subscriptions stop. `astro dev` has the same problem in these Astro versions, and only an Astro update can fix it there.

## 1.8.4 - 2026-12-27

### Fixed

- **`trustedProxies` works when the server listens on `::`.** With `HOST=::`, Bun reports a proxy at `10.0.1.5` as `::ffff:10.0.1.5`, so `trustedProxies: ["10.0.1.5"]` didn't match and `Astro.clientAddress` was the proxy's address for every visitor. Now a listed proxy matches in either form. Other spellings of the same IPv6 address, such as `FD00::2` for `fd00::2`, match too. No setting needs to change, and an address that isn't listed is still not trusted.

## 1.8.3 - 2026-12-25

### Fixed

- **`supervise()` no longer starts itself without end when its `command` runs the supervisor again.** This happened when a `supervisor.ts` like the README example was compiled into an executable, where `process.execPath` is the executable itself, or when `command` named the supervisor script. Each supervisor started more supervisors. Now it stops with exit code `1` and an error that says what to change. A worker can still supervise a different command.
- **An executable that can't start says how to build it.** Without ahead-of-time compilation, or without `--asset dist/client`, the server stops at startup because it can't find its directory. The error gave advice that doesn't apply to executables. Now it names the working command, `bun compile ./dist/server/entry.mjs --asset dist/client`, which needs Bun 1.5 or newer.

The README now explains how to build a [single executable](README.md#single-executable) and how to run several processes from one.

## 1.8.2 - 2026-12-24

### Fixed

- **`/_image` answers `400` instead of `500` when a request asks for something the image service can't do.** Examples are an SVG in another format while `image.dangerouslyProcessSVG` is off, an unknown output format, a negative width or height, or a quality over 100. With `@astrojs/image-napi`, some of these still answer with the unchanged image, as before.
- **A visitor can no longer fill the log by repeating such requests.** The log names each cause once for each file, and says what to change if a page of your site makes the request. The same goes for a damaged image, which still answers `500`, and for the warning that an image, such as an `.ico`, is used unoptimized. Faults of the server, such as a crash or a disk error, are still logged every time.
- **The log says why a `.json`, `.css` or similar file is refused as an image.** It said that the file was missing.

## 1.8.1 - 2026-12-24

### Fixed

- **`/_image` answers `404` instead of `500` for files that are not images**, such as `manifest.webmanifest`, `robots.txt`, a stylesheet, a PDF, a font or a video in the client output. Each request for one also logged an error. Now the log names such a file at most once. Images keep working whatever their file name is, and a damaged file with an image extension, such as `.png`, still answers `500`. A damaged image without an image extension also answers `404` when it can't be told apart from other files, and the log names it.

## 1.8.0 - 2026-12-23

### Breaking

- **`/_image` no longer loads local image files over 10 MB by default.** This affects sites with source files over 10 MB in images that are rendered on demand: on on-demand pages, in server islands (also on prerendered pages), and with `getImage()` in on-demand endpoints. It includes files that are returned unchanged, such as large SVGs. Those images stop loading, with a `413`, until you make the file smaller or raise the limit. The server log names each such file, its size and the limit. They still work in `astro dev`, so check this before you deploy. Images rendered during the build keep working, whatever their size, and remote images are not affected.

### Added

- **`imageSourceSizeLimit` sets that limit in bytes**, such as `imageSourceSizeLimit: 25 * 1024 * 1024` in the adapter options. `0` turns it off. It only applies to the adapter's own image endpoint, so the build warns if you set it together with your own `image.endpoint.entrypoint`.

### Fixed

- **Route rules no longer cache image errors.** With a `routeRules` entry for `/_image`, an error such as a `500` for a damaged file was stored like an image, so it stayed after the file was repaired.

## 1.7.2 - 2026-12-23

### Fixed

- **Optimizing many large images at the same time takes much less memory.** `/_image` limits how much it reads from local image files at once, and further images wait for their turn. An image whose visitor leaves while it waits is not processed. When many very large originals are requested together, the last of them can take longer than before.
- **Ordinary images don't wait behind large ones.** While many large files are being optimized, small images load much faster than before.

## 1.7.1 - 2026-12-23

### Fixed

- **A clean build with `staticHeaders: true` and CSP on works when both `build.client` and `build.server` are outside `outDir`.** It stopped with `ENOENT` for `_headers.json`, because nothing had created `outDir` yet. The default directories were not affected.

## 1.7.0 - 2026-12-23

If you set `build.client` or `build.server` in your Astro config, or an integration sets them for you: update, delete the old build output, rebuild and deploy again. Delete the old output where the app is deployed too, because a new build or deployment doesn't always remove old files. With the default directories, sites keep working as before.

### Breaking

- **The build stops when server files would end up inside the client directory.** This happens when `build.client` contains the `build.server` directory, such as `build.client: "./"`, when both are the same directory, even if only their letter case differs, or when a file of the server is written into the client directory, such as with `build.server: "./"` and `build.client: "./chunks/"`. Remove both settings to use the default directories, `./client/` and `./server/`, or set them to separate ones. This applies to standalone and middleware mode. Files that other tools write into the client directory are not checked. The build also stops for some setups that are safe, such as directories that differ only in letter case on a case-sensitive disk, and middleware apps with overlapping directories whose own server and image endpoint never expose the server files. Change the directories there too.

### Security

- **If your client and server directories overlapped, follow the steps in [GHSA-x32x-qhr2-29j7](https://github.com/Igloczek/astro-bun-adapter/security/advisories/GHSA-x32x-qhr2-29j7)**, including purging your caches and replacing your secrets. The default directories aren't affected, unless a custom `chunkFileNames` puts server chunks in a folder that is also named `server`.

### Changed

- **Code and data files are not image sources.** `/_image` answers `404` for files in the client output such as `.js`, `.json` and `.html`.
- **The generated `_headers.json` is not served** when it is inside the client directory. A file of that name in your own `public/` folder is served as before, unless the build replaces it.

### Fixed

- **The server uses the final `build.client` and `build.server`.** If another integration changed them, it looked for its files in the old directories.

## 1.6.2 - 2026-12-23

### Fixed

- **A standalone server compiled with `bun compile` serves its public files, prerendered pages and local images.** With the command Bun 1.5 documents for Astro, `bun compile ./dist/server/entry.mjs --asset dist/client`, the executable answered `404` for all of them. Thanks to @jesseagleboy, whose question led to this.

  With `staticHeaders: true` and CSP on, also pass `--asset dist/_headers.json`. Without it, the executable sends prerendered pages without their Content Security Policy (CSP). The standalone server, compiled or not, now logs a warning at startup when CSP is on, the app has prerendered pages and that file is missing.

- **Prerendered pages keep their CSP with a custom `build.client`.** With `staticHeaders: true`, the server looked for `_headers.json` next to the client directory instead of in the build output directory, so with a client directory such as `./assets/client/` it sent the pages without their CSP. If you worked around this by copying the file next to the client directory, deploy the original at the top of the build output (`dist/_headers.json`) instead: the server now reads it from there and ignores the copy.

### Changed

- **The README names two limits of the unhandled rejection handling.** It explains when the protection ends while a process that runs a standalone and a middleware build shuts down, and why your own listener needs `process.on` instead of `once`. Thanks to @sapeya-dev (#126).

## 1.6.1 - 2026-12-23

### Fixed

- **An unhandled promise rejection in a route no longer stops the server.** Bun exits on one by default, so a single failed promise that a route didn't await or catch in time ended the process and dropped every other request in flight. Depending on the app's code, a visitor's request could cause this, so update even if you haven't seen it happen. The server now logs the error and keeps running, in standalone and middleware mode, under `supervise()` and in `astro preview`.

  This applies to the whole process from the first request that the app handles, so a background job that fails this way no longer restarts the server either. A rejection before that, such as a failed startup, still exits. If your app has its own `unhandledRejection` listener, that listener decides what happens. To keep exiting, add one that calls `process.exit(1)`; the README shows how. If you can't update yet, a listener that logs the error also keeps older versions running.

## 1.6.0 - 2026-12-23

### Breaking

- **Images that a route renders on demand are no longer optimized by default.** Astro Image now reads local images from the build output (see Security), so `<Image src="/api/chart.png">` pointing at an on-demand route gets a `404` from `/_image`. It still works in `astro dev`, so check this before you deploy. Use the image's absolute URL and allow its path in `image.remotePatterns`, with a narrow `pathname`, or use a plain `<img>`. The server logs the first local image it can't find. In middleware mode, the same applies to images that only your own server serves, such as uploads.

### Security

- **The image endpoint no longer requests your own site.** By default, builds loaded local images through a request to the site itself, with the visitor's request headers. A response meant for one visitor could end up in a public image response that caches keep for up to a year, a route could see a client address the visitor chose, and one crafted image URL could stop images and the app's own `fetch()` calls from working. All versions before 1.6.0 are affected unless you set another image endpoint. The adapter now reads local images from `dist/client`, with the same path rules as its static files.

  Update, rebuild and deploy, then **purge cached responses for your image route** (`/_image` by default) from your CDN and any other shared cache.

  If you set `image.endpoint.entrypoint` to `astro/assets/endpoint/generic` yourself, the setting is kept and the build warns about it. It requests local images from your own site with the visitor's request headers and marks the result as public, so remove it if your site has private pages.

### Changed

- **In middleware mode, local images load without `serverPort`**, and without your server serving them. `dist/client` must be deployed next to `dist/server`. Every image in `dist/client` can be loaded through `/_image`, so don't rely on your server to restrict access to files there.
- **Some failed image requests have another status.** A request without a source gets `400` instead of `500`, a source that isn't an SVG requested as SVG gets `403`, and a remote image that can't be loaded can get `502` or `403` instead of `404`.
- **An image endpoint you set yourself gets stricter checks when it requests local images from your site.** The image route itself, and a local URL that your app redirects to another site, are refused as image sources. Use the image's own URL instead.

## 1.5.2 - 2026-12-22

### Fixed

- **An invalid entry in `X-Forwarded-For` no longer hides the client address.** With `trustedProxies` set, one entry that is not an IP address made `Astro.clientAddress` report the proxy. Entries are now read from the right, and only the first one that is not a trusted proxy has to be valid. If it isn't, `Astro.clientAddress` is still the proxy's address.
- **Every URL that serves a prerendered page sends that page's static headers.** With `staticHeaders: true`, spellings such as `/about/index.html/` returned the page without its Content Security Policy (CSP), and pages with similar names, such as `/old` and `/old.html`, could get each other's. Prerendered endpoints such as `/data.json` now send theirs too.
- **Prerendered pages load at URLs that end in `/`, the home page included.** With `output: "server"`, the standalone server and `astro preview` answered `404` for a prerendered home page in every `trailingSlash` mode, and for any other prerendered page requested with a trailing slash, such as `/about/`. With `trailingSlash: "always"`, that was every prerendered page.
- **Prerendered pages with child pages load in the `file` and `preserve` build formats.** `/about` answered `404` when the build wrote both `about.html` and an `about/` directory. If that directory held an `index.html`, from a page `/about/index` or a public file, `/about` showed that file instead.
- **Prerendered 404 and 500 pages keep their Content Security Policy (CSP) when they answer for another path.** With `staticHeaders: true`, the standalone server sent the CSP of a prerendered `404` or `500` page only when that page was requested directly. An unknown URL, or a route that throws, got the page without it.
- **A failed range request for a built asset is no longer marked as cacheable for a year.** A `416 Range Not Satisfiable` response for a file under `_astro/` carried the asset's `immutable` `Cache-Control` header.

## 1.5.1 - 2026-12-17

### Fixed

- **Static files with spaces or non-ASCII characters in their names now load correctly.** The standalone server could return a 404 for files such as `public/my file.txt` or `public/zdjęcie.jpg` when browsers encoded the filename in the URL. This also affected built assets under `_astro/`.
- **Prerendered pages now keep their Content Security Policy (CSP) across equivalent URLs.** The standalone server sends the same headers for `/static`, `/st%61tic` and `/static/ind%65x.html`. This also works for pages with non-ASCII names such as `/zdjęcie`.

## 1.5.0 - 2026-12-13

### Breaking

- **Astro 7.4.14 or newer is required.** Astro releases up to 7.4.13 have three advisories, all fixed in 7.4.14:
  - [GHSA-c335-jqf9-8wmc](https://github.com/withastro/astro/security/advisories/GHSA-c335-jqf9-8wmc): with a host in `image.domains`, or an `image.remotePatterns` entry without a `protocol`, a link such as `/_image?href=data://cdn.example.com/,<svg ...>` served an attacker's SVG from your site, so its script ran on your origin. Astro serves `/_image` on every on-demand site, including with this adapter, so apps that allow remote image hosts this way were exposed.
  - [GHSA-3285-4h5r-3q5x](https://github.com/withastro/astro/security/advisories/GHSA-3285-4h5r-3q5x): middleware that refuses actions by `action.name` could be bypassed with a double-encoded name such as `/_actions/%2561dmin.deleteUser`.
  - [GHSA-r7x2-725f-h4m9](https://github.com/withastro/astro/security/advisories/GHSA-r7x2-725f-h4m9): non-string values in templates, JSX and MDX, such as an `Error` whose message contains request input, were rendered without HTML escaping.

  Update Astro, then the adapter: `bun add astro@^7.4.14 @igloczek/astro-bun-adapter@latest`. Astro 7.4.14 also answers `404` for an action name that is not encoded the way Astro's own client encodes it, and stops `image.domains`, and `image.remotePatterns` entries without a `protocol`, from allowing data URIs: if you load data URIs through `/_image`, add `{ protocol: "data" }` to `image.remotePatterns`.

## 1.4.0 - 2026-12-10

### Breaking

- **Bun 1.4.5 or newer is required.** Bun releases before 1.4.5 have [GHSA-p268-p2w7-qr8x](https://github.com/oven-sh/bun/security/advisories/GHSA-p268-p2w7-qr8x), a use-after-free in HTTP/3 header decoding. The adapter never turns on HTTP/3, but an app that does in its own `Bun.serve()` (middleware mode), or that uses `node:quic` or HTTP/3 `fetch`, is exposed. Update Bun with `bun upgrade`. This requirement shipped in 1.4.0 without a note here; the README and CONTRIBUTING said 1.4.4 until the next release.

### Added

- **Portable build output with Astro 7.5.** Build once, then copy `dist/` with your runtime dependencies in a `node_modules/` next to it to another directory or machine (a CI artifact, a Docker stage), and start `bun ./dist/server/entry.mjs` from the directory that holds both. The server bundle no longer embeds absolute paths from the build machine for the client output or the session store. Astro 7.4 still locates its own output by absolute path, so this needs Astro 7.5 or newer. Thanks to @jesseagleboy for raising it (#69, #70).

### Changed

- **Default filesystem sessions are stored relative to the working directory.** A build now stores them in `node_modules/.astro/sessions` under the directory the server starts from, as `@astrojs/node` does, instead of the absolute path where the project was built. Start the server from the project (or deployment) directory. If you start it from elsewhere, for example from a monorepo root or a systemd unit without `WorkingDirectory=`, existing sessions start fresh, or the store cannot be written. Set `session.driver` to pin a location. The dev server, and a `cacheDir` outside the project, keep absolute paths (#70).

### Fixed

- **Prerendered pages requested by their file name get their headers.** A direct request for a prerendered output file such as `/docs/index.html` was served without the page's static headers (CSP) (#70).
- **No redirect to a scheme-relative path.** With `trailingSlash: "never"`, a request for `//dir/` where `dir` is a directory in the client output was answered with `Location: //dir`, which browsers read as another host (#70).

## 1.3.0 - 2026-11-13

### Breaking

- **Astro 7.4.7 or newer is required.** Astro releases up to 7.4.6 have [GHSA-r3h5-4585-7x3w](https://github.com/withastro/astro/security/advisories/GHSA-r3h5-4585-7x3w): on case-sensitive filesystems such as Linux, Astro's `node` image endpoint served images from a directory next to the build output whose name differs only by letter case (for example `DIST/client` next to `dist/client`). This adapter's default image endpoint was not affected; apps that set `image.endpoint.entrypoint` to `astro/assets/endpoint/node` were. Update Astro, then the adapter (#62).
- **Node.js 22.23.4 or newer**, matching what Astro 7.4.7 requires (#62).

### Fixed

- **A stop signal during startup now stops the server.** If `SIGTERM` or `SIGINT` arrived while the app was still loading, after the app had registered its own handler, the app's handler ran but the server then started anyway and kept serving. A supervised worker kept serving until the supervisor killed it, and a single process until something killed it. Now the app's cleanup runs and the server never starts. A signal that arrives before the app has registered any handler exits at once with the signal's status (143 for `SIGTERM`, 130 for `SIGINT`), including as PID 1 in a container, where `docker stop` would otherwise be ignored (#61).

## 1.2.1 - 2026-11-13

### Fixed

- **Listed in the [Astro integrations library](https://astro.build/integrations/).** The package now has the `astro-integration` and `withastro` keywords the library searches npm for, so it appears under Adapters. Thanks to @jesseagleboy for pointing this out (#56).

## 1.2.0 - 2026-10-26

Multiple processes now run from a supervisor script you write, instead of a hidden mode inside the server. Your setup code, your workers and your server's shutdown are all plain code you can read.

### Breaking

- **`workers`, `beforeStart` and `ASTRO_BUN_WORKERS` are removed.** Importing `dist/server/entry.mjs` no longer turns a process into a supervisor. Instead, write a `supervisor.ts`, put one-time setup (what `beforeStart` ran) before `supervise()`, and start the container with `bun ./supervisor.ts`:

  ```ts
  import { supervise } from "@igloczek/astro-bun-adapter/supervisor";

  await runMigrations(); // was beforeStart
  await supervise({
    command: [process.execPath, "./server.ts"], // or "./dist/server/entry.mjs"
    workers: Number(process.env.WORKERS ?? 2), // was workers / ASTRO_BUN_WORKERS
  });
  ```

  The build fails with a pointer to `supervise()` while `workers` or `beforeStart` is set.

### New

- **`supervise()` from `@igloczek/astro-bun-adapter/supervisor`.** It starts that many copies of your command on one port (Linux; one elsewhere), restarts any that exit, forwards `SIGTERM` and `SIGINT`, and kills workers still running after `shutdownTimeout` seconds (default 60). It imports nothing from Astro or your app, so the supervisor process stays small and runs only your script.

### Clarified

- **A custom server owns its shutdown.** In middleware mode, your `Bun.serve()` finishes in-flight requests only if your `server.ts` handles the shutdown signal; the README shows handlers for `SIGTERM` and `SIGINT`. 1.1.0's shutdown handling, and the `shutdownTimeout` option, apply to the standalone server.

## 1.1.0 - 2026-10-26

### New

- **Shutdown waits up to 60 seconds for running work, and you can change that with `shutdownTimeout`.** On `SIGTERM` or `SIGINT` (a deploy, `docker stop`, Ctrl+C), the server stops taking new connections, finishes the requests in flight, and lets your app's own `SIGTERM` handlers finish, such as closing a job queue. With `workers`, 1.0 killed everything after 10 seconds; the default is now 60. For longer work, raise it, for example `shutdownTimeout: 170`, or set `ASTRO_BUN_SHUTDOWN_TIMEOUT` at deploy time. Your platform's own stop grace period still applies, so raise it too: `docker stop` waits only 10 seconds by default (`stop_grace_period` in Compose, `kill_timeout` on Fly).

### Fixes

- **With `workers`, your app's code no longer runs in the supervisor.** The supervisor process serves no requests, but it loaded your app: module-level code in a custom `src/fetch.ts` (Astro's advanced routing) or in a renderer ran there once more, starting an extra scheduler or job consumer. Your app now loads only in the workers. `beforeStart` modules still run in the supervisor, once, by design.
- **`docker stop` no longer waits 10 seconds for a single standalone server.** As the container's main process, it ignored `SIGTERM`, so Docker killed it mid-request. It now shuts down as described above.
- **A custom server's import of `./dist/server/entry.mjs` is typed.** The build writes `entry.d.mts` next to the entry, so `handler` and `options` get the adapter's types instead of `any` or `{}`.

## 1.0.0 - 2026-10-25

The first stable release. It adds multi-process workers and a startup hook, closes two security holes around the `Host` header, and drops native TLS. From here on, breaking changes to the options, environment variables and middleware handler documented in the README only come in a new major version.

### Before you upgrade

1. **Update Astro and Bun.** 1.0 needs Astro 7.3.3 or newer and Bun 1.4.4 or newer. Older versions have public security vulnerabilities, including remote code execution through AVIF images in Astro before 7.2.8, XSS in Astro before 7.3.2, and flaws in Bun's `fetch` that remote images in `/_image` go through.
2. **Behind a domain, list it in `security.allowedDomains`.** This applies if you run behind Coolify, Caddy, Traefik, nginx or a load balancer. The adapter no longer trusts the `Host` header on its own (see the security fixes below). Without this setting, `Astro.url` shows `localhost` instead of your domain, and form and Action posts from your site fail with 403.

   ```ts
   export default defineConfig({
     security: {
       allowedDomains: [{ hostname: "example.com", protocol: "https" }],
     },
   });
   ```

3. **If you used the `tls` option, terminate TLS at your proxy instead.** Native TLS is gone, together with the `SERVER_CERT_PATH`, `SERVER_KEY_PATH`, `SERVER_CA_PATH` and `SERVER_KEY_PASSPHRASE` variables. A build with `tls` fails, and the server refuses to start while those variables are set, so a site never quietly falls back to plain HTTP.
4. **In middleware mode, check which port your server listens on.** If your `Bun.serve()` listens on the `PORT` environment variable (as on Fly, Coolify or with portless) or on Astro's `server.port`, there's nothing to do. Otherwise, pass the port to the handler, or Astro Image can't load your local images:

   ```ts
   return handler(request, { clientAddress, serverPort: server.port });
   ```

### New

- **Use every CPU core with `workers`.** `workers: 4` runs four server processes on one port, and a process that crashes is restarted. You can also set the count at deploy time with the `ASTRO_BUN_WORKERS` environment variable. This works on Linux, in standalone and middleware mode. On macOS and Windows the server logs a warning and runs one process.
- **Run setup code once with `beforeStart`.** Point it at your own modules, for example database migrations or a cache warm-up: `beforeStart: ["./src/migrate.ts"]`. They run in order before the server starts, and only once even with several workers. If a module's default export is a function, the server waits for it to finish.

### Security fixes

- **Forged `Host` headers could make your server request other hosts.** Astro Image loads local images by requesting them from the address in the visitor's `Host` header. A visitor could send a fake `Host` and make your server send requests, with the visitor's headers, to any host they chose. Local images now always load from the server itself, unless the `Host` is listed in `security.allowedDomains`.
- **`Astro.url` could be set to any domain.** A forged `Host` header became `Astro.url`, and that flowed into redirects and Astro's origin check for forms. Even with `security.allowedDomains` set, the list was ignored. Now only a domain on that list reaches `Astro.url`; any other request sees `localhost`. This matches `@astrojs/node`, and it's why step 2 above is needed.

### Fixes

- `session: false` now really turns sessions off. The adapter used to switch filesystem sessions back on.
- A prerendered API route with `getStaticPaths()` returns 404 for an unknown path, instead of 500.
- With an IPv6 `HOST`, the startup log prints a valid address, such as `http://[::1]:4321`.
- The TypeScript types of `@igloczek/astro-bun-adapter/server.js` resolve. They used to show up as `any`, or as type errors with `skipLibCheck: false`.

## 0.2.1 - 2026-08-14

- Apply `X-Forwarded-Proto` without a `trustedProxies` allowlist. Coolify and other TLS-terminating proxies do not need their Docker IP listed. `X-Forwarded-For` is still gated. `X-Forwarded-Host` is still ignored.

## 0.2.0 - 2026-08-14

- Apply trusted `X-Forwarded-Proto` to `request.url` so Astro's origin matches the public HTTPS scheme behind a TLS-terminating proxy. Untrusted peers cannot change the scheme. `X-Forwarded-Host` is ignored.

## 0.1.1 - 2026-07-31

- Align the package version with the automated npm and GitHub release tag.

## 0.1.0 - 2026-07-31

- Initial public release for Astro 7 and Bun 1.3.14 or newer.
- Standalone and middleware builds using Bun's native Fetch API server.
- Static files, conditional requests, byte ranges, CSP headers, preview, sessions, TLS, trusted proxies, and relocatable build output.
