import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

import { assertStableRelease } from "../../scripts/release-version.ts";

// An npm publish cannot be taken back, and only stable versions are ever
// published (CONTRIBUTING.md "Releasing"). Any tag that is not a plain `vX.Y.Z`
// matching package.json must stop the publish run before anything goes out.
//
// publish.yml is read from disk, so `scripts/verify --changed` does not rerun
// the workflow checks below when only the workflow changes. The full run does.

const root = new URL("../../", import.meta.url);

test("a stable version matching its tag is accepted", () => {
  expect(() => assertStableRelease("v1.4.1", "1.4.1")).not.toThrow();
  expect(() => assertStableRelease("v2.0.0", "2.0.0")).not.toThrow();
  expect(() => assertStableRelease("v10.20.30", "10.20.30")).not.toThrow();
});

test("a tag that differs from package.json fails", () => {
  expect(() => assertStableRelease("v1.4.2", "1.4.1")).toThrow(
    "does not match",
  );
  expect(() => assertStableRelease("1.4.1", "1.4.1")).toThrow("does not match");
  expect(() => assertStableRelease("v1.4.1-alpha.60.1", "1.4.1")).toThrow(
    "does not match",
  );
});

test("pre-release and malformed versions fail instead of publishing", () => {
  for (const version of [
    "1.4.1-alpha.60.1",
    "1.4.1-alpha.1",
    "1.4.1-beta.2",
    "1.4.1-beta",
    "1.4.1-rc.1",
    "1.4.1-next.0",
    "1.4.1-latest",
    "1.4.1+build.5",
    "1.4",
    "01.4.1",
    "1.04.1",
    "1.4.1 ",
  ]) {
    expect(() => assertStableRelease(`v${version}`, version)).toThrow(
      "not a stable version",
    );
  }
});

test("the CLI accepts the package.json version and rejects anything else", async () => {
  const { version } = (await Bun.file(
    new URL("package.json", root),
  ).json()) as {
    version: string;
  };
  const script = fileURLToPath(new URL("scripts/release-version.ts", root));

  const ok = Bun.spawnSync([process.execPath, script, `v${version}`]);
  expect(ok.exitCode).toBe(0);

  for (const tag of [`v${version}-alpha.1.1`, `v${version}-beta.1`, "v0.0.0"]) {
    const bad = Bun.spawnSync([process.execPath, script, tag]);
    expect(bad.exitCode).toBe(1);
  }

  const usage = Bun.spawnSync([process.execPath, script]);
  expect(usage.exitCode).toBe(2);
});

type Step = {
  id?: string;
  name?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
};

test("publish.yml checks the version first and publishes only to latest", async () => {
  const source = await Bun.file(
    new URL(".github/workflows/publish.yml", root),
  ).text();
  const publish = Bun.YAML.parse(source) as {
    jobs: Record<string, { steps: Step[] }>;
  };
  const steps = Object.values(publish.jobs).flatMap((job) => job.steps);
  const index = (name: string) => steps.findIndex((s) => s.name === name);

  // The stable-version guard runs before anything is verified or published.
  const guard = steps[index("Check stable release tag")];
  expect(guard?.run).toBe('bun scripts/release-version.ts "$GITHUB_REF_NAME"');
  expect(index("Check stable release tag")).toBeGreaterThan(
    index("Set up Bun"),
  );
  expect(index("Set up Bun")).toBeGreaterThan(-1);
  expect(index("Check stable release tag")).toBeLessThan(
    index("Verify release"),
  );

  // Only a commit already on main is published: no builds of unmerged branches.
  const onMain = steps[index("Check tag is on main")];
  expect(onMain?.run).toContain(
    'git merge-base --is-ancestor "$GITHUB_SHA" origin/main',
  );
  expect(index("Check tag is on main")).toBeLessThan(
    index("Publish with provenance"),
  );
  const checkout = steps[index("Check out repository")];
  expect(checkout?.with?.["fetch-depth"]).toBe(0);

  expect(steps[index("Publish with provenance")]?.run).toBe(
    "npm publish --tag latest",
  );

  const release = steps[index("Create GitHub release")]?.run ?? "";
  expect(release).toContain("gh release create");
  expect(release).not.toContain("--prerelease");

  // No pre-release channel is left anywhere in the workflow.
  expect(source).not.toMatch(/prerelease|alpha|beta|DIST_TAG/i);
});
