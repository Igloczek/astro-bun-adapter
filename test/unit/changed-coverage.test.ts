import { describe, expect, test } from "bun:test";
import {
  checkChangedCoverage,
  isTypeOnly,
  parseDiff,
  parseLcov,
} from "../../scripts/changed-coverage.ts";

const lcov = `SF:src/config.ts
FNF:1
FNH:1
DA:1,7
DA:2,0
DA:4,3
end_of_record
SF:src/shared.ts
DA:10,1
end_of_record
`;

const diff = `diff --git a/src/config.ts b/src/config.ts
index 1111111..2222222 100644
--- a/src/config.ts
+++ b/src/config.ts
@@ -1,0 +2,3 @@
+one
+two
+three
@@ -9 +12 @@
+four
diff --git a/src/removed.ts b/src/removed.ts
deleted file mode 100644
--- a/src/removed.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-gone
diff --git a/README.md b/README.md
--- a/README.md
+++ b/README.md
@@ -3,0 +4 @@
+docs
`;

describe("parsing", () => {
  test("lcov keeps hit counts of executable lines", () => {
    const coverage = parseLcov(lcov);
    expect([...coverage.keys()]).toEqual(["src/config.ts", "src/shared.ts"]);
    expect(coverage.get("src/config.ts")?.get(2)).toBe(0);
    expect(coverage.get("src/config.ts")?.get(4)).toBe(3);
    expect(coverage.get("src/config.ts")?.has(3)).toBe(false);
  });

  test("a -U0 diff gives the new side's lines, without deleted files", () => {
    const changed = parseDiff(diff);
    expect(changed.get("src/config.ts")).toEqual([2, 3, 4, 12]);
    expect(changed.has("src/removed.ts")).toBe(false);
    expect(changed.get("README.md")).toEqual([4]);
  });

  test("a module with only types has no runtime code", () => {
    expect(isTypeOnly("export type A = { a: string };\ninterface B {}\n")).toBe(
      true,
    );
    expect(isTypeOnly("export const a = 1;\n")).toBe(false);
  });
});

describe("checkChangedCoverage", () => {
  const coverage = parseLcov(lcov);
  const noSource = (file: string): string => {
    throw new Error(`unexpected read of ${file}`);
  };

  test("fails a changed executable line no unit test runs", () => {
    const result = checkChangedCoverage(
      new Map([["src/config.ts", [2, 3, 4]]]),
      coverage,
      noSource,
    );
    expect(result.ok).toBe(false);
    expect(result.uncovered).toEqual([
      { file: "src/config.ts", lines: [2], reason: "not run by unit tests" },
    ]);
  });

  test("passes covered lines and ignores non-executable ones", () => {
    const result = checkChangedCoverage(
      new Map([["src/config.ts", [1, 3, 4]]]),
      coverage,
      noSource,
    );
    expect(result).toMatchObject({ ok: true, uncovered: [] });
  });

  test("fails code in a module no unit test loads, but not its comments", () => {
    const source = "// comment\n\nexport function f() {\n  return 1;\n}\n";
    const result = checkChangedCoverage(
      new Map([["src/serve-static.ts", [1, 2, 3, 4]]]),
      coverage,
      () => source,
    );
    expect(result.ok).toBe(false);
    expect(result.uncovered[0]).toMatchObject({
      file: "src/serve-static.ts",
      lines: [3, 4],
    });
  });

  test("ignores type-only modules, declarations and files outside src", () => {
    const result = checkChangedCoverage(
      new Map([
        ["src/types.ts", [1]],
        ["src/env.d.ts", [1]],
        ["scripts/build.ts", [1]],
        ["test/unit/config.test.ts", [1]],
      ]),
      coverage,
      (file) => (file === "src/types.ts" ? "export type A = string;\n" : ""),
    );
    expect(result).toMatchObject({ ok: true, checked: ["src/types.ts"] });
  });

  test("accepts lines that only a changed real-path test runs", () => {
    const result = checkChangedCoverage(
      new Map([
        ["src/config.ts", [2]],
        ["scripts/integration.ts", [10]],
      ]),
      coverage,
      noSource,
    );
    expect(result.ok).toBe(true);
    expect(result.uncovered).toHaveLength(1);
    expect(result.realPathTests).toEqual(["scripts/integration.ts"]);
  });

  test("a changed unit test alone does not excuse uncovered lines", () => {
    const result = checkChangedCoverage(
      new Map([
        ["src/config.ts", [2]],
        ["test/unit/config.test.ts", [10]],
      ]),
      coverage,
      noSource,
    );
    expect(result.ok).toBe(false);
  });
});
