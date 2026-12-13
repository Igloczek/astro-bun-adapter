// Guards a pushed release tag before `.github/workflows/publish.yml` publishes
// anything. Only stable versions are released (CONTRIBUTING.md "Releasing"), always to
// npm `latest`, and an npm publish cannot be taken back, so any tag that is not
// a plain `vX.Y.Z` matching package.json fails the run.
//
//   bun scripts/release-version.ts <tag>   exits 0 for a stable tag matching
//                                          package.json, 1 otherwise

const number = String.raw`(?:0|[1-9]\d*)`;
const stable = new RegExp(`^${number}\\.${number}\\.${number}$`);

export function assertStableRelease(tag: string, packageVersion: string): void {
  if (tag !== `v${packageVersion}`) {
    throw new Error(
      `Tag ${tag} does not match package.json version ${packageVersion} (expected v${packageVersion}).`,
    );
  }
  if (!stable.test(packageVersion)) {
    throw new Error(
      `Version ${packageVersion} is not a stable version: only X.Y.Z is released, never a pre-release.`,
    );
  }
}

if (import.meta.main) {
  const tag = process.argv[2];
  if (!tag) {
    console.error("Usage: bun scripts/release-version.ts <tag>");
    process.exit(2);
  }
  const { version } = (await Bun.file(
    new URL("../package.json", import.meta.url),
  ).json()) as { version: string };
  try {
    assertStableRelease(tag, version);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
