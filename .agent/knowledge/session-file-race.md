# Overlapping requests damage fs-lite session files, and Astro then deletes the session

unstorage 1.x `fs-lite` (the default session driver of `@astrojs/node`, and of this adapter through 1.9.0) overwrites a session file in place with `fsPromises.writeFile`. Checked on 2026-12-31 with Astro 7.5.5, unstorage 1.17.6, Bun 1.4.5 and 1.5.0, Node 26:

- **Two parallel writes of different length** leave one value followed by the rest of the other, or by NUL bytes. The damage stays in the file. In bursts of 2 writes and 2 reads per visitor, 2 to 6% of sessions were lost.
- **One write next to reads** is enough when the value's length changes: 0.2 to 1% of sessions lost. With values of equal length Bun showed no loss, so a test must change the length. On Node a reader can also see an empty file, which Astro treats as no session: a request that then writes moves the visitor to a new session without the old data.
- Astro's `AstroSession` calls `destroy()` when it can't parse the stored value: that request answers 500 and the file is removed, so the session is gone for good.
- Several processes on one port (`reusePort`, `supervise()`) fail the same way. A lock inside one process would not help them; writing a temporary file and renaming it does.
- These are synthetic bursts, not a production rate. No user reported it.

unstorage has an opt-in `atomic` option for `fs` and `fs-lite` ([unjs/unstorage#798](https://github.com/unjs/unstorage/pull/798)) in 2.0.0-alpha.8 and later, but not in 1.17.6, which Astro uses.

**Still true with any driver:** the whole session is one value, so of two parallel writes the last one wins and the other's keys are lost.

A logout can also lose to a parallel request that writes the session: the write brings the session back. This happens with `fs-lite` too. The adapter's driver drops a write whose file was removed meanwhile, which narrows the window but can't close it.
