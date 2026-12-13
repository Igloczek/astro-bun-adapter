// Decides where a pushed release tag goes: the npm dist-tag and whether the
// GitHub release is a pre-release. `.github/workflows/publish.yml` runs it, and
// an npm publish cannot be taken back, so anything it does not recognise fails
// the run before publishing.
//
//   bun scripts/release-channel.ts <tag>   prints `dist-tag=…` and
//                                          `prerelease=…` lines for
//                                          $GITHUB_OUTPUT
//
// Accepted versions (AGENTS.md "Releases"):
//   X.Y.Z                stable, npm `latest`, the GitHub "Latest" release
//   X.Y.Z-alpha.<N>.<n>  build n of a fix for issue or PR #N, npm `alpha`
//   X.Y.Z-beta.<n>       a build of `main`, npm `beta`

export type ReleaseChannel = {
  distTag: "latest" | "alpha" | "beta";
  prerelease: boolean;
};

const number = String.raw`(?:0|[1-9]\d*)`;
const core = `${number}\\.${number}\\.${number}`;
const channels: [RegExp, ReleaseChannel][] = [
  [new RegExp(`^${core}$`), { distTag: "latest", prerelease: false }],
  [
    new RegExp(`^${core}-alpha\\.[1-9]\\d*\\.[1-9]\\d*$`),
    { distTag: "alpha", prerelease: true },
  ],
  [
    new RegExp(`^${core}-beta\\.[1-9]\\d*$`),
    { distTag: "beta", prerelease: true },
  ],
];

export function releaseChannel(
  tag: string,
  packageVersion: string,
): ReleaseChannel {
  if (tag !== `v${packageVersion}`) {
    throw new Error(
      `Tag ${tag} does not match package.json version ${packageVersion} (expected v${packageVersion}).`,
    );
  }
  for (const [pattern, channel] of channels) {
    if (pattern.test(packageVersion)) return channel;
  }
  throw new Error(
    `Version ${packageVersion} is not a release version: expected X.Y.Z, X.Y.Z-alpha.<issue>.<n> or X.Y.Z-beta.<n>.`,
  );
}

if (import.meta.main) {
  const tag = process.argv[2];
  if (!tag) {
    console.error("Usage: bun scripts/release-channel.ts <tag>");
    process.exit(2);
  }
  const { version } = (await Bun.file(
    new URL("../package.json", import.meta.url),
  ).json()) as { version: string };
  try {
    const { distTag, prerelease } = releaseChannel(tag, version);
    console.log(`dist-tag=${distTag}`);
    console.log(`prerelease=${prerelease}`);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
