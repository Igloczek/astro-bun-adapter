# Local image sources over 10 MB are refused, with an option to change it

**Decision:** `/_image` refuses a local source file over `imageSourceSizeLimit` bytes, 10 MB by default. It answers `413` without a path or size, and the log names each such file once, with its size, the limit and the option. `0` or `Infinity` turns the limit off, as for `bodySizeLimit`. The default was decided by the maintainer.

**Why:** the endpoint reads a source whole, and very large ones are rarely intended. Nearly all source images are under 1 MB, and an app with larger ones can raise the limit.

**Not covered:**

- Images rendered during the build, which don't use the endpoint. A server island on a prerendered page does use it.
- Remote images: the endpoint only loads local files.
- `astro dev`, and an image endpoint the app sets itself. The build warns when the option is set together with one.

**Keep in mind:** no error of the endpoint is cached by a route rule, or a refusal would outlive a raised limit in a CDN. The log names the file, not the requested URL, which a visitor can write in many ways. The shared limits in `2026-12-23-bound-image-source-memory.md` stay as they are. With a higher limit or none, a file over 256 MB still runs alone.
