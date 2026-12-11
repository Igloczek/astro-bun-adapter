# @types/bun is pinned to the minimum supported Bun

**Decision:** `@types/bun` stays at the lowest supported Bun (1.3.14 from #33, 1.4.4 since #37), and Dependabot ignores it. Bump it only together with the Bun floor.

**Why:** typechecking against newer Bun types would let APIs that don't exist on the oldest supported Bun slip in; they would only break at runtime for users on that Bun. With the pin, such a use fails `tsc`. Where a newer API is needed behind a version check, it goes in through a spread with a comment (the approach #39 used).
