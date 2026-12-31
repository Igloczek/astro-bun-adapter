# The default session driver is the adapter's own, with atomic writes

**Decision:** the default filesystem session driver is `src/session-driver.ts`. It uses the same directory, file names and format as unstorage's `fs-lite`, but writes a temporary file and renames it over the session. A driver the app sets is kept.

**Why:** `fs-lite` loses sessions when one visitor's requests overlap ([evidence](../knowledge/session-file-race.md)), and sessions must work with no extra setup. It is not a divergence from the `@astrojs/node` integration contract: the hooks, adapter features, session config, location and format are unchanged, and existing sessions survive an upgrade and a rollback.

**Rejected:**

- Doing nothing, or only documenting it: apps can't avoid parallel requests.
- Waiting for upstream: it needs `atomic` in unstorage 1.x or Astro on unstorage 2, and older supported Astro releases would still lose sessions.
- Passing `atomic: true` to `fs-lite`: unstorage 1.17.6 ignores it.
- Patching or wrapping unstorage: it is Astro's dependency, which a strict install does not resolve from this package.

**Accepted cost:** a process killed during a write can leave a `.<uuid>.tmp` file in the sessions directory. Where the system refuses to replace a file (Windows, a read-only directory, a file system that can't change modes), the driver writes in place, as `fs-lite` does.

**Entrypoint:** a virtual module ID. Astro writes the driver's entrypoint into the build, so a file URL would leak the build machine's path, and a package subpath would be a new public export that strict installs may not resolve from Astro.

**Remove it** once every supported Astro has an unstorage with atomic writes: go back to `sessionDrivers.fsLite({ base, atomic: true })`.
