// Checks that every line of shipped code (src/) changed since a base ref is
// covered by the unit tests. Part of `scripts/guard`.
//
//   bun scripts/changed-coverage.ts <lcov file> <base ref>
//
// A changed executable line that no unit test runs fails the check, unless the
// same change also edits a real-path test (REAL_PATH_TESTS): code that only
// runs in spawned servers and workers is covered there, and `scripts/guard`
// runs those tests too.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export const REAL_PATH_TESTS = [
  "scripts/integration.ts",
  "test/fixture/",
  // Spawns real supervisor and worker processes.
  "test/unit/supervisor.test.ts",
];

export function isRealPathTest(file: string) {
  return REAL_PATH_TESTS.some((test) =>
    test.endsWith("/") ? file.startsWith(test) : file === test,
  );
}

/** Executable lines and their hit counts, per file. */
export type Coverage = Map<string, Map<number, number>>;

export function parseLcov(text: string): Coverage {
  const coverage: Coverage = new Map();
  let current: Map<number, number> | undefined;
  for (const line of text.split("\n")) {
    if (line.startsWith("SF:")) {
      current = new Map();
      coverage.set(line.slice(3).trim(), current);
    } else if (line.startsWith("DA:") && current) {
      const [lineNumber, hits] = line.slice(3).split(",").map(Number);
      if (lineNumber !== undefined && hits !== undefined) {
        current.set(lineNumber, (current.get(lineNumber) ?? 0) + hits);
      }
    } else if (line.startsWith("end_of_record")) {
      current = undefined;
    }
  }
  return coverage;
}

/** Added or changed lines (new side) per file, from `git diff -U0`. */
export function parseDiff(text: string): Map<string, number[]> {
  const changed = new Map<string, number[]>();
  let lines: number[] | undefined;
  for (const line of text.split("\n")) {
    if (line.startsWith("+++ ")) {
      const target = line.slice(4).trim();
      lines = undefined;
      if (target !== "/dev/null") {
        lines = [];
        changed.set(target.replace(/^b\//, ""), lines);
      }
    } else if (line.startsWith("diff --git ")) {
      lines = undefined;
    } else if (line.startsWith("@@") && lines) {
      const match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (!match) continue;
      const start = Number(match[1]);
      const count = match[2] === undefined ? 1 : Number(match[2]);
      for (let i = 0; i < count; i++) lines.push(start + i);
    }
  }
  return changed;
}

export function isShippedSource(file: string) {
  return (
    file.startsWith("src/") && file.endsWith(".ts") && !file.endsWith(".d.ts")
  );
}

const transpiler = new Bun.Transpiler({ loader: "ts" });

/** True when the module has no runtime code (only types). */
export function isTypeOnly(source: string) {
  const code = transpiler
    .transformSync(source)
    .replace(/\bexport\s*\{\s*\};?/g, "");
  return code.trim() === "";
}

function isCode(line: string) {
  const text = line.trim();
  return (
    text !== "" &&
    !text.startsWith("//") &&
    !text.startsWith("/*") &&
    !text.startsWith("*")
  );
}

export type Uncovered = { file: string; lines: number[]; reason: string };

export type Result = {
  checked: string[];
  uncovered: Uncovered[];
  realPathTests: string[];
  ok: boolean;
};

export function checkChangedCoverage(
  changed: Map<string, number[]>,
  coverage: Coverage,
  readSource: (file: string) => string,
): Result {
  const checked: string[] = [];
  const uncovered: Uncovered[] = [];
  for (const [file, lines] of changed) {
    if (!isShippedSource(file) || lines.length === 0) continue;
    checked.push(file);
    const hits = coverage.get(file);
    if (hits) {
      const missed = lines.filter((line) => hits.get(line) === 0);
      if (missed.length > 0) {
        uncovered.push({
          file,
          lines: missed,
          reason: "not run by unit tests",
        });
      }
      continue;
    }
    const source = readSource(file);
    if (isTypeOnly(source)) continue;
    const text = source.split("\n");
    const missed = lines.filter((line) => isCode(text[line - 1] ?? ""));
    if (missed.length > 0) {
      uncovered.push({
        file,
        lines: missed,
        reason: "no unit test loads this module",
      });
    }
  }
  const realPathTests = [...changed.keys()].filter(isRealPathTest);
  return {
    checked,
    uncovered,
    realPathTests,
    ok: uncovered.length === 0 || realPathTests.length > 0,
  };
}

function ranges(lines: number[]) {
  const parts: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const start = lines[i]!;
    let end = start;
    while (lines[i + 1] === end + 1) end = lines[++i]!;
    parts.push(start === end ? `${start}` : `${start}-${end}`);
  }
  return parts.join(",");
}

if (import.meta.main) {
  const [lcovFile, base] = process.argv.slice(2);
  if (!lcovFile || !base) {
    console.error("usage: bun scripts/changed-coverage.ts <lcov file> <base>");
    process.exit(2);
  }
  const git = (...args: string[]) =>
    execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 << 20 });
  const mergeBase = git("merge-base", base, "HEAD").trim();
  // Against the working tree, so uncommitted changes count too.
  const diff = git(
    "diff",
    "-U0",
    "--no-color",
    "--no-ext-diff",
    "--diff-filter=AMR",
    mergeBase,
  );
  const untracked = git("ls-files", "--others", "--exclude-standard")
    .split("\n")
    .filter((file) => isShippedSource(file) || isRealPathTest(file));
  const changed = parseDiff(diff);
  for (const file of untracked) {
    const count = readFileSync(file, "utf8").split("\n").length;
    changed.set(
      file,
      Array.from({ length: count }, (_, i) => i + 1),
    );
  }
  const result = checkChangedCoverage(
    changed,
    parseLcov(readFileSync(lcovFile, "utf8")),
    (file) => readFileSync(file, "utf8"),
  );
  const since = `since ${base} (${mergeBase.slice(0, 12)})`;
  if (result.checked.length === 0) {
    console.log(`changed coverage: no shipped code changed ${since}`);
  } else if (result.uncovered.length === 0) {
    console.log(
      `changed coverage: every changed line is covered ${since} (${result.checked.join(", ")})`,
    );
  } else {
    for (const { file, lines, reason } of result.uncovered) {
      console.log(`  ${file}:${ranges(lines)} ${reason}`);
    }
    if (result.ok) {
      console.log(
        `changed coverage: the lines above run only in the real-path tests changed ${since} (${result.realPathTests.join(", ")})`,
      );
    } else {
      console.error(
        `changed coverage: the lines above changed ${since} and no test covers them. Add a unit test that runs them, or a real-path test (${REAL_PATH_TESTS.join(", ")}) when they only run in a spawned server.`,
      );
    }
  }
  process.exit(result.ok ? 0 : 1);
}
