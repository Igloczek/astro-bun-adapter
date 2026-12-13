# Known `bun audit` findings in the dev tree

All findings below are in development dependencies pulled in by `astro`. The published package has zero runtime dependencies, so users are not exposed through this adapter.

- **`css-what` 7.0.0** (`astro > svgo > css-select > css-what`): three moderate advisories (GHSA-4x64-245j-54h4, GHSA-2xp8-p559-r942, GHSA-9j36-46c5-8qff), fixed only in 8.1.0. It cannot be fixed within range: `svgo` 4.1.0 (latest as of December 2026) and its `css-select` 6.0.0 both require `css-what@^7.0.0`, and `bun audit fix` reports it as "blocked by a dependent's range". An `overrides` to 8.x would force a major outside `css-select`'s range, so it is left until `svgo` (and then `astro`) moves to `css-select` 7 / `css-what` 8. Expect `bun audit` to show these 3 moderates until then.
- **`source-map-js`** (`astro > unifont > css-tree > source-map-js`): GHSA-68fv-2mgg-jv7q affects `<1.2.2`. Fixed in-range by refreshing the lockfile to 1.2.2 with `bun audit fix`. `bun audit` lists every locked version of a flagged package on one line, so a nested 1.3.0 (via `postcss`) appeared next to 1.2.1 although 1.3.0 is not affected.
