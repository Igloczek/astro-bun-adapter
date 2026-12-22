import { expect, test } from "bun:test";

// Read from disk, so `scripts/verify --changed` does not rerun this test when
// only a workflow changes. The full run does.

type Trigger = {
  branches?: string[];
  tags?: string[];
  "paths-ignore"?: string[];
} | null;
type Workflow = {
  on: Record<string, Trigger>;
  jobs: Record<
    string,
    {
      "timeout-minutes"?: number;
      steps: { uses?: string; with?: Record<string, unknown> }[];
    }
  >;
};

const directory = new URL("../../.github/workflows/", import.meta.url).pathname;
const workflows = await Promise.all(
  [...new Bun.Glob("*.{yml,yaml}").scanSync(directory)]
    .toSorted()
    .map(async (name) => ({
      name,
      workflow: Bun.YAML.parse(
        await Bun.file(directory + name).text(),
      ) as Workflow,
    })),
);

const nonCodePaths = [
  ".agent/**",
  ".github/ISSUE_TEMPLATE/**",
  ".github/triage.md",
  "docs/**",
  "AGENTS.md",
  "CHANGELOG.md",
  "CONTRIBUTING.md",
  "README.md",
  "SECURITY.md",
];

test("the known workflows are checked", () => {
  expect(workflows.map(({ name }) => name)).toEqual(
    expect.arrayContaining(["ci.yml", "codeql.yml", "publish.yml"]),
  );
});

for (const { name, workflow } of workflows) {
  const { push, pull_request: pullRequest } = workflow.on;

  if (push?.branches) {
    test(`${name} skips branch pushes that touch no code`, () => {
      expect(push["paths-ignore"]?.toSorted()).toEqual(nonCodePaths.toSorted());
    });
  }

  // Branch protection requires these jobs: a pull request whose workflow a
  // path filter skipped would wait for its checks forever.
  test(`${name} has no path filter on pull requests`, () => {
    expect(Object.keys(pullRequest ?? {})).not.toContain("paths-ignore");
    expect(Object.keys(pullRequest ?? {})).not.toContain("paths");
  });

  test(`${name} limits how long every job runs`, () => {
    for (const job of Object.values(workflow.jobs)) {
      expect(job["timeout-minutes"]).toBeNumber();
    }
  });

  test(`${name} keeps no git credentials after checkout`, () => {
    const checkouts = Object.values(workflow.jobs)
      .flatMap((job) => job.steps)
      .filter((step) => step.uses?.startsWith("actions/checkout@"));
    for (const step of checkouts) {
      expect(step.with?.["persist-credentials"]).toBe(false);
    }
  });
}
