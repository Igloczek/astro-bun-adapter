import { expect, test } from "bun:test";

import manifest from "../../package.json";

// The supported Bun and Astro floors are declared in package.json and repeated
// in CI, the fixture and the docs. A toolchain bump once moved `engines.bun`
// and the "oldest supported" CI job past the documented floor, so CI stopped
// matching what the docs and Bun types said. The floor moves only for a
// security advisory (`.agent/decisions/`), and then everywhere at once; a
// toolchain bump moves `packageManager` and the CI and publish jobs that
// follow it.
//
// These files are read from disk, so `scripts/verify --changed` does not rerun
// this test when only a workflow or a doc changes. The full run does.

const root = new URL("../../", import.meta.url);
const read = (path: string) => Bun.file(new URL(path, root)).text();

const bunFloor = /^>=(\d+\.\d+\.\d+)$/.exec(manifest.engines.bun)?.[1];
const astroFloor = /^\^(\d+\.\d+\.\d+)$/.exec(
  manifest.peerDependencies.astro,
)?.[1];

const toolchain = manifest.packageManager.replace(/^bun@/, "");

type Matrix = { target: string; bun: string; astro: string };
type Step = { uses?: string; with?: Record<string, unknown> };
type Workflow = {
  jobs: Record<
    string,
    { steps: Step[]; strategy?: { matrix: { include: Matrix[] } } }
  >;
};

const workflow = async (name: string) =>
  Bun.YAML.parse(await read(`.github/workflows/${name}`)) as Workflow;

async function integrationJob(target: string): Promise<Matrix | undefined> {
  const ci = await workflow("ci.yml");
  return ci.jobs.integration?.strategy?.matrix.include.find(
    (job) => job.target === target,
  );
}

const setupBunVersion = (steps: Step[]) =>
  steps.find((step) => step.uses?.startsWith("oven-sh/setup-bun@"))?.with?.[
    "bun-version"
  ];

test("package.json declares exact Bun and Astro floors", () => {
  expect(bunFloor).toBeDefined();
  expect(astroFloor).toBeDefined();
});

test("CI's oldest supported job runs the declared floors", async () => {
  const job = await integrationJob("oldest supported");
  expect(job).toBeDefined();
  expect(String(job?.bun)).toBe(bunFloor!);
  expect(String(job?.astro)).toBe(astroFloor!);
});

test("CI's newer jobs never resolve below the declared Astro floor", async () => {
  for (const target of ["latest Astro", "latest Bun and Astro"]) {
    expect(String((await integrationJob(target))?.astro)).toBe(
      `^${astroFloor}`,
    );
  }
});

test("Bun types stay pinned to the oldest supported Bun", async () => {
  expect(manifest.devDependencies["@types/bun"]).toBe(bunFloor!);
  // The fixture takes its Bun types from package.json instead of its own pin.
  expect(await read("scripts/integration.ts")).not.toMatch(
    /"@types\/bun": "\d/,
  );
});

test("the toolchain Bun is within the supported range", () => {
  expect(Bun.semver.satisfies(toolchain, manifest.engines.bun)).toBe(true);
});

test("CI and publishing build with the toolchain Bun", async () => {
  const ci = await workflow("ci.yml");
  expect(String(setupBunVersion(ci.jobs.quality?.steps ?? []))).toBe(toolchain);
  expect(String((await integrationJob("latest Astro"))?.bun)).toBe(toolchain);
  const publish = await workflow("publish.yml");
  const versions = Object.values(publish.jobs)
    .map((job) => setupBunVersion(job.steps))
    .filter((version) => version !== undefined);
  expect(versions.map(String)).toEqual([toolchain]);
});

test("the docs state the declared floors", async () => {
  const readme = await read("README.md");
  expect(readme).toContain(`- Bun ${bunFloor} or newer`);
  expect(readme).toContain(`alt="Bun ${bunFloor} or newer"`);
  expect(readme).toMatch(
    new RegExp(
      `^\\| Minimum Bun +\\| +${bunFloor!.replaceAll(".", "\\.")} +\\|`,
      "m",
    ),
  );
  expect(readme).toContain(`- Astro ${astroFloor} or newer`);
  expect(readme).toContain(`alt="Astro ${astroFloor} or newer"`);
  expect(readme).toContain(`badge/Astro-${astroFloor}%2B-`);
  expect(readme).toMatch(
    new RegExp(
      `^\\| Declared Astro +\\| +\`\\^${astroFloor!.replaceAll(".", "\\.")}\` +\\|`,
      "m",
    ),
  );

  expect(await read("CONTRIBUTING.md")).toContain(`Bun ${bunFloor} or newer`);
  const agents = await read("AGENTS.md");
  expect(agents).toContain(`Bun ${bunFloor} or newer`);
  expect(agents).toContain(`Astro 7 release from ${astroFloor}`);
});
