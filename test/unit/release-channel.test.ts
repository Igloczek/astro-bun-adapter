import { expect, test } from "bun:test";

import { releaseChannel } from "../../scripts/release-channel.ts";

// An npm publish cannot be taken back. Alpha builds of unmerged fixes must
// never become npm `latest` or the GitHub "Latest" release, and a version
// that matches no channel must stop the publish run instead of guessing.
//
// publish.yml is read from disk, so `scripts/verify --changed` does not rerun
// the workflow checks below when only the workflow changes. The full run does.

const root = new URL("../../", import.meta.url);

test("a stable version publishes to npm latest as a full release", () => {
  expect(releaseChannel("v1.4.1", "1.4.1")).toEqual({
    distTag: "latest",
    prerelease: false,
  });
  expect(releaseChannel("v2.0.0", "2.0.0").distTag).toBe("latest");
});

test("an alpha for a reported issue publishes to npm alpha as a pre-release", () => {
  expect(releaseChannel("v1.4.1-alpha.60.1", "1.4.1-alpha.60.1")).toEqual({
    distTag: "alpha",
    prerelease: true,
  });
  expect(releaseChannel("v1.5.0-alpha.123.12", "1.5.0-alpha.123.12")).toEqual({
    distTag: "alpha",
    prerelease: true,
  });
});

test("a beta publishes to npm beta as a pre-release", () => {
  expect(releaseChannel("v1.5.0-beta.2", "1.5.0-beta.2")).toEqual({
    distTag: "beta",
    prerelease: true,
  });
});

test("a tag that differs from package.json fails", () => {
  expect(() => releaseChannel("v1.4.1-alpha.60.2", "1.4.1-alpha.60.1")).toThrow(
    "does not match",
  );
  expect(() => releaseChannel("1.4.1", "1.4.1")).toThrow("does not match");
  expect(() => releaseChannel("v1.4.1-alpha.60.1", "1.4.1")).toThrow(
    "does not match",
  );
});

test("a version that matches no channel fails instead of publishing", () => {
  for (const version of [
    "1.4.1-alpha.60", // missing build number
    "1.4.1-alpha.1", // missing issue number
    "1.4.1-alpha.60.0",
    "1.4.1-alpha.060.1",
    "1.4.1-alpha.60.1.1",
    "1.4.1-alpha.x.1",
    "1.4.1-rc.1",
    "1.4.1-latest",
    "1.4.1-beta",
    "1.4.1-beta.1.1",
    "1.4.1-Alpha.60.1",
    "1.4.1+build.5",
    "1.4",
    "01.4.1",
    "1.4.1 ",
  ]) {
    expect(() => releaseChannel(`v${version}`, version)).toThrow(
      "not a release version",
    );
  }
});

test("the CLI prints GitHub outputs for the package.json version", async () => {
  const { version } = (await Bun.file(
    new URL("package.json", root),
  ).json()) as {
    version: string;
  };
  const script = new URL("scripts/release-channel.ts", root).pathname;

  const ok = Bun.spawnSync([process.execPath, script, `v${version}`]);
  expect(ok.exitCode).toBe(0);
  const lines = ok.stdout.toString().trim().split("\n");
  const { distTag, prerelease } = releaseChannel(`v${version}`, version);
  expect(lines).toEqual([`dist-tag=${distTag}`, `prerelease=${prerelease}`]);

  const bad = Bun.spawnSync([process.execPath, script, "v0.0.0-wrong"]);
  expect(bad.exitCode).toBe(1);
  expect(bad.stdout.toString()).toBe("");
});

type Step = {
  id?: string;
  name?: string;
  run?: string;
  env?: Record<string, string>;
};

test("publish.yml publishes and releases on the chosen channel", async () => {
  const publish = Bun.YAML.parse(
    await Bun.file(new URL(".github/workflows/publish.yml", root)).text(),
  ) as { jobs: Record<string, { steps: Step[] }> };
  const steps = Object.values(publish.jobs).flatMap((job) => job.steps);
  const index = (name: string) => steps.findIndex((s) => s.name === name);

  const channel = steps[index("Choose release channel")];
  expect(channel?.id).toBe("channel");
  expect(channel?.run).toContain(
    'bun scripts/release-channel.ts "$GITHUB_REF_NAME" >> "$GITHUB_OUTPUT"',
  );
  // The channel is chosen after verification and before anything is published.
  expect(index("Choose release channel")).toBeGreaterThan(
    index("Verify release"),
  );
  expect(index("Choose release channel")).toBeLessThan(
    index("Publish with provenance"),
  );

  const npmPublish = steps[index("Publish with provenance")];
  expect(npmPublish?.env?.DIST_TAG).toBe(
    "${{ steps.channel.outputs.dist-tag }}",
  );
  expect(npmPublish?.run).toBe('npm publish --tag "$DIST_TAG"');

  const release = steps[index("Create GitHub release")];
  expect(release?.env?.PRERELEASE).toBe(
    "${{ steps.channel.outputs.prerelease }}",
  );
  expect(release?.run).toContain("--prerelease --latest=false");
  expect(release?.run).toContain('"${channel[@]}"');
});
