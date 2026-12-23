# The default image endpoint is the adapter's own and reads from disk

**Decision:** since 1.6.0, builds default to the adapter's own image endpoint, exported as `./image-endpoint.js`. It reads local images from `dist/client`, under the same path rules as the static file handler. An endpoint the app or another integration sets is kept.

**Why:** the previous default loaded a local image by requesting the site itself with the visitor's request headers. That could put a response meant for one visitor into a public image response, give a route a client address the visitor chose, and let one crafted image URL block other requests.

**What it costs:** images that a route renders on demand are no longer local images. They need an absolute URL and an `image.remotePatterns` entry, so 1.6.0 lists this under "Breaking" and shipped as a minor, with the maintainer's approval.

**For an endpoint set in the config:** the build only warns about `astro/assets/endpoint/generic`. The visitor's request headers are not removed, because images behind a login, and middleware that checks every path, need them.

**Keep in mind:** the endpoint uses Astro's `handleImageRequest`, so the packed fixture must pass on the oldest and newest supported Astro.
