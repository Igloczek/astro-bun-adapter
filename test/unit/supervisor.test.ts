import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { supervise } from "../../src/supervisor.ts";

const supervisorModule = fileURLToPath(
  new URL("../../src/supervisor.ts", import.meta.url),
);
const workers = process.platform === "linux" ? 2 : 1;
const running: Bun.Subprocess[] = [];
let directory: string;

beforeAll(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "astro-bun-supervisor-"));
  await Bun.write(
    path.join(directory, "worker.ts"),
    `const index = process.env.ASTRO_BUN_WORKER;
const crashOnce = process.env.CRASH_ONCE;
if (process.env.CRASH_ALWAYS) process.exit(1);
if (crashOnce && !(await Bun.file(crashOnce).exists())) {
  await Bun.write(crashOnce, "");
  console.log("crashing " + index);
  process.exit(1);
}
process.on("SIGTERM", () => {
  console.log("stopped " + index);
  if (!process.env.IGNORE_SIGTERM) process.exit(0);
});
// Exit with a supervisor that the test failed to stop.
const supervisor = process.ppid;
setInterval(() => process.ppid !== supervisor && process.exit(1), 200);
console.log("timeout " + process.env.ASTRO_BUN_SUPERVISOR_SHUTDOWN_TIMEOUT);
console.log("started " + index);
`,
  );
  await Bun.write(
    path.join(directory, "supervisor.ts"),
    `import { supervise } from ${JSON.stringify(supervisorModule)};
await supervise({
  command: [process.execPath, ${JSON.stringify(path.join(directory, "worker.ts"))}],
  workers: Number(process.env.WORKERS),
  ...(process.env.SHUTDOWN_TIMEOUT
    ? { shutdownTimeout: Number(process.env.SHUTDOWN_TIMEOUT) }
    : {}),
});
`,
  );
  // Runs itself as its worker, as the README example does in an executable.
  // DEPTH keeps a missing check from starting processes without end.
  await Bun.write(
    path.join(directory, "nested.ts"),
    `import { supervise } from ${JSON.stringify(supervisorModule)};
const depth = Number(process.env.DEPTH ?? 0);
console.log("depth " + depth);
if (depth === 2) process.exit(0);
// Exit with a parent that the test failed to stop.
const parent = process.ppid;
setInterval(() => process.ppid !== parent && process.exit(1), 200).unref();
process.env.DEPTH = String(depth + 1);
const self = [process.execPath, import.meta.path];
const worker = [process.execPath, ${JSON.stringify(path.join(directory, "worker.ts"))}];
await supervise({
  command: process.env.NESTED === "other-command" && depth === 1 ? worker : self,
  workers: 1,
});
`,
  );
});

afterAll(async () => {
  // Tests run concurrently, so a failed test's supervisor is only killed here.
  for (const child of running.splice(0)) {
    child.kill("SIGKILL");
    await child.exited;
  }
  await rm(directory, { recursive: true, force: true });
});

function startSupervisor(
  env: Record<string, string>,
  script = "supervisor.ts",
) {
  const child = Bun.spawn([process.execPath, path.join(directory, script)], {
    env: { ...process.env, WORKERS: String(workers), ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  running.push(child);
  const lines: string[] = [];
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  let buffered = "";

  const read = async () => {
    const chunk = await reader.read();
    if (chunk.done) return false;
    buffered += decoder.decode(chunk.value, { stream: true });
    const parts = buffered.split("\n");
    buffered = parts.pop() ?? "";
    lines.push(...parts);
    return true;
  };

  return {
    child,
    lines,
    async waitFor(count: number, prefix: string) {
      const matching = () => lines.filter((line) => line.startsWith(prefix));
      while (matching().length < count) {
        if (!(await read())) {
          throw new Error(`Supervisor exited; output: ${lines.join(" | ")}`);
        }
      }
      return matching();
    },
    /** Reads the remaining output after the supervisor exits. */
    async finish() {
      while (await read());
      return {
        exitCode: await child.exited,
        stderr: await new Response(child.stderr).text(),
      };
    },
  };
}

function restoreEnv(values: Record<string, string | undefined>) {
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

// Each test spawns its own supervisor and waits on real restart delays, so
// they run concurrently.
describe.concurrent("supervise", () => {
  test("starts indexed workers and forwards SIGTERM to them", async () => {
    const supervisor = startSupervisor({});
    const started = await supervisor.waitFor(workers, "started ");
    expect(started.toSorted()).toEqual(
      Array.from({ length: workers }, (_, index) => `started ${index}`),
    );

    expect(supervisor.lines).toContain("timeout 60");
    supervisor.child.kill("SIGTERM");
    expect((await supervisor.finish()).exitCode).toBe(0);
    expect(
      supervisor.lines.filter((line) => line.startsWith("stopped ")),
    ).toHaveLength(workers);
  });

  test("restarts a worker that exits", async () => {
    const supervisor = startSupervisor({
      WORKERS: "1",
      CRASH_ONCE: path.join(directory, "crashed-restart"),
    });
    await supervisor.waitFor(1, "crashing 0");
    await supervisor.waitFor(1, "started 0");

    supervisor.child.kill("SIGTERM");
    const { exitCode, stderr } = await supervisor.finish();
    expect(exitCode).toBe(0);
    expect(stderr).toContain("Worker 0 exited with code 1; restarting.");
  });

  test("does not restart a worker when stopped during the restart delay", async () => {
    const supervisor = startSupervisor({
      WORKERS: "1",
      CRASH_ONCE: path.join(directory, "crashed-delay"),
    });
    await supervisor.waitFor(1, "crashing 0");
    supervisor.child.kill("SIGTERM");
    expect((await supervisor.finish()).exitCode).toBe(0);
    expect(supervisor.lines).not.toContain("started 0");
  });

  test("stops with exit code 1 when workers keep exiting", async () => {
    const supervisor = startSupervisor({ WORKERS: "1", CRASH_ALWAYS: "1" });
    const { exitCode, stderr } = await supervisor.finish();
    expect(exitCode).toBe(1);
    expect(stderr).toContain("workers keep exiting, stopping.");
  });

  test("kills workers that outlive the shutdown timeout", async () => {
    const supervisor = startSupervisor({
      IGNORE_SIGTERM: "1",
      SHUTDOWN_TIMEOUT: "0.2",
    });
    await supervisor.waitFor(workers, "started ");
    supervisor.child.kill("SIGTERM");
    const { exitCode, stderr } = await supervisor.finish();
    expect(exitCode).toBe(0);
    expect(stderr).toContain("did not stop within 0.2s; killing them.");
    expect(supervisor.lines).toContain("timeout 0.2");
  });

  test("kills workers on a second signal", async () => {
    const supervisor = startSupervisor({ IGNORE_SIGTERM: "1" });
    await supervisor.waitFor(workers, "started ");
    supervisor.child.kill("SIGTERM");
    await supervisor.waitFor(workers, "stopped ");
    supervisor.child.kill("SIGTERM");
    expect((await supervisor.finish()).exitCode).toBe(0);
  });

  test.skipIf(process.platform === "linux")(
    "runs one worker where Bun cannot balance reusePort",
    async () => {
      const supervisor = startSupervisor({ WORKERS: "3" });
      await supervisor.waitFor(1, "started ");
      supervisor.child.kill("SIGTERM");
      const { exitCode, stderr } = await supervisor.finish();
      expect(exitCode).toBe(0);
      expect(
        supervisor.lines.filter((line) => line.startsWith("started ")),
      ).toHaveLength(1);
      expect(stderr).toContain("starting 1 worker instead of 3");
    },
  );

  test("refuses to run as its own worker", async () => {
    const supervisor = startSupervisor({}, "nested.ts");
    const { exitCode, stderr } = await supervisor.finish();
    expect(supervisor.lines).not.toContain("depth 2");
    expect(exitCode).toBe(1);
    expect(stderr).toContain("supervise() was started by its own 'command'");
  });

  test("throws before it starts its own command again", () => {
    const command = ["bun", "./supervisor.ts"];
    const { ASTRO_BUN_SUPERVISOR_PID, ASTRO_BUN_SUPERVISOR_COMMAND } =
      process.env;
    process.env.ASTRO_BUN_SUPERVISOR_PID = String(process.ppid);
    process.env.ASTRO_BUN_SUPERVISOR_COMMAND = String(
      Bun.hash(JSON.stringify(command)),
    );
    // The check runs before the first await, so other tests never see these.
    const result = supervise({ command, workers: 1 });
    restoreEnv({ ASTRO_BUN_SUPERVISOR_PID, ASTRO_BUN_SUPERVISOR_COMMAND });
    return expect(result).rejects.toThrow("started by its own 'command'");
  });

  test("lets a worker supervise another command", async () => {
    const supervisor = startSupervisor(
      { NESTED: "other-command" },
      "nested.ts",
    );
    await supervisor.waitFor(1, "started 0");
    supervisor.child.kill("SIGTERM");
    expect((await supervisor.finish()).exitCode).toBe(0);
    expect(supervisor.lines).toContain("depth 1");
  });

  test("ignores variables inherited through another process", async () => {
    const command = [process.execPath, path.join(directory, "worker.ts")];
    const supervisor = startSupervisor({
      ASTRO_BUN_SUPERVISOR_PID: "-1",
      ASTRO_BUN_SUPERVISOR_COMMAND: String(Bun.hash(JSON.stringify(command))),
    });
    await supervisor.waitFor(workers, "started ");
    supervisor.child.kill("SIGTERM");
    expect((await supervisor.finish()).exitCode).toBe(0);
  });

  test("rejects invalid options", async () => {
    expect(supervise({ command: [], workers: 1 })).rejects.toThrow("command");
    expect(supervise({ command: ["bun"], workers: 0 })).rejects.toThrow(
      "workers",
    );
    expect(
      supervise({ command: ["bun"], workers: 1, shutdownTimeout: -1 }),
    ).rejects.toThrow("shutdownTimeout");
  });
});
