import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const module = JSON.stringify(
  fileURLToPath(new URL("../../src/unhandled-rejections.ts", import.meta.url)),
);
const LOGGED = "Unhandled promise rejection; the server keeps running";

// `bun test` fails on any unhandled rejection, so each case is a process.
async function run(source: string) {
  const directory = await mkdtemp(
    path.join(os.tmpdir(), "astro-bun-rejections-"),
  );
  try {
    const script = path.join(directory, "script.ts");
    await Bun.write(
      script,
      `import { stopSurvivingOnceDrained, surviveUnhandledRejections } from ${module};
const reject = async (reason: unknown) => {
  void Promise.reject(reason);
  await Bun.sleep(20);
};
${source}
console.log("still running");
`,
    );
    const child = Bun.spawn([process.execPath, script], {
      stdout: "pipe",
      stderr: "pipe",
      timeout: 4000,
    });
    const [exitCode, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    return {
      exitCode,
      stdout,
      stderr,
      logged: stderr.split(LOGGED).length - 1,
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe.concurrent("unhandled rejections", () => {
  test("logs the error once and keeps running", async () => {
    const result = await run(`surviveUnhandledRejections();
surviveUnhandledRejections();
await reject(new Error("outer", { cause: new Error("inner") }));`);
    expect(result).toMatchObject({
      exitCode: 0,
      stdout: "still running\n",
      logged: 1,
    });
    expect(result.stderr).toContain("outer");
    expect(result.stderr).toContain("inner");
  });

  test("logs any reason without failing itself", async () => {
    const result = await run(`surviveUnhandledRejections();
const throwing = () => { throw new Error("from the reason"); };
await reject(undefined);
await reject(Object.create(null));
await reject(Object.defineProperty(new Error("x"), "stack", { get: throwing }));
await reject({ [Bun.inspect.custom]: throwing });
await reject("one\\nforged line \\x1b[31m");`);
    expect(result).toMatchObject({ exitCode: 0, logged: 5 });
    expect(result.stderr).not.toMatch(/^forged line/m);
    expect(result.stderr).not.toContain("\x1b");
  });

  test.each(
    ["on", "once", "prependListener", "prependOnceListener"].flatMap((add) => [
      { add, when: "before" },
      { add, when: "after" },
    ]),
  )(
    "leaves the rejection to an app listener added with $add $when the first request",
    async ({ add, when }) => {
      const register = `process.${add}("unhandledRejection", app);`;
      const result = await run(`const app = () => console.log("app");
${when === "before" ? register : ""}
surviveUnhandledRejections();
await Bun.sleep(1);
${when === "after" ? register : ""}
await reject(new Error("x"));`);
      expect(result).toMatchObject({
        exitCode: 0,
        stdout: "app\nstill running\n",
        logged: 0,
      });
    },
  );

  test("protects again once the app's listeners are gone", async () => {
    const result = await run(`const app = () => console.log("app");
surviveUnhandledRejections();
process.on("unhandledRejection", app);
process.prependOnceListener("unhandledRejection", app);
process.off("unhandledRejection", app);
process.off("unhandledRejection", app);
await reject(new Error("x"));
process.prependOnceListener("unhandledRejection", app);
await reject(new Error("y"));
await reject(new Error("z"));`);
    expect(result).toMatchObject({
      exitCode: 0,
      stdout: "app\nstill running\n",
      logged: 2,
    });
  });

  test.each([
    ["queueMicrotask", "the same function", "listener"],
    ["queueMicrotask", "a new function each time", "() => {}"],
    ["setImmediate", "the same function", "listener"],
    ["setImmediate", "a new function each time", "() => {}"],
  ])(
    "keeps answering next to another listener that insists on being first, through %s with %s",
    async (react, _name, next) => {
      const result = await run(`
const listener = () => {};
let current = listener;
let moves = 0;
process.on("newListener", (event, added) => {
  if (event !== "unhandledRejection" || added === current) return;
  ${react}(() => {
    moves += 1;
    process.off("unhandledRejection", current);
    current = ${next};
    process.prependListener("unhandledRejection", current);
  });
});
process.on("unhandledRejection", current);
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch() {
    surviveUnhandledRejections();
    return new Response("answered");
  },
});
for (let request = 0; request < 3; request += 1) {
  console.log(await (await fetch(server.url)).text());
  process.prependOnceListener("unhandledRejection", () => {});
  await Bun.sleep(5);
}
await server.stop(true);
if (moves > 20) throw new Error("moved " + moves + " times");`);
      expect(result).toMatchObject({
        exitCode: 0,
        stdout: "answered\nanswered\nanswered\nstill running\n",
      });
    },
  );

  test("lets a listener of the app end the process", async () => {
    const result = await run(`surviveUnhandledRejections();
process.on("unhandledRejection", (reason) => { throw reason; });
await reject(new Error("x"));`);
    expect(result).toMatchObject({ exitCode: 1, logged: 0 });
  });

  test("registers once for several copies of the adapter", async () => {
    const result = await run(`const copy = await import(${module} + "?copy");
if (copy.surviveUnhandledRejections === surviveUnhandledRejections) throw new Error("not a copy");
surviveUnhandledRejections();
copy.surviveUnhandledRejections();
await reject(new Error("x"));
await copy.stopSurvivingOnceDrained(Promise.resolve());
console.log(process.listenerCount("unhandledRejection"));`);
    expect(result).toMatchObject({
      exitCode: 0,
      stdout: "0\nstill running\n",
      logged: 1,
    });
  });

  test("ends the process again once stopped, for good", async () => {
    const result = await run(`await stopSurvivingOnceDrained(Promise.resolve());
surviveUnhandledRejections();
await stopSurvivingOnceDrained(Promise.resolve());
surviveUnhandledRejections();
await reject(new Error("x"));`);
    expect(result).toMatchObject({ exitCode: 1, logged: 0 });
  });

  test("stays stopped when the app adds a listener during shutdown", async () => {
    const result = await run(`surviveUnhandledRejections();
process.once("unhandledRejection", () => console.log("app"));
await stopSurvivingOnceDrained(Promise.resolve());
process.prependOnceListener("unhandledRejection", () => console.log("app"));
await reject(new Error("x"));
console.log(process.listenerCount("unhandledRejection"));
await reject(new Error("y"));`);
    expect(result).toMatchObject({ exitCode: 1, logged: 0 });
  });

  test("protects requests until every copy has drained", async () => {
    const result = await run(`const copy = await import(${module} + "?copy");
surviveUnhandledRejections();
const slow = Promise.withResolvers<void>();
const stopped = stopSurvivingOnceDrained(slow.promise);
await copy.stopSurvivingOnceDrained(Promise.resolve());
await reject(new Error("x"));
slow.resolve();
await stopped;
console.log(process.listenerCount("unhandledRejection"));`);
    expect(result).toMatchObject({
      exitCode: 0,
      stdout: "0\nstill running\n",
      logged: 1,
    });
  });
});
