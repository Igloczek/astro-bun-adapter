# Never edit an installed package in place

On Linux, `bun install` hardlinks files from its global cache into `node_modules`, and caches a local tarball by its content hash. Copying a patched file over one in a scratch site's `node_modules` (`cp` writes through the link) also changes the cached copy, and every later install of an identical tarball gets the patch.

While working on #122 this made a red run of the packed fixture pass without the fix. To try a change, rebuild and pack the adapter again, or delete the installed file before writing the new one. To recover, find the cache entry with `find ~/.bun/install/cache -samefile <file>` and delete it.
