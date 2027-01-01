import assert from "node:assert/strict";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { existsSync, readFileSync, statSync } from "node:fs";
import { connect } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const fixture = path.join(root, "test/fixture");
const temporary = await mkdtemp(
  path.join(os.tmpdir(), "astro-bun-integration-"),
);
const site = path.join(temporary, "site");
const archive = path.join(temporary, "adapter.tgz");

const canCompile = Bun.semver.order(Bun.version, "1.5.0") >= 0;

/** Another service and image host, which records the requests it gets. */
const serviceRequests: { pathname: string; headers: Headers }[] = [];
const service = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url);
    serviceRequests.push({ pathname, headers: request.headers });
    return pathname.endsWith(".png")
      ? new Response(Bun.file(path.join(fixture, "src/assets/pixel.png")))
      : new Response("service ok");
  },
});
service.unref();
const serviceUrl = `http://127.0.0.1:${service.port}`;
process.env.FIXTURE_SERVICE_URL = serviceUrl;

async function run(
  command: string[],
  cwd: string,
  environment: Record<string, string> = {},
) {
  const process = Bun.spawn(command, {
    cwd,
    env: { ...Bun.env, ...environment },
    stdout: "inherit",
    stderr: "inherit",
  });
  const exitCode = await process.exited;
  assert.equal(exitCode, 0, `${command.join(" ")} exited with ${exitCode}`);
}

async function readFirstLine(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let value = "";
  while (!value.includes("\n")) {
    const chunk = await reader.read();
    if (chunk.done) break;
    value += decoder.decode(chunk.value, { stream: true });
  }
  reader.releaseLock();
  return value.split("\n", 1)[0] ?? "";
}

async function startRunner(
  mode: "middleware" | "standalone",
  entry: string,
  cwd = site,
  host = "127.0.0.1",
) {
  const process = Bun.spawn(["bun", path.join(site, "runner.ts")], {
    cwd,
    env: {
      ...Bun.env,
      ADAPTER_MODE: mode,
      HOST: host,
      PORT: "0",
      SERVER_ENTRY: entry,
    },
    stdout: "pipe",
    stderr: "inherit",
  });
  const firstLine = await readFirstLine(process.stdout);
  const { port } = JSON.parse(firstLine) as { port: number };
  assert.ok(port > 0, `runner did not report a valid port: ${firstLine}`);
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    async stop() {
      process.kill("SIGTERM");
      assert.equal(await process.exited, 0);
    },
  };
}

async function reservePort() {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response(),
  });
  const port = server.port;
  await server.stop(true);
  assert.ok(port);
  return port;
}

async function waitFor(url: string) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 400; attempt += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return response;
    } catch (error) {
      lastError = error;
    }
    await Bun.sleep(50);
  }
  throw lastError ?? new Error(`Timed out waiting for ${url}`);
}

function startPreview(
  port: number,
  cwd: string,
  environment: Record<string, string>,
) {
  return Bun.spawn(
    [
      "bunx",
      "--bun",
      "astro",
      "preview",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
    ],
    {
      cwd,
      // Astro detaches preview when it detects an AI agent; stay attached so
      // the kill below stops the server instead of leaking it.
      env: {
        ...Bun.env,
        ASTRO_PREVIEW_BACKGROUND: "1",
        ...environment,
      },
      stdout: "inherit",
      stderr: "inherit",
    },
  );
}

async function testPreview() {
  const port = await reservePort();
  const process = startPreview(port, site, { ADAPTER_MODE: "standalone" });
  try {
    const response = await waitFor(`http://127.0.0.1:${port}/`);
    assert.equal(response.headers.get("x-adapter-preview"), "active");
    await assertSurvivesRejections(`http://127.0.0.1:${port}`);
    const worker = (await (
      await fetch(`http://127.0.0.1:${port}/api/worker`)
    ).json()) as {
      worker: string | null;
    };
    assert.equal(worker.worker, null, "preview must not run as a worker");
    await assertImageLoads(
      `http://127.0.0.1:${port}`,
      await hashedPixelHref(path.join(site, "dist/client")),
    );
  } finally {
    process.kill("SIGTERM");
    await process.exited;
  }
  assert.ok([0, 143].includes(await process.exited));
}

const appLog = path.join(temporary, "app-modules.log");
const cleanupLog = path.join(temporary, "cleanup.log");

/** Fails instead of hanging when a process doesn't exit. */
async function waitForExitCode(
  process: { exited: Promise<number> },
  ms = 10_000,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`process did not exit within ${ms}ms`)),
      ms,
    );
  });
  try {
    return await Promise.race([process.exited, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function startWorkers(
  script: string,
  port: number,
  env: Record<string, string> = {},
  stderr: "inherit" | "pipe" = "inherit",
) {
  // A relative --cwd must not be applied again by each worker.
  return Bun.spawn(["bun", "--cwd", "site", script], {
    cwd: temporary,
    env: {
      ...Bun.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      ASTRO_BUN_LOGGING: "disabled",
      FIXTURE_APP_LOG: appLog,
      ...env,
    },
    stdout: "inherit",
    stderr,
  });
}

/** Starts the fixture's supervisor script, running `script` as each worker. */
function startSupervisor(
  script: string,
  port: number,
  env: Record<string, string> = {},
  stderr: "inherit" | "pipe" = "inherit",
) {
  return startWorkers(
    "supervisor.ts",
    port,
    { FIXTURE_WORKER_SCRIPT: script, ...env },
    stderr,
  );
}

async function readStderr(process: {
  stderr: ReturnType<typeof startWorkers>["stderr"];
}) {
  const stderr = await new Response(
    process.stderr as ReadableStream<Uint8Array>,
  ).text();
  globalThis.process.stderr.write(stderr);
  return stderr;
}

async function waitForRefused(url: string) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      await fetch(url, { keepalive: false });
    } catch {
      return;
    }
    await Bun.sleep(50);
  }
  throw new Error(`${url} is still served`);
}

/** Workers evaluate the app's modules; the supervisor script must not. */
async function assertAppLoadsOnlyInWorkers(supervisorPid: number) {
  const loads = (await readFile(appLog, "utf8")).trim().split("\n");
  for (const module of ["fetch", "renderer"]) {
    const pids = loads
      .filter((line) => line.startsWith(`${module} `))
      .map((line) => line.split(" ")[1]);
    assert.ok(pids.length > 0, `no worker evaluated the app's ${module}`);
    assert.ok(
      !pids.includes(String(supervisorPid)),
      `the supervisor must not evaluate the app's ${module}`,
    );
  }
}

async function testWorkers(script: string, signal: NodeJS.Signals = "SIGTERM") {
  const port = await reservePort();
  const url = `http://127.0.0.1:${port}/api/worker`;
  await writeFile(appLog, "");
  let supervisor = startSupervisor(script, port);
  try {
    await waitFor(url);
    // Bun only balances reusePort connections on Linux.
    const expected = process.platform === "linux" ? ["0", "1"] : ["0"];
    const seen = new Set<string>();
    for (let attempt = 0; attempt < 200 && seen.size < expected.length;) {
      const response = await fetch(url, { keepalive: false });
      const body = (await response.json()) as {
        worker: string | null;
        setup: string | null;
      };
      assert.equal(
        body.setup,
        `${supervisor.pid} setup`,
        "setup in the supervisor script must run once, before the workers",
      );
      seen.add(String(body.worker));
      attempt += 1;
      await Bun.sleep(25);
    }
    assert.deepEqual(
      [...seen].toSorted(),
      expected,
      "workers did not all serve",
    );
    await assertAppLoadsOnlyInWorkers(supervisor.pid);

    // Headers arrive with the first chunk, once the handler is running.
    const response = await fetch(`http://127.0.0.1:${port}/api/slow`);
    assert.equal(response.status, 200);
    supervisor.kill(signal);
    assert.equal(await response.text(), "started finished");
    assert.equal(await supervisor.exited, 0);

    // Workers stop themselves when their supervisor is killed.
    supervisor = startSupervisor(script, port);
    await waitFor(url);
    supervisor.kill("SIGKILL");
    await supervisor.exited;
    await waitForRefused(url);
  } finally {
    supervisor.kill("SIGKILL");
    await supervisor.exited;
  }
}

async function testSingleProcessShutdown() {
  const port = await reservePort();
  const slow = `http://127.0.0.1:${port}/api/slow`;

  // As PID 1 in a container, a process without SIGTERM handlers ignores
  // `docker stop`; the server must drain in-flight requests and exit 0.
  let server = startWorkers("dist/server/entry.mjs", port);
  try {
    await waitFor(`http://127.0.0.1:${port}/api/worker`);
    const response = await fetch(slow);
    assert.equal(response.status, 200);
    server.kill("SIGTERM");
    assert.equal(await response.text(), "started finished");
    assert.equal(await waitForExitCode(server), 0);
  } finally {
    server.kill("SIGKILL");
    await server.exited;
  }

  // shutdownTimeout bounds the drain.
  server = startWorkers(
    "dist/server/entry.mjs",
    port,
    { ASTRO_BUN_SHUTDOWN_TIMEOUT: "0.1" },
    "pipe",
  );
  try {
    await waitFor(`http://127.0.0.1:${port}/api/worker`);
    const response = await fetch(slow);
    server.kill("SIGTERM");
    await response.text().catch(() => undefined);
    assert.equal(await waitForExitCode(server), 1);
    assert.match(await readStderr(server), /did not stop within 0\.1s/);
  } finally {
    server.kill("SIGKILL");
    await server.exited;
  }
}

async function testOrphanedDuringInit() {
  // Workers whose app is still initializing must stop when the supervisor
  // is killed, instead of serving the port with nobody supervising them.
  const port = await reservePort();
  await writeFile(appLog, "");
  const supervisor = startSupervisor("dist/server/entry.mjs", port, {
    FIXTURE_SLOW_INIT: "1",
    FIXTURE_SHUTDOWN_TIMEOUT: "0.1",
  });
  const workerPids = async () =>
    (await readFile(appLog, "utf8"))
      .trim()
      .split("\n")
      .filter((line) => line.startsWith("fetch "))
      .map((line) => Number(line.split(" ")[1]));
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
    } catch {
      return false;
    }
    // Without a reaper (e.g. Docker without --init), an exited worker stays a
    // zombie, which signal 0 still reaches.
    if (process.platform !== "linux") return true;
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      return stat.slice(stat.lastIndexOf(")") + 2)[0] !== "Z";
    } catch {
      return false;
    }
  };
  // Bun only balances reusePort connections on Linux, so only it runs two.
  const expected = process.platform === "linux" ? 2 : 1;
  let pids: number[] = [];
  try {
    for (let attempt = 0; attempt < 200 && pids.length < expected; attempt++) {
      await Bun.sleep(50);
      pids = await workerPids();
    }
    assert.equal(
      pids.length,
      expected,
      "not every worker started initializing the app",
    );
    supervisor.kill("SIGKILL");
    await supervisor.exited;
    // One parent check per second, then the 0.1 s deadline.
    for (let attempt = 0; attempt < 60 && pids.some(alive); attempt += 1) {
      await Bun.sleep(50);
    }
    assert.ok(
      !pids.some(alive),
      "workers must stop when the supervisor dies during app initialization",
    );
  } finally {
    supervisor.kill("SIGKILL");
    for (const pid of pids) if (alive(pid)) process.kill(pid, "SIGKILL");
  }
}

async function testSupervisorShutdownTimeout() {
  const port = await reservePort();
  const supervisor = startSupervisor(
    "dist/server/entry.mjs",
    port,
    { FIXTURE_SHUTDOWN_TIMEOUT: "0.1" },
    "pipe",
  );
  try {
    await waitFor(`http://127.0.0.1:${port}/api/worker`);
    const response = await fetch(`http://127.0.0.1:${port}/api/slow`);
    supervisor.kill("SIGTERM");
    await response.text().catch(() => undefined);
    await waitForExitCode(supervisor);
    assert.match(
      await readStderr(supervisor),
      /Workers did not stop within 0\.1s/,
    );
  } finally {
    supervisor.kill("SIGKILL");
    await supervisor.exited;
  }
}

async function testAppCleanupOnShutdown() {
  // The app's own SIGTERM handler must finish after HTTP requests drain, in
  // a single process and in supervised workers.
  const cases = [
    { workers: "1", env: {}, code: 0 },
    { workers: "2", env: {}, code: 0 },
    { workers: "1", env: { FIXTURE_CLEANUP_ONCE: "1" }, code: 0 },
    { workers: "2", env: { FIXTURE_CLEANUP_ONCE: "1" }, code: 0 },
    { workers: "1", env: { FIXTURE_CLEANUP_EXIT_CODE: "23" }, code: 23 },
  ];
  for (const { workers, env, code } of cases) {
    const label = `${workers} worker(s), ${JSON.stringify(env)}`;
    const port = await reservePort();
    await writeFile(cleanupLog, "");
    const processEnv = { FIXTURE_CLEANUP_LOG: cleanupLog, ...env };
    const server =
      workers === "1"
        ? startWorkers("dist/server/entry.mjs", port, processEnv)
        : startSupervisor("dist/server/entry.mjs", port, processEnv);
    try {
      await waitFor(`http://127.0.0.1:${port}/api/worker`);
      server.kill("SIGTERM");
      assert.equal(await waitForExitCode(server), code, label);
      assert.match(
        await readFile(cleanupLog, "utf8"),
        /cleaned up/,
        `the app's SIGTERM cleanup must finish: ${label}`,
      );
    } finally {
      server.kill("SIGKILL");
      await server.exited;
    }
  }
}

/** Records whether `url` ever answers until `process` exits. */
function watchServed(url: string, process: { exited: Promise<number> }) {
  let exited = false;
  void process.exited.then(() => (exited = true));
  return (async () => {
    while (!exited) {
      try {
        await (await fetch(url, { keepalive: false })).arrayBuffer();
        return true;
      } catch {
        await Bun.sleep(50);
      }
    }
    return false;
  })();
}

async function countLines(file: string, line: string) {
  return (await readFile(file, "utf8"))
    .split("\n")
    .filter((entry) => entry === line).length;
}

async function testSignalDuringStartup() {
  // SIGTERM after the app registered its own handler, but before the server
  // started: the app's cleanup must run and the process exit without ever
  // serving, as a single process and as supervised workers.
  for (const supervised of [false, true]) {
    const label = supervised ? "supervised workers" : "single process";
    const port = await reservePort();
    await writeFile(cleanupLog, "");
    const env = { FIXTURE_CLEANUP_LOG: cleanupLog, FIXTURE_SLOW_START: "2000" };
    const server = supervised
      ? startSupervisor("dist/server/entry.mjs", port, env)
      : startWorkers("dist/server/entry.mjs", port, env);
    try {
      // Bun only balances reusePort connections on Linux, so only it runs two.
      const expected = supervised && process.platform === "linux" ? 2 : 1;
      for (let attempt = 0; attempt < 200; attempt += 1) {
        if ((await countLines(cleanupLog, "registered")) >= expected) break;
        await Bun.sleep(25);
      }
      assert.equal(await countLines(cleanupLog, "registered"), expected, label);
      const served = watchServed(`http://127.0.0.1:${port}/api/worker`, server);
      server.kill("SIGTERM");
      assert.equal(await waitForExitCode(server), 0, label);
      assert.equal(
        await served,
        false,
        `the server must never serve: ${label}`,
      );
      assert.equal(
        await countLines(cleanupLog, "cleaned up"),
        expected,
        `the app's SIGTERM cleanup must finish during startup: ${label}`,
      );
    } finally {
      server.kill("SIGKILL");
      await server.exited;
    }
  }

  // A signal before the app registered any handler ends the process with the
  // signal's status at once, instead of waiting for the app to load. It must
  // not rely on the signal's default action, which PID 1 ignores.
  for (const [signal, code] of [
    ["SIGTERM", 143],
    ["SIGINT", 130],
  ] as const) {
    const port = await reservePort();
    await writeFile(appLog, "");
    const server = startWorkers("dist/server/entry.mjs", port, {
      FIXTURE_SLOW_INIT: "1",
    });
    try {
      for (let attempt = 0; attempt < 200; attempt += 1) {
        if ((await readFile(appLog, "utf8")).includes(`fetch ${server.pid}`)) {
          break;
        }
        await Bun.sleep(25);
      }
      assert.match(
        await readFile(appLog, "utf8"),
        new RegExp(`fetch ${server.pid}`),
        "the app did not start loading",
      );
      server.kill(signal);
      // The fixture's initialization takes 10 s.
      assert.equal(await waitForExitCode(server, 5_000), code, signal);
    } finally {
      server.kill("SIGKILL");
      await server.exited;
    }
  }
}

/**
 * Astro runs `GET` for a `HEAD` request and drops the body. An endpoint that
 * stops only on `request.signal` must stop then, and when a visitor leaves.
 */
async function assertEndpointsStop(
  baseUrl: string,
  requestPath = "/api/events",
) {
  const url = `${baseUrl}${requestPath}`;
  const open = async () => (await fetch(`${baseUrl}/api/events?open`)).json();

  const head = await fetch(url, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-type"), "text/event-stream");
  // Longer than the endpoint's interval: a timer left running throws.
  await Bun.sleep(200);
  assert.equal(await open(), 0, "an endpoint must stop after HEAD");

  const client = new AbortController();
  const response = await fetch(url, { signal: client.signal });
  assert.equal(response.status, 200);
  assert.equal(await open(), 1);
  client.abort();
  await Bun.sleep(200);
  assert.equal(await open(), 0, "an endpoint must stop when a visitor leaves");
}

/** Sends part of a form body, then closes the connection. */
async function leaveDuringBody(baseUrl: string) {
  const { host, hostname, port } = new URL(baseUrl);
  const closed = Promise.withResolvers<void>();
  const socket = await Bun.connect({
    hostname,
    port: Number(port),
    socket: {
      data() {},
      close: () => closed.resolve(),
    },
  });
  socket.write(
    [
      "POST /rejections/body HTTP/1.1",
      `Host: ${host}`,
      `Origin: ${baseUrl}`,
      "Content-Type: application/x-www-form-urlencoded",
      "Content-Length: 100",
      "",
      "name=1",
    ].join("\r\n"),
  );
  await Bun.sleep(100);
  socket.terminate();
  await closed.promise;
}

/**
 * A promise that a route leaves unhandled must not end the process: another
 * visitor's response in flight completes and the next request is answered.
 */
async function assertSurvivesRejections(baseUrl: string) {
  // Bun repeats a request that fails on a reused connection.
  const get = (route: string) =>
    fetch(`${baseUrl}${route}`, { keepalive: false });
  for (const [name, request] of [
    [
      "a rejection nobody awaits",
      async () => {
        const response = await get("/rejections/unawaited");
        assert.equal(response.status, 200);
        assert.equal(await response.text(), "answered");
      },
    ],
    [
      "two loads awaited in turn",
      async () => {
        const response = await get("/rejections/in-turn");
        await response.arrayBuffer();
        assert.equal(response.status, 500);
      },
    ],
    [
      "a promise in a template inside a layout that awaits",
      async () => {
        // This page fails: as a cut-off 200 or, on Bun 1.4.5, a reset.
        await get("/rejections/template")
          .then((response) => response.arrayBuffer())
          .catch(() => undefined);
      },
    ],
    [
      "a client that leaves while its body is read",
      () => leaveDuringBody(baseUrl),
    ],
  ] as const) {
    const other = await get("/api/slow");
    assert.equal(other.status, 200, name);
    await request();
    assert.equal(
      await other.text(),
      "started finished",
      `another visitor's response must complete after ${name}`,
    );
    const next = await get("/api/worker");
    assert.equal(next.status, 200, `the next request after ${name}`);
    await next.arrayBuffer();
  }
}

const REJECTION_LOG = /Unhandled promise rejection; the server keeps running/g;

function assertRejectionsLogged(stderr: string, rounds = 1) {
  assert.equal(
    stderr.match(REJECTION_LOG)?.length,
    4 * rounds,
    "every unhandled rejection must be logged once",
  );
  for (const reason of [
    "fixture: unawaited promise",
    "fixture: second load",
    "fixture: template promise",
    "The connection was closed",
  ]) {
    assert.ok(stderr.includes(reason), `the log must show "${reason}"`);
  }
}

/** Runs `check` against one server process, then stops it with SIGTERM. */
async function withRejectionServer(
  script: string,
  env: Record<string, string>,
  exitCode: number,
  check: (baseUrl: string) => Promise<void>,
) {
  const port = await reservePort();
  const server = startWorkers(script, port, env, "pipe");
  const stderr = readStderr(server);
  try {
    await waitFor(`http://127.0.0.1:${port}/api/worker`);
    await check(`http://127.0.0.1:${port}`);
    server.kill("SIGTERM");
    assert.equal(await waitForExitCode(server), exitCode);
  } finally {
    server.kill("SIGKILL");
    await server.exited;
  }
  return stderr;
}

async function testStandaloneRejections() {
  const entry = "dist/server/entry.mjs";
  // A rejection that was logged must not make a later clean stop a failure.
  assertRejectionsLogged(
    await withRejectionServer(entry, {}, 0, assertSurvivesRejections),
  );

  // The app's own listener decides, and the adapter adds nothing to it.
  let stderr = await withRejectionServer(
    entry,
    { FIXTURE_REJECTION_POLICY: "log" },
    0,
    assertSurvivesRejections,
  );
  assert.equal(stderr.match(/^app listener: /gm)?.length, 4);
  assert.doesNotMatch(stderr, REJECTION_LOG);
  stderr = await withRejectionServer(
    entry,
    { FIXTURE_REJECTION_POLICY: "rethrow" },
    1,
    async (baseUrl) => {
      await fetch(`${baseUrl}/rejections/unawaited`).catch(() => undefined);
      await waitForRefused(baseUrl);
    },
  );
  assert.match(stderr, /^app listener: fixture: unawaited promise$/m);

  // Cleanup that fails once requests are drained ends the process at once.
  await writeFile(cleanupLog, "");
  stderr = await withRejectionServer(
    entry,
    { FIXTURE_CLEANUP_LOG: cleanupLog, FIXTURE_CLEANUP_REJECTS: "1" },
    1,
    async (baseUrl) => {
      await (await fetch(`${baseUrl}/rejections/unawaited`)).arrayBuffer();
    },
  );
  assert.match(stderr, /fixture: cleanup failed/);

  // Two standalone builds in one process stop on the same signal: the one that
  // drains first must leave the other's requests protected.
  await cp(path.join(site, "dist"), path.join(site, "dist-sibling"), {
    recursive: true,
  });
  await writeFile(
    path.join(site, "two-standalone.ts"),
    `await import("./dist/server/entry.mjs");
process.env.PORT = process.env.SIBLING_PORT;
await import("./dist-sibling/server/entry.mjs");
`,
  );
  for (const busy of ["first", "sibling"]) {
    const siblingPort = await reservePort();
    let late: Promise<string> | undefined;
    stderr = await withRejectionServer(
      "two-standalone.ts",
      { SIBLING_PORT: String(siblingPort) },
      0,
      async (baseUrl) => {
        const siblingUrl = `http://127.0.0.1:${siblingPort}`;
        await (await waitFor(`${siblingUrl}/api/worker`)).arrayBuffer();
        const response = await fetch(
          `${busy === "first" ? baseUrl : siblingUrl}/rejections/late`,
        );
        late = response.text();
      },
    );
    assert.equal(
      await late,
      "started finished",
      `the ${busy} server's response must complete while the process stops`,
    );
    assert.equal(stderr.match(REJECTION_LOG)?.length, 1);
  }

  // More rejections than the exits the supervisor tolerates in a minute.
  stderr = await withRejectionServer(
    "supervisor.ts",
    { FIXTURE_WORKER_SCRIPT: entry },
    0,
    async (baseUrl) => {
      await Promise.all([
        assertSurvivesRejections(baseUrl),
        assertSurvivesRejections(baseUrl),
      ]);
    },
  );
  assertRejectionsLogged(stderr, 2);
  assert.doesNotMatch(stderr, /restarting|keep exiting/);
}

async function testMiddlewareRejections() {
  assertRejectionsLogged(
    await withRejectionServer(
      "custom-server.ts",
      {},
      0,
      assertSurvivesRejections,
    ),
  );

  // Two builds in one process each carry a copy of the adapter.
  await cp(path.join(site, "dist"), path.join(site, "dist-second"), {
    recursive: true,
  });
  await writeFile(
    path.join(site, "two-builds.ts"),
    `import { handler as first } from "./dist/server/entry.mjs";
import { handler as second } from "./dist-second/server/entry.mjs";

let requests = 0;
Bun.serve({
  hostname: process.env.HOST,
  port: Number(process.env.PORT),
  fetch: (request) => (requests++ % 2 ? second : first)(request),
});
process.on("SIGTERM", () => process.exit(0));
`,
  );
  assertRejectionsLogged(
    await withRejectionServer("two-builds.ts", {}, 0, assertSurvivesRejections),
  );

  // Until the first request, a rejection is a failed startup.
  await writeFile(
    path.join(site, "failing-server.ts"),
    `async function main() {
  await import("./dist/server/entry.mjs");
  throw new Error("fixture: startup failed");
}
void main();
`,
  );
  const failing = startWorkers("failing-server.ts", 0, {}, "pipe");
  const stderr = readStderr(failing);
  assert.equal(await waitForExitCode(failing), 1);
  assert.match(await stderr, /fixture: startup failed/);
}

async function testRejectRemovedTls() {
  const port = await reservePort();
  const server = Bun.spawn(["bun", "--cwd", "site", "dist/server/entry.mjs"], {
    cwd: temporary,
    env: {
      ...Bun.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      SERVER_CERT_PATH: "cert.pem",
    },
    stdout: "ignore",
    stderr: "pipe",
  });
  const timeout = setTimeout(() => server.kill("SIGKILL"), 10_000);
  const exitCode = await server.exited;
  clearTimeout(timeout);
  const stderr = await new Response(server.stderr).text();
  assert.notEqual(exitCode, 0);
  assert.match(stderr, /SERVER_CERT_PATH is set/);
}

async function testEntryTypes() {
  // A custom server imports the built entry directly; TypeScript must type it
  // from the declaration the adapter writes next to it, not infer `{}`.
  await writeFile(
    path.join(site, "entry-consumer.ts"),
    `import { handler, options } from "./dist/server/entry.mjs";

const port: number = options.port;
// @ts-expect-error \`options.port\` is a number.
const notPort: string = options.port;

Bun.serve({
  port,
  reusePort: options.reusePort ?? false,
  fetch: (request, server) =>
    handler(request, {
      clientAddress: server.requestIP(request)?.address,
      serverPort: server.port,
    }),
});

export { notPort };
`,
  );
  await writeFile(
    path.join(site, "tsconfig.entry.json"),
    JSON.stringify({
      compilerOptions: {
        module: "NodeNext",
        moduleResolution: "NodeNext",
        noEmit: true,
        skipLibCheck: true,
        strict: true,
        target: "ES2023",
        lib: ["ES2023", "DOM", "DOM.Iterable"],
        types: ["bun"],
      },
      files: ["entry-consumer.ts"],
    }),
  );
  await run(
    ["bunx", "tsc", "-p", path.join(site, "tsconfig.entry.json")],
    root,
  );
}

async function testMiddlewareWorkers() {
  await writeFile(
    path.join(site, "custom-server.ts"),
    `import { handler, options } from "./dist/server/entry.mjs";

const server = Bun.serve({
  hostname: process.env.HOST,
  port: Number(process.env.PORT),
  reusePort: options.reusePort,
  fetch: (request, server) =>
    handler(request, { clientAddress: server.requestIP(request)?.address }),
});
let stopping = false;
const shutdown = () => {
  if (stopping) return;
  stopping = true;
  void server.stop().then(() => process.exit(0));
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
`,
  );
  await testWorkers("custom-server.ts");
  await testWorkers("custom-server.ts", "SIGINT");

  // The custom server passes no serverPort and listens on PORT, like apps run
  // by portless or Fly, while Astro's server.port is 4321. Untrusted hosts
  // and image sources must still resolve to the port the server listens on.
  const port = await reservePort();
  const server = startWorkers("custom-server.ts", port);
  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    await waitFor(`${baseUrl}/api/worker`);
    await assertUntrustedHostIgnored(baseUrl);
    await assertImageIgnoresHost(
      baseUrl,
      await hashedPixelHref(path.join(site, "dist/client")),
    );
    const response = await fetch(`${baseUrl}/api/slow`);
    server.kill("SIGINT");
    assert.equal(await response.text(), "started finished");
    assert.equal(await waitForExitCode(server), 0);
  } finally {
    server.kill("SIGKILL");
    await server.exited;
  }
}

async function hashedPixelHref(clientDir: string) {
  const files = await readdir(path.join(clientDir, "_astro"));
  const pixel = files.find(
    (name) => name.startsWith("pixel.") && name.endsWith(".png"),
  );
  assert.ok(pixel, `hashed pixel asset missing in ${clientDir}`);
  return `/_astro/${pixel}`;
}

function assertPng(bytes: Uint8Array, width: number, height: number) {
  assert.ok(bytes.byteLength >= 24, "image response is too small");
  assert.deepEqual(
    [...bytes.subarray(0, 8)],
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    "image response is not a PNG",
  );
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(view.getUint32(16), width);
  assert.equal(view.getUint32(20), height);
}

async function assertImageLoads(baseUrl: string, href: string) {
  const url = new URL("/_image", baseUrl);
  url.searchParams.set("href", href);
  url.searchParams.set("w", "1");
  url.searchParams.set("h", "1");
  url.searchParams.set("f", "png");
  const response = await fetch(url);
  const body = new Uint8Array(await response.arrayBuffer());
  assert.equal(response.status, 200, `/_image returned ${response.status}`);
  assertPng(body, 1, 1);
}

/**
 * A source returned unchanged must arrive complete, although the server frees
 * its own copy at once and the visitor reads slowly.
 */
async function assertLargeSvgArrives(
  baseUrl: string,
  clientDir: string,
  endpoint = "/_image",
) {
  const paths = Array.from(
    { length: 450_000 },
    (_, index) => `<path d="M${index} 0"/>`,
  );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg">${paths.join("")}</svg>`;
  await writeFile(path.join(clientDir, "large.svg"), svg);
  const expected = Bun.hash(svg);

  const slowly = () =>
    new Promise<string>((resolve, reject) => {
      const chunks: Buffer[] = [];
      const socket = connect(Number(new URL(baseUrl).port), "127.0.0.1", () => {
        socket.write(
          `GET ${endpoint}?href=/large.svg&f=svg HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`,
        );
      });
      socket.once("data", () => {
        socket.pause();
        setTimeout(() => socket.resume(), 500);
      });
      socket.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      socket.on("error", reject);
      socket.on("end", () => {
        const response = Buffer.concat(chunks);
        resolve(response.toString("utf8", response.indexOf("\r\n\r\n") + 4));
      });
    });
  for (const body of await Promise.all([slowly(), slowly(), slowly()])) {
    assert.equal(body.length, svg.length, "a large SVG must arrive complete");
    assert.equal(Bun.hash(body), expected, "a large SVG must arrive unchanged");
  }
}

/** A valid image over the default size limit, for a build and for /_image. */
async function addLargeImage() {
  const pixel = await readFile(path.join(fixture, "src/assets/pixel.png"));
  const large = Buffer.concat([pixel, Buffer.alloc(11 * 1024 * 1024)]);
  await writeFile(path.join(site, "src/assets/large.png"), large);
  await writeFile(path.join(site, "public/large.png"), large);
  await writeFile(
    path.join(site, "src/pages/large.astro"),
    `---
import { Image } from "astro:assets";
import large from "../assets/large.png";
export const prerender = true;
---
<Image src={large} alt="" width={1} height={1} />
`,
  );
}

const NOT_IMAGES: Record<string, string> = {
  "manifest.webmanifest": '{"name":"fixture","icons":[]}',
  "style.css": "body{background:url('data:image/svg+xml,<svg width=\"1\"/>')}",
  "robots.txt": "User-agent: *",
  "sitemap.xml": '<?xml version="1.0"?><urlset></urlset>',
  "guide.pdf": "%PDF-1.7\n1 0 obj\n",
  "font.woff2": "wOF2\0\x01\0\0 font data",
  "clip.mp4": "\0\0\0\x14ftypisom\0\0\x02\0isom",
  "files.zip": "PK\x03\x04\x14\0\0\0\0\0",
  CNAME: "example.com",
  "empty.txt": "",
  "short.txt": "ok",
};

/** Public files that are not images, a damaged one, and one without a name. */
async function addNotImages() {
  const folder = path.join(site, "public");
  for (const [name, content] of Object.entries(NOT_IMAGES)) {
    await writeFile(path.join(folder, name), content);
  }
  await writeFile(path.join(folder, "damaged.png"), "not a PNG any more");
  await cp(
    path.join(fixture, "src/assets/pixel.png"),
    path.join(folder, "photo"),
  );
}

/** Only a real image is an image source, whatever its name is. */
async function assertOnlyImagesAreSources(
  baseUrl: string,
  { endpoint = "/_image", base = "" } = {},
) {
  const status = async (name: string, format: Record<string, string>) => {
    const href = `${base}/${name}`;
    const query = new URLSearchParams({ href, w: "1", h: "1", ...format });
    const response = await fetch(`${baseUrl}${base}${endpoint}?${query}`);
    const body = await response.text();
    if (!response.ok) {
      assert.equal(response.headers.get("cdn-cache-control"), null);
      assert.ok(!body.includes(name), "an error must not name the file");
    }
    return response.status;
  };
  for (const format of [{}, { f: "png" }] as Record<string, string>[]) {
    for (const name of Object.keys(NOT_IMAGES)) {
      const actual = await status(name, format);
      assert.equal(actual, 404, `${endpoint} answered ${actual} for ${name}`);
    }
    assert.equal(await status("photo", format), 200, "an image needs no name");
    assert.equal(await status("damaged.png", format), 500);
  }
  // Real images, but nothing the image service can do with them.
  for (const [name, options] of [
    ["logo.svg", { f: "webp" }],
    ["photo", { f: "bogus" }],
    ["photo", { f: "png", background: "bogus" }],
    ["photo", { f: "png", w: "-1" }],
    ["photo", { f: "png", h: "-1" }],
  ] as [string, Record<string, string>][]) {
    const actual = await status(name, options);
    const asked = `${name} as ${JSON.stringify(options)}`;
    assert.equal(actual, 400, `${endpoint} answered ${actual} for ${asked}`);
  }
  const remote = new URLSearchParams({
    href: "https://cdn.example.com/photo.png",
    w: "-1",
  });
  const refused = await fetch(`${baseUrl}${base}${endpoint}?${remote}`);
  assert.equal(refused.status, 400, "a negative size of a remote image");
  assert.equal(refused.headers.get("cache-control"), "no-store");
  for (const format of [{}, { f: "svg" }] as Record<string, string>[]) {
    assert.equal(await status("logo.svg", format), 200, "an SVG must load");
  }
}

/** The size limit is for images optimized at runtime, not during the build. */
async function assertImageSizeLimit(baseUrl: string) {
  const page = await (await fetch(`${baseUrl}/large`)).text();
  const src = /<img[^>]+src="([^"]+)"/.exec(page)?.[1];
  assert.match(src ?? "", /^\/_astro\//, "a build must optimize large images");
  const built = await fetch(`${baseUrl}${src}`);
  assert.equal(built.status, 200, "an image from the build must load");
  assert.ok((await built.arrayBuffer()).byteLength < 1024 * 1024);

  const { status, body } = await fetchImage(baseUrl, "/large.png", "png");
  assert.equal(status, 413, "/_image must refuse a source over the limit");
  assert.equal(body, "Image source too large");
  const original = await fetch(`${baseUrl}/large.png`);
  await original.arrayBuffer();
  assert.equal(original.status, 200, "the file itself must still be served");
}

async function rawRequest(
  port: number,
  requestPath: string,
  extraHeaders: Record<string, string> = {},
  host = "localhost",
  localAddress = "127.0.0.1",
  method = "GET",
) {
  return new Promise<{ status: number; head: string; body: string }>(
    (resolve, reject) => {
      let response = "";
      const headers = [
        `${method} ${requestPath} HTTP/1.1`,
        `Host: ${host}`,
        ...Object.entries(extraHeaders).map(
          ([name, value]) => `${name}: ${value}`,
        ),
        "Connection: close",
        "",
        "",
      ].join("\r\n");
      const socket = connect({ host: "127.0.0.1", port, localAddress }, () =>
        socket.write(headers),
      );
      socket.setEncoding("utf8");
      socket.on("data", (data) => {
        response += String(data);
      });
      socket.on("error", reject);
      socket.on("close", () => {
        const match = /^HTTP\/1\.[01] (\d{3})/.exec(response);
        if (!match?.[1]) {
          reject(
            new Error("Connection closed before an HTTP status was received"),
          );
          return;
        }
        const split = response.indexOf("\r\n\r\n");
        resolve({
          status: Number(match[1]),
          head: split === -1 ? response : response.slice(0, split),
          body: split === -1 ? "" : response.slice(split + 4),
        });
      });
    },
  );
}

async function assertImageIgnoresHost(
  baseUrl: string,
  href: string,
  endpoint = "/_image",
) {
  const hits: string[] = [];
  const record = (request: Request) => {
    hits.push(request.url);
    return new Response("internal", { status: 200 });
  };
  // The forged Host targets a host no fixture allowlists. The forwarded host
  // targets 127.0.0.1, which some fixtures allowlist, so Astro would apply it
  // if the adapter left the forwarded headers in place.
  const internal = Bun.serve({ hostname: "localhost", port: 0, fetch: record });
  const forwarded = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: record,
  });
  try {
    const query = new URLSearchParams({ href, w: "1", h: "1", f: "png" });
    const { status } = await rawRequest(
      Number(new URL(baseUrl).port),
      `${endpoint}?${query}`,
      {
        "X-Forwarded-Host": `127.0.0.1:${forwarded.port}`,
        "X-Forwarded-Proto": "https",
      },
      `localhost:${internal.port}`,
    );
    assert.deepEqual(
      hits,
      [],
      `${endpoint} must not fetch local images from the request Host`,
    );
    assert.equal(status, 200, `${endpoint} returned ${status}`);
  } finally {
    await Promise.all([internal.stop(true), forwarded.stop(true)]);
  }
}

/** Requests the image endpoint for `href` in `format`. */
async function fetchImage(
  baseUrl: string,
  href: string,
  format: string,
  { endpoint = "/_image", ...init }: RequestInit & { endpoint?: string } = {},
) {
  const query = new URLSearchParams({ href, w: "1", h: "1", f: format });
  const response = await fetch(`${baseUrl}${endpoint}?${query}`, init);
  return { status: response.status, body: await response.text() };
}

/**
 * Image responses are public and cached, so nothing a route renders for a
 * visitor may end up in one, whatever its path or type looks like. The files
 * the static handler refuses stay out too.
 */
async function assertPagesAreNotImageSources(baseUrl: string) {
  const headers = { cookie: "user=alice", "x-forwarded-for": "203.0.113.9" };
  for (const href of ["/account", "/api/account.svg"]) {
    const page = await fetch(`${baseUrl}${href}`, { headers });
    assert.match(await page.text(), /account of alice/);
  }
  for (const [href, format] of [
    ["/account", "svg"],
    ["/account", "png"],
    ["/api/account.svg", "svg"],
    ["/api/pixel.png", "png"],
    ["/.hidden.svg", "svg"],
    ["/%2ehidden.svg", "svg"],
    ["/_astro/..%2f.hidden.svg", "svg"],
  ] as const) {
    const { status, body } = await fetchImage(baseUrl, href, format, {
      headers,
    });
    assert.ok(
      status >= 400 && status < 500,
      `/_image must refuse ${href} as ${format}, got ${status}`,
    );
    assert.doesNotMatch(body, /account of|alice|<svg/);
  }
  const { status, body } = await fetchImage(baseUrl, "/logo.svg", "svg");
  assert.equal(status, 200, "a public SVG must still load");
  assert.match(body, /<title>logo/);

  // An on-demand image is allowed by its absolute URL, and rendered for nobody.
  await assertImageLoads(baseUrl, `${baseUrl}/api/pixel.png`);
  const remote = await fetchImage(
    baseUrl,
    `${baseUrl}/api/account.svg`,
    "svg",
    { headers },
  );
  assert.equal(remote.status, 200);
  assert.match(remote.body, /account of nobody/);
}

/** The image route is not an image source, and asking for it blocks nothing. */
async function assertImageRouteIsNotASource(baseUrl: string, href: string) {
  const source = `${"/_image?href=".repeat(100)}${href}`;
  const requests = Array.from({ length: 4 }, () =>
    fetch(`${baseUrl}${source}`, { signal: AbortSignal.timeout(5000) }).then(
      async (response) => {
        await response.arrayBuffer();
        return response.status;
      },
      (error: Error) => error.name,
    ),
  );
  await Bun.sleep(200);
  const image = await fetch(`${baseUrl}/_image?href=${href}&f=png`, {
    signal: AbortSignal.timeout(5000),
  }).then(
    async (response) => {
      await response.arrayBuffer();
      return response.status;
    },
    (error: Error) => error.name,
  );
  assert.equal(image, 200, "other images must keep loading");
  for (const status of await Promise.all(requests)) {
    assert.ok(
      typeof status === "number" && status >= 400 && status < 500,
      `the image route must be refused as a source, got ${status}`,
    );
  }
}

/**
 * An image request whose client left must not hold the outgoing requests that
 * images and the app's own fetch() calls need.
 */
async function assertImagesLeaveRequestsFree(baseUrl: string, href: string) {
  await fetch(`${baseUrl}${"/_image?href=".repeat(320)}${href}`, {
    signal: AbortSignal.timeout(1000),
  }).then(
    (response) => response.arrayBuffer(),
    () => undefined,
  );
  for (let round = 1; round <= 4; round += 1) {
    const results = await Promise.all(
      [`/_image?href=${href}&f=png`, "/api/service"].map((requestPath) =>
        fetch(`${baseUrl}${requestPath}`, {
          signal: AbortSignal.timeout(2000),
        }).then(
          async (response) => {
            await response.arrayBuffer();
            return response.status;
          },
          (error: Error) => error.name,
        ),
      ),
    );
    assert.deepEqual(
      results,
      [200, 200],
      `an image and a route that calls fetch() must answer, round ${round}`,
    );
    await Bun.sleep(600);
  }
}

/** An image host is asked only for its own images, with no other headers. */
async function assertImageHostRequests(baseUrl: string) {
  const headers = {
    authorization: "Bearer alice",
    cookie: "user=alice",
    "x-forwarded-for": "203.0.113.9",
  };
  serviceRequests.length = 0;
  const direct = await fetchImage(
    baseUrl,
    `${serviceUrl}/api/remote.png`,
    "png",
    { headers },
  );
  assert.equal(direct.status, 200);
  assert.equal(serviceRequests.length, 1);

  const moved = await fetchImage(baseUrl, "/api/moved.png", "png", { headers });
  assert.ok(
    moved.status >= 400 && moved.status < 500,
    `a local source that redirects elsewhere returned ${moved.status}`,
  );
  for (const request of serviceRequests) {
    for (const name of [...Object.keys(headers), "x-astro-bun-image-source"]) {
      assert.equal(
        request.headers.get(name),
        null,
        `${name} reached the image host`,
      );
    }
  }
}

async function rawStatus(port: number, requestPath: string) {
  return (await rawRequest(port, requestPath)).status;
}

async function assertCoolifyOrigin(baseUrl: string) {
  const port = Number(new URL(baseUrl).port);
  const { status, body } = await rawRequest(
    port,
    "/",
    { "X-Forwarded-Proto": "https" },
    "cringe-o-meter.com",
  );
  assert.equal(status, 200);
  assert.match(
    body,
    /data-origin="https:\/\/cringe-o-meter.com"/,
    "Coolify-shaped request must rebuild https://cringe-o-meter.com, not http://",
  );
}

/** An invalid X-Forwarded-For entry hides only the entries before it. */
async function assertForwardedAddress(baseUrl: string) {
  for (const [forwarded, address] of [
    ["x, 203.0.113.8", "203.0.113.8"],
    ["x, 2001:db8::8, ::1", "2001:db8::8"],
    ["203.0.113.8, x", "127.0.0.1"],
  ] as const) {
    const response = await fetch(`${baseUrl}/`, {
      headers: { "x-forwarded-for": forwarded },
    });
    assert.equal(response.status, 200);
    assert.equal(
      /data-address="([^"]*)"/.exec(await response.text())?.[1],
      address,
      `clientAddress for X-Forwarded-For: ${forwarded}`,
    );
  }
}

function canListenOnIPv6() {
  try {
    void Bun.serve({
      hostname: "::",
      port: 0,
      fetch: () => new Response(),
    }).stop(true);
    return true;
  } catch {
    return false;
  }
}

/** On `::`, Bun reports the trusted 127.0.0.1 as `::ffff:127.0.0.1`. */
async function testTrustedProxyOnIPv6Listener() {
  if (!canListenOnIPv6()) {
    console.log("Skipping the trusted proxy check on `::`: no IPv6.");
    return;
  }
  const runner = await startRunner(
    "standalone",
    "dist/server/entry.mjs",
    site,
    "::",
  );
  try {
    const { status, body } = await rawRequest(
      Number(new URL(runner.baseUrl).port),
      "/",
      { "X-Forwarded-For": "x, 203.0.113.8, ::ffff:127.0.0.1" },
    );
    assert.equal(status, 200);
    assert.match(body, /data-address="203\.0\.113\.8"/);
    if (process.platform === "linux") {
      // Another loopback address is not in trustedProxies.
      const untrusted = await rawRequest(
        Number(new URL(runner.baseUrl).port),
        "/",
        { "X-Forwarded-For": "203.0.113.8" },
        "localhost",
        "127.0.0.5",
      );
      assert.match(untrusted.body, /data-address="::ffff:127\.0\.0\.5"/);
    }
  } finally {
    await runner.stop();
  }
}

async function assertUntrustedHostIgnored(baseUrl: string) {
  const port = Number(new URL(baseUrl).port);
  const { status, body } = await rawRequest(port, "/", {}, "evil.example");
  assert.equal(status, 200);
  assert.match(
    body,
    new RegExp(`data-origin="http://localhost:${port}"`),
    "a Host outside security.allowedDomains must not control Astro.url",
  );
}

/**
 * GHSA-4rw4-h27f-gc2w, in @astrojs/node: a request target that is not a path
 * must not replace the host of Astro.url.
 */
async function assertRequestTargetKeepsHost(baseUrl: string) {
  const port = Number(new URL(baseUrl).port);
  for (const target of [
    "http://evil.example/",
    "munity:///",
    ".evil.example/",
    "@evil.example/",
    ":80@evil.example/",
  ]) {
    const { status, body } = await rawRequest(
      port,
      target,
      {},
      "cringe-o-meter.com",
    );
    if (status === 400) continue;
    assert.equal(status, 200, `request target ${target}`);
    assert.match(
      body,
      /data-origin="http:\/\/cringe-o-meter\.com"/,
      `request target ${target} changed the host of Astro.url`,
    );
  }
}

/**
 * GHSA-q4cm-4mx5-px2g, in @astrojs/node: with `staticHeaders`, a method the
 * Fetch API refuses must not stop the server.
 */
async function assertSurvivesForbiddenMethods(baseUrl: string) {
  const port = Number(new URL(baseUrl).port);
  for (const method of ["TRACE", "CONNECT"]) {
    for (const requestPath of ["/", "/static"]) {
      const { status } = await rawRequest(
        port,
        requestPath,
        {},
        "localhost",
        "127.0.0.1",
        method,
      );
      assert.ok(status < 500, `${method} ${requestPath} answered ${status}`);
    }
  }
  const response = await fetch(`${baseUrl}/static`);
  await response.arrayBuffer();
  assert.equal(response.status, 200, "the server must keep running");
}

async function assertPrerenderedRouting(baseUrl: string) {
  let response = await fetch(`${baseUrl}/data/unknown.json`);
  assert.equal(
    response.status,
    404,
    "unknown params of a prerendered endpoint must 404, not 500",
  );

  response = await fetch(`${baseUrl}/fallback/other`);
  assert.equal(response.status, 200);
  assert.match(
    await response.text(),
    /on-demand other/,
    "a prerendered dynamic route must not shadow an on-demand fallback",
  );
}

/**
 * GHSA-c335-jqf9-8wmc: a data URI written with an allowed host
 * (`data://cdn.example.com/,...`) must not pass `image.domains`, or /_image
 * reflects the attacker's SVG from the site's own origin.
 */
async function assertImageDataUriRefused(baseUrl: string) {
  const href =
    'data://cdn.example.com/,<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>';
  const query = new URLSearchParams({ href, f: "svg" });
  const response = await fetch(`${baseUrl}/_image?${query}`);
  const body = await response.text();
  assert.notEqual(
    response.status,
    200,
    `/_image served a data URI through image.domains: ${response.headers.get("content-type")}`,
  );
  assert.doesNotMatch(body, /onload/, "/_image reflected a data URI");
}

/**
 * GHSA-3285-4h5r-3q5x: middleware that refuses `admin.*` actions must see the
 * name of the action that runs, however the request path encodes it.
 */
async function assertActionNameNotDoubleDecoded(baseUrl: string) {
  const call = (actionPath: string) =>
    fetch(`${baseUrl}${actionPath}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: baseUrl },
      body: "{}",
    });

  let response = await call("/_actions/admin.ping");
  assert.equal(
    response.status,
    403,
    `middleware did not see the action: ${await response.text()}`,
  );
  for (const actionPath of [
    "/_actions/%2561dmin.ping",
    "/_actions/%25/_actions/%2561dmin.ping",
  ]) {
    response = await call(actionPath);
    const body = await response.text();
    assert.notEqual(
      response.status,
      200,
      `a double-encoded action name ran past middleware: ${actionPath}`,
    );
    assert.doesNotMatch(body, /admin pong/, `${actionPath} ran the action`);
  }
}

/**
 * GHSA-gpc7-gg9f-5q7r: middleware that refuses an action by its exact name
 * must see that name when the request adds a trailing slash. Needs a build
 * whose `trailingSlash` is not "never".
 */
async function assertActionNameWithoutSlash(baseUrl: string) {
  for (const [actionPath, expected] of [
    ["/_actions/purge", 403],
    ["/_actions/purge/", 403],
    ["/?_action=purge", 403],
    ["/?_action=purge/", 403],
    // Not refused, so the slash itself doesn't stop an action.
    ["/_actions/like/", 200],
  ] as const) {
    const response = await fetch(`${baseUrl}${actionPath}`, {
      method: "POST",
      headers: { origin: baseUrl },
      body: new FormData(),
    });
    await response.arrayBuffer();
    assert.equal(
      response.status,
      expected,
      `${actionPath} did not get the answer of its action's rule`,
    );
  }
}

/**
 * GHSA-v2f4-925c-4gpg: an action must not run when the last middleware turns
 * its request away with a `next()` rewrite.
 */
async function assertRewriteStopsAction(baseUrl: string) {
  const call = async (actionPath: string, body: BodyInit, cookie = "") => {
    const response = await fetch(`${baseUrl}${actionPath}`, {
      method: "POST",
      headers: {
        origin: baseUrl,
        cookie,
        ...(typeof body === "string"
          ? { "content-type": "application/json" }
          : {}),
      },
      body,
    });
    return { status: response.status, body: await response.text() };
  };
  const countRuns = async () => {
    const page = await (await fetch(`${baseUrl}/login`)).text();
    return Number(/data-runs="(\d+)"/.exec(page)?.[1]);
  };
  const before = await countRuns();
  assert.ok(Number.isInteger(before), "the login page must show the runs");

  for (const [actionPath, body] of [
    ["/_actions/members.leave", "{}"],
    ["/_actions/members.renew", new FormData()],
    ["/account?_action=members.renew", new FormData()],
  ] as const) {
    const visitor = await call(actionPath, body);
    assert.equal(
      await countRuns(),
      before,
      `${actionPath} ran its action after middleware rewrote the request`,
    );
    assert.equal(visitor.status, 200, actionPath);
    assert.match(visitor.body, /please log in/, actionPath);
    assert.match(visitor.body, /data-path="\/login"/, actionPath);
  }

  // Not turned away, so the same requests do run an action.
  for (const [index, [actionPath, body]] of (
    [
      ["/_actions/members.leave", "{}"],
      ["/account?_action=members.renew", new FormData()],
    ] as const
  ).entries()) {
    const member = await call(actionPath, body, "member=1");
    assert.equal(member.status, 200, actionPath);
    assert.equal(await countRuns(), before + index + 1, actionPath);
  }
}

/** An endpoint reached through a `next()` rewrite runs as its own route. */
async function assertRewrittenEndpoint(baseUrl: string) {
  const response = await fetch(`${baseUrl}/api/members/1`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    params: { id: "7" },
    request: "/api/visitors/7",
    routePattern: "/api/visitors/[id]",
    url: "/api/visitors/7",
  });
}

const defaultIslandPrefix = "/_server-islands/";

/**
 * A `server:defer` component: the page ships only the fallback and a request
 * for the island, and the island endpoint renders it from encrypted props.
 */
async function assertServerIsland(
  baseUrl: string,
  prefix = defaultIslandPrefix,
) {
  let response = await fetch(`${baseUrl}/island`);
  assert.equal(response.status, 200);
  const page = await response.text();
  assert.match(page, /island loading/, "the page must ship the fallback");
  assert.doesNotMatch(page, /island greets/, "the island rendered inline");
  const href = /<link rel="preload" as="fetch" href="([^"]+)"/.exec(page)?.[1];
  assert.ok(href, "the page must request its server island");
  const islandUrl = href.replace(/&(?:amp|#38);/g, "&");
  assert.ok(
    islandUrl.startsWith(prefix),
    `the island must load from ${prefix}, not ${islandUrl}`,
  );
  const islandPath = islandUrl.split("?")[0]!;
  const query = new URLSearchParams(islandUrl.split("?")[1]);
  const encrypted = {
    encryptedComponentExport: query.get("e"),
    encryptedProps: query.get("p"),
    encryptedSlots: query.get("s"),
  };
  assert.ok(encrypted.encryptedProps, "the island request carries props");
  assert.doesNotMatch(
    encrypted.encryptedProps,
    /bun|deferred/,
    "island props must be encrypted",
  );

  const rendered =
    /<p data-island="greeting" data-address="198\.51\.100\.20">\s*island greets bun with fast\+deferred\s*<\/p>/;
  response = await fetch(`${baseUrl}${islandUrl}`, {
    headers: { "x-forwarded-for": "198.51.100.20" },
  });
  let body = await response.text();
  assert.equal(response.status, 200, `${islandUrl}: ${body}`);
  assert.match(body, rendered);

  // Long props make Astro POST the same data instead.
  response = await fetch(`${baseUrl}${islandPath}`, {
    method: "POST",
    headers: { origin: baseUrl, "x-forwarded-for": "198.51.100.20" },
    body: JSON.stringify(encrypted),
  });
  body = await response.text();
  assert.equal(response.status, 200, `POST ${islandPath}: ${body}`);
  assert.match(body, rendered);

  query.set(
    "p",
    encrypted.encryptedProps.replace(/^./, (c) => (c === "A" ? "B" : "A")),
  );
  response = await fetch(`${baseUrl}${islandPath}?${query}`);
  body = await response.text();
  assert.notEqual(response.status, 200, "tampered island props rendered");
  assert.doesNotMatch(body, /island greets/);

  if (prefix !== defaultIslandPrefix) {
    response = await fetch(
      `${baseUrl}${islandUrl.replace(prefix, defaultIslandPrefix)}`,
    );
    await response.arrayBuffer();
    assert.equal(
      response.status,
      404,
      "the default island prefix must not answer once routePrefix moves it",
    );
  }
}

/** Links out of the client output, and an asset whose name needs encoding. */
async function addClientFiles() {
  const client = path.join(site, "dist/client");
  await symlink("../server/entry.mjs", path.join(client, "leak.mjs"));
  await symlink("../server/entry.mjs", path.join(client, "leak.svg"));
  await writeFile(path.join(client, "_astro/a b.js"), "export {};\n");
  await mkdir(path.join(client, "server"));
  await writeFile(path.join(client, "server/note.txt"), "note\n");
}

/**
 * Compiles the built server with Bun's documented Astro command and runs the
 * executable. The fixture is moved away meanwhile, so only the embedded files
 * can answer. Returns what the server logged as a warning or error.
 */
async function withCompiledServer(
  assets: readonly string[],
  check: (baseUrl: string) => Promise<void>,
  entry = "dist/server/entry.mjs",
) {
  const name = path.parse(entry).name;
  await run(
    [
      "bun",
      "compile",
      `./${entry}`,
      ...assets.flatMap((asset) => ["--asset", asset]),
    ],
    site,
  );
  const deployed = path.join(temporary, "compiled");
  const hidden = path.join(temporary, "hidden-site");
  await mkdir(deployed);
  await rename(path.join(site, name), path.join(deployed, name));
  await rename(site, hidden);
  const port = await reservePort();
  const server = Bun.spawn([path.join(deployed, name)], {
    cwd: deployed,
    env: { ...Bun.env, HOST: "127.0.0.1", PORT: String(port) },
    stdout: "pipe",
    stderr: "pipe",
  });
  // Warnings are logged to stdout.
  const output = Promise.all([
    readStderr(server),
    new Response(server.stdout).text(),
  ]);
  try {
    await waitFor(`http://127.0.0.1:${port}/api/worker`);
    await check(`http://127.0.0.1:${port}`);
    server.kill("SIGTERM");
    assert.equal(await waitForExitCode(server), 0);
  } finally {
    server.kill("SIGKILL");
    await server.exited;
    await rename(hidden, site);
    // The executable is about 100 MB.
    await rm(deployed, { recursive: true, force: true });
  }
  const [stderr, stdout] = await output;
  process.stdout.write(stdout);
  return stderr + stdout;
}

const MISSING_HEADERS_LOG = /_headers\.json is missing from/g;

/** Prerendered pages must not lose their CSP silently. */
async function testMissingHeadersWarning() {
  const entry = "dist/server/entry.mjs";
  const headers = path.join(site, "dist/_headers.json");
  const checkPage = async (baseUrl: string) => {
    const response = await fetch(`${baseUrl}/static`);
    assert.equal(response.status, 200);
    await response.arrayBuffer();
  };
  let stderr = await withRejectionServer(entry, {}, 0, checkPage);
  assert.doesNotMatch(stderr, MISSING_HEADERS_LOG);
  await rename(headers, `${headers}.away`);
  try {
    stderr = await withRejectionServer(entry, {}, 0, checkPage);
  } finally {
    await rename(`${headers}.away`, headers);
  }
  assert.equal(stderr.match(MISSING_HEADERS_LOG)?.length, 1);
}

/** Prerendered pages that get no CSP: each is the only one of its app. */
const pagesWithoutHeaders = {
  redirect: `---
export const prerender = true;
return Astro.redirect("/");
---
`,
  response: `---
export const prerender = true;
return new Response("own response");
---
`,
  "[slug]": `---
export const prerender = true;
export const getStaticPaths = () => [];
---
<p>no paths</p>
`,
};

/**
 * With CSP and `staticHeaders`, the build writes `_headers.json` even when no
 * page has headers, so the server never asks for a file that never existed.
 */
async function testEmptyHeadersFile() {
  const results = await Promise.allSettled(
    Object.entries(pagesWithoutHeaders).map(async ([name, page], index) => {
      const directory = path.join(temporary, `no-headers-${index}`);
      const pages = path.join(directory, "src/pages");
      await mkdir(pages, { recursive: true });
      await cp(
        path.join(root, "test/fixture-pages/astro.config.ts"),
        path.join(directory, "astro.config.ts"),
      );
      await writeFile(
        path.join(directory, "package.json"),
        JSON.stringify({ private: true, type: "module" }),
      );
      await writeFile(path.join(pages, "index.astro"), "<p>on demand</p>\n");
      await writeFile(path.join(pages, `${name}.astro`), page);
      await linkModules(path.join(directory, "node_modules"));
      const astro = path.join(site, "node_modules/astro/bin/astro.mjs");
      await run(["bun", astro, "build"], directory, {
        ADAPTER_MODE: "standalone",
        FIXTURE_TRAILING_SLASH: "ignore",
        FIXTURE_BUILD_FORMAT: "directory",
        FIXTURE_BASE: "",
      });
      const headers = path.join(directory, "dist/_headers.json");
      assert.ok(existsSync(headers), `${name}: _headers.json was not written`);
      assert.equal(await readFile(headers, "utf8"), "[]", name);

      const port = await reservePort();
      const server = Bun.spawn(["bun", "dist/server/entry.mjs"], {
        cwd: directory,
        env: { ...Bun.env, HOST: "127.0.0.1", PORT: String(port) },
        stdout: "inherit",
        stderr: "pipe",
      });
      const stderr = readStderr(server);
      try {
        await waitFor(`http://127.0.0.1:${port}/`);
        server.kill("SIGTERM");
        assert.equal(await waitForExitCode(server), 0);
      } finally {
        server.kill("SIGKILL");
        await server.exited;
      }
      assert.doesNotMatch(await stderr, /_headers\.json/, name);
    }),
  );
  // Thrown once every server has stopped.
  for (const result of results) {
    if (result.status === "rejected") throw result.reason;
  }
}

/** Without CSP the build writes no `_headers.json`, so one in there is the app's. */
async function testOwnHeadersFile() {
  const own = path.join(site, "public/_headers.json");
  const content = '{"from":"the app"}';
  await writeFile(own, content);
  await run(["bunx", "astro", "build"], site, {
    ADAPTER_MODE: "standalone",
    FIXTURE_CLIENT_DIR: "./",
    FIXTURE_SERVER_DIR: "../app-server",
    FIXTURE_NO_CSP: "1",
  });
  await rm(own);
  await withRejectionServer("app-server/entry.mjs", {}, 0, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/_headers.json`);
    assert.equal(response.status, 200, "the app's own _headers.json is public");
    assert.equal(await response.text(), content);
  });
}

/**
 * `build.client` and `build.server` can be anywhere as long as their files are
 * not mixed, but `_headers.json` is always at the top of the build output.
 */
async function testClientDirectories() {
  const assertPageHasPolicy = async (baseUrl: string) => {
    const response = await fetch(`${baseUrl}/static`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /prerendered fixture/);
    assert.ok(
      response.headers.get("content-security-policy"),
      "a prerendered page must keep its CSP with a custom build.client",
    );
  };
  const layouts: {
    client: string;
    server: string;
    /** Omitted when the layout can't be compiled. */
    assets?: string[];
    env?: Record<string, string>;
  }[] = [
    {
      client: "assets/client",
      server: "server",
      assets: ["dist/assets/client", "dist/_headers.json"],
    },
    { client: ".", server: "../app-server", assets: ["dist"] },
    {
      client: "app/client",
      server: "app",
      assets: ["dist/app/client", "dist/_headers.json"],
    },
    {
      client: "client",
      server: "server",
      assets: ["dist/client", "dist/_headers.json"],
      env: { FIXTURE_CHUNK_FOLDERS: "1" },
    },
    {
      client: "../out/client",
      server: "../out/server",
      assets: ["out/client", "dist/_headers.json"],
    },
    { client: "client", server: ".", env: { FIXTURE_LATE_DIRS: "1" } },
    {
      client: "client",
      server: "app",
      assets: ["dist/client", "dist/_headers.json"],
      env: { FIXTURE_LATE_DIRS: "1" },
    },
  ];
  for (const { client, server, assets, env } of layouts) {
    // Only a clean build shows what the build has to create itself.
    await rm(path.join(site, "dist"), { recursive: true, force: true });
    await run(["bunx", "astro", "build"], site, {
      ADAPTER_MODE: "standalone",
      FIXTURE_CLIENT_DIR: `./${client}/`,
      FIXTURE_SERVER_DIR: server,
      ...env,
    });
    const clientDir = path.join(site, "dist", client);
    const serverDir = path.join(site, "dist", server);
    const pixel = await hashedPixelHref(clientDir);
    await cp(path.join(clientDir, pixel), path.join(serverDir, "pixel.png"));
    await symlink(
      path.join(serverDir, "pixel.png"),
      path.join(clientDir, "linked.png"),
    );
    const serverFiles = (
      await readdir(serverDir, { recursive: true, withFileTypes: true })
    )
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .filter((file) => !file.startsWith(clientDir + path.sep));
    assert.ok(serverFiles.length > 5, `${server} must hold the server files`);
    if (env?.FIXTURE_CHUNK_FOLDERS)
      for (const folder of ["client", "server"])
        assert.ok(existsSync(path.join(serverDir, "chunks/lib", folder)));
    const outside = new Set(
      serverFiles
        .flatMap((file) => [
          path.relative(serverDir, file),
          path.relative(path.join(site, "dist"), file),
          path.basename(file),
        ])
        .filter((name) => !name.startsWith("..")),
    );
    outside.add("_headers.json");
    const check = async (baseUrl: string) => {
      await assertPageHasPolicy(baseUrl);
      await assertImageLoads(baseUrl, pixel);
      const names = ["linked.png", ...outside].flatMap((name) => [
        `/${name}`,
        `/${name}/`,
        `/%${name.charCodeAt(0).toString(16)}${name.slice(1)}`,
      ]);
      for (const name of names) {
        const response = await fetch(`${baseUrl}${name}`);
        await response.arrayBuffer();
        assert.equal(response.status, 404, `${name} is not a client file`);
        if (!name.endsWith(".png")) continue;
        const query = new URLSearchParams({ href: name, w: "1", h: "1" });
        const image = await fetch(`${baseUrl}/_image?${query}&f=png`);
        await image.arrayBuffer();
        assert.equal(image.status, 404, `${name} is not a client image`);
      }
    };
    const entry = path.relative(site, path.join(serverDir, "entry.mjs"));
    let stderr = await withRejectionServer(entry, {}, 0, check);
    assert.doesNotMatch(stderr, MISSING_HEADERS_LOG, client);
    if (!canCompile || !assets) continue;
    stderr = await withCompiledServer(assets, check, entry);
    assert.doesNotMatch(stderr, MISSING_HEADERS_LOG, client);
  }

  // A second copy of the adapter, as a shared config package can bring one.
  const adapter = "node_modules/@igloczek/astro-bun-adapter";
  await cp(path.join(site, adapter), path.join(site, "adapter-copy"), {
    recursive: true,
  });
  const config = await readFile(path.join(site, "astro.config.ts"), "utf8");
  await writeFile(
    path.join(site, "copy.config.ts"),
    config.replace(
      '"@igloczek/astro-bun-adapter"',
      '"./adapter-copy/dist/index.js"',
    ),
  );
  const same = /build\.client and build\.server are the same directory/;
  const inside = /The build\.server directory is inside build\.client/;
  const written = /server file "chunks\/.*" was written inside build\.client/;
  const mixed = [
    [".", ".", same],
    ["app", "app", same],
    [".", "server", inside],
    [".", "chunks", inside],
    ["client", "client/app", inside],
    ["Client", "client/app", inside],
    ["App", "app", /differ only in letter case/],
    ["chunks", ".", written],
    ["app/chunks", "app", written],
  ] as const;
  for (const [client, server, message] of mixed) {
    await Promise.all(
      [
        ["standalone", "astro.config.ts"],
        ["middleware", "astro.config.ts"],
        ["standalone", "copy.config.ts"],
      ].map(async ([mode, configFile], index) => {
        const build = Bun.spawn(
          ["bunx", "astro", "build", "--config", configFile!],
          {
            cwd: site,
            env: {
              ...Bun.env,
              ADAPTER_MODE: mode,
              FIXTURE_OUT_DIR: `mixed-${index}`,
              FIXTURE_CLIENT_DIR: `./${client}/`,
              FIXTURE_SERVER_DIR: server,
            },
            stdout: "pipe",
            stderr: "pipe",
          },
        );
        const output = await Promise.all([
          new Response(build.stdout).text(),
          new Response(build.stderr).text(),
        ]);
        const layout = `${client} and ${server}, ${mode}, ${configFile}`;
        assert.notEqual(await build.exited, 0, `${layout} must not build`);
        assert.match(output.join(""), message, layout);
      }),
    );
  }
}

/** A client file with code is never an image source. */
async function assertCodeIsNotAnImage(baseUrl: string) {
  for (const source of ["/_astro/a b.js", "/_astro/a b.js?x.svg?y"]) {
    for (const format of ["png", "svg"]) {
      const query = new URLSearchParams({ href: source, w: "1", h: "1" });
      const response = await fetch(`${baseUrl}/_image?${query}&f=${format}`);
      await response.arrayBuffer();
      // Astro itself refuses a source that isn't an SVG as SVG with a 403.
      assert.ok(
        [403, 404].includes(response.status),
        `${source} as ${format} must be refused, got ${response.status}`,
      );
    }
  }
}

/** The README's supervisor and workers in one executable. */
async function testCompiledSupervisor() {
  if (!canCompile) return;
  await writeFile(
    path.join(site, "single.ts"),
    `import { supervise } from "@igloczek/astro-bun-adapter/supervisor";

if (process.argv[2] === "worker") {
  await import("./dist/server/entry.mjs");
} else {
  await supervise({ command: [process.execPath, "worker"], workers: 2 });
}
`,
  );
  const pixelHref = await hashedPixelHref(path.join(site, "dist/client"));
  const output = await withCompiledServer(
    ["dist/client"],
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/range.txt`);
      assert.equal(response.status, 200, "a public file must be served");
      await response.arrayBuffer();
      await assertImageLoads(baseUrl, pixelHref);

      const workerPid = async () => {
        const worker = await fetch(`${baseUrl}/api/worker`, {
          keepalive: false,
        });
        return ((await worker.json()) as { pid: number }).pid;
      };
      const crashed = await workerPid();
      process.kill(crashed, "SIGKILL");
      // Bun only balances reusePort connections on Linux, so only it runs two.
      const expected = process.platform === "linux" ? 2 : 1;
      const pids = new Set<number>();
      for (let attempt = 0; attempt < 200 && pids.size < expected; attempt++) {
        await Bun.sleep(50);
        // Nothing listens until the only worker is replaced.
        const pid = await workerPid().catch(() => crashed);
        if (pid !== crashed) pids.add(pid);
      }
      assert.equal(pids.size, expected, "the crashed worker must be replaced");
    },
    "single.ts",
  );
  assert.equal(output.match(/exited with SIGKILL; restarting/g)?.length, 1);
}

/** Executables that Bun lays out without a server directory. */
async function testUnsupportedExecutables() {
  const entry = "./dist/server/entry.mjs";
  const asset = ["--asset", "dist/client"];
  const commands = [
    ["build", "--compile", entry, ...asset],
    ...(canCompile
      ? [
          ["compile", "--no-aot", entry, ...asset],
          ["compile", entry],
        ]
      : []),
  ];
  const deployed = path.join(temporary, "unsupported");
  await mkdir(deployed);
  try {
    await Promise.all(
      commands.map(async (command, index) => {
        const executable = path.join(deployed, `server-${index}`);
        await run(["bun", ...command, "--outfile", executable], site);
        const server = Bun.spawn([executable], {
          cwd: deployed,
          env: { ...Bun.env, HOST: "127.0.0.1", PORT: "0" },
          stdout: "ignore",
          stderr: "pipe",
        });
        const stderr = readStderr(server);
        const label = `bun ${command.join(" ")}`;
        try {
          assert.equal(await waitForExitCode(server), 1, label);
        } finally {
          server.kill("SIGKILL");
          await server.exited;
        }
        assert.match(
          await stderr,
          /In an executable.*`bun compile \.\/dist\/server\/entry\.mjs --asset dist\/client`/,
          label,
        );
      }),
    );
  } finally {
    // Each executable is 100 to 160 MB.
    await rm(deployed, { recursive: true, force: true });
  }
}

async function testCompiledServer() {
  if (!canCompile) {
    console.log(
      `Skipping the compiled server check: Bun ${Bun.version} has no "bun compile" command.`,
    );
    return;
  }
  const pixelHref = await hashedPixelHref(path.join(site, "dist/client"));
  let output = await withCompiledServer(["dist/client"], async (baseUrl) => {
    let response = await fetch(`${baseUrl}/range.txt`);
    assert.equal(response.status, 200, "a public file must be served");
    assert.match(await response.text(), /^0123456789/);
    response = await fetch(`${baseUrl}/server/note.txt`);
    assert.equal(response.status, 200, "a public folder can have any name");
    assert.equal(await response.text(), "note\n");
    for (const page of ["/static", "/static/index.html"]) {
      response = await fetch(`${baseUrl}${page}`);
      assert.equal(response.status, 200, `${page} must be served`);
      assert.match(await response.text(), /prerendered fixture/);
    }
    await assertImageLoads(baseUrl, pixelHref);
    await assertImageLoads(baseUrl, "/my pixel.png");
    await assertCodeIsNotAnImage(baseUrl);
    await assertOnlyImagesAreSources(baseUrl);

    await assertEncodedStaticNames(Number(new URL(baseUrl).port));
    await assertPagesAreNotImageSources(baseUrl);
    // Bun leaves symlinks out of the executable; testStandalone covers real ones.
    await assertImageSymlinkContained(baseUrl, "/leak.svg");
    for (const refused of ["/leak.mjs", "/leak.svg", "/.secret"]) {
      response = await fetch(`${baseUrl}${refused}`);
      await response.arrayBuffer();
      assert.equal(response.status, 404, `${refused} must be refused`);
    }
  });

  // `staticHeaders` are in a file next to the client output, which the
  // documented command does not embed.
  assert.equal(
    output.match(MISSING_HEADERS_LOG)?.length,
    1,
    "the executable must log once that _headers.json is missing",
  );
  assert.match(output, /with `--asset dist\/_headers\.json`/);
  for (const [once, reason] of [
    [
      /"robots\.txt" in the client output was requested/g,
      "a file that is not an image",
    ],
    [/"damaged\.png" in the client output is not an image/g, "a damaged image"],
    [/"logo\.svg" in the client output is an SVG/g, "a refused SVG conversion"],
    [/"photo" in the client output was requested with a format/g, "a format"],
  ] as const) {
    assert.equal(
      output.match(once)?.length,
      1,
      `${reason} must be logged once`,
    );
  }
  output = await withCompiledServer(
    ["dist/client", "dist/_headers.json"],
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/static`);
      assert.equal(response.status, 200);
      await response.arrayBuffer();
      assert.ok(response.headers.get("content-security-policy"));
    },
  );
  assert.doesNotMatch(output, MISSING_HEADERS_LOG);
}

async function testStandalone() {
  const built = path.join(site, "dist");
  await testPreview();
  await testWorkers("dist/server/entry.mjs");
  await testSingleProcessShutdown();
  await testSupervisorShutdownTimeout();
  await testOrphanedDuringInit();
  await testAppCleanupOnShutdown();
  await testSignalDuringStartup();
  await testStandaloneRejections();
  await testRejectRemovedTls();
  await testTrustedProxyOnIPv6Listener();

  const relocated = path.join(site, "relocated-dist");
  await rename(built, relocated);
  const runner = await startRunner(
    "standalone",
    "relocated-dist/server/entry.mjs",
  );
  try {
    let response = await fetch(`${runner.baseUrl}/`, {
      headers: {
        "x-forwarded-for": "203.0.113.8",
        "x-forwarded-proto": "https",
      },
    });
    assert.equal(response.status, 200);
    const home = await response.text();
    assert.match(home, /data-address="203\.0\.113\.8"/);
    assert.match(home, /data-origin="https:\/\/127\.0\.0\.1:\d+"/);
    await assertCoolifyOrigin(runner.baseUrl);
    await assertUntrustedHostIgnored(runner.baseUrl);
    await assertRequestTargetKeepsHost(runner.baseUrl);
    await assertForwardedAddress(runner.baseUrl);
    await assertPrerenderedRouting(runner.baseUrl);
    const pixelHref = await hashedPixelHref(
      path.join(site, "relocated-dist/client"),
    );
    await assertImageLoads(runner.baseUrl, pixelHref);
    await assertImageLoads(runner.baseUrl, "/my pixel.png");
    await assertImageIgnoresHost(runner.baseUrl, pixelHref);
    await assertPagesAreNotImageSources(runner.baseUrl);
    await assertImageRouteIsNotASource(runner.baseUrl, pixelHref);
    await assertImagesLeaveRequestsFree(runner.baseUrl, pixelHref);
    await assertImageHostRequests(runner.baseUrl);
    await assertImageSymlinkContained(runner.baseUrl, "/leak.svg");
    await assertImageCaseVariantContained(runner.baseUrl, relocated);
    await assertImageDataUriRefused(runner.baseUrl);
    await assertImageSizeLimit(runner.baseUrl);
    await assertOnlyImagesAreSources(runner.baseUrl);
    await assertLargeSvgArrives(runner.baseUrl, path.join(relocated, "client"));
    await assertActionNameNotDoubleDecoded(runner.baseUrl);
    await assertServerIsland(runner.baseUrl);
    await assertRewriteStopsAction(runner.baseUrl);
    await assertRewrittenEndpoint(runner.baseUrl);
    await assertEndpointsStop(runner.baseUrl);
    // Reached through a rewrite, which rebuilds the request.
    await assertEndpointsStop(runner.baseUrl, "/api/members/events");

    response = await fetch(`${runner.baseUrl}/session`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), />bun<\/body>/);
    await assertSessionSurvivesParallelRequests(runner.baseUrl);

    response = await fetch(`${runner.baseUrl}/static`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /prerendered fixture/);
    assert.ok(response.headers.get("content-security-policy"));

    // The file a prerendered page was written to is the same page.
    response = await fetch(`${runner.baseUrl}/static/index.html`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /prerendered fixture/);
    assert.ok(
      response.headers.get("content-security-policy"),
      "a direct request for a prerendered .html file must get its page's headers",
    );

    // An on-demand catch-all matches this path too, but the file is served.
    response = await fetch(`${runner.baseUrl}/fallback/built/index.html`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /prerendered built/);
    assert.ok(
      response.headers.get("content-security-policy"),
      "a prerendered .html file an on-demand route also matches must get its page's headers",
    );

    response = await fetch(`${runner.baseUrl}/server/note.txt`);
    assert.equal(response.status, 200, "a public folder can have any name");
    assert.equal(await response.text(), "note\n");

    response = await fetch(`${runner.baseUrl}/range.txt`, { method: "HEAD" });
    assert.equal(response.status, 200);
    assert.ok(Number(response.headers.get("content-length")) > 0);

    response = await fetch(`${runner.baseUrl}/range.txt`);
    const etag = response.headers.get("etag");
    assert.equal(response.status, 200);
    assert.ok(etag);
    assert.match(await response.text(), /^0123456789/);

    response = await fetch(`${runner.baseUrl}/range.txt`, {
      headers: { "if-none-match": etag },
    });
    assert.equal(response.status, 304);

    response = await fetch(`${runner.baseUrl}/range.txt`, {
      headers: { "if-none-match": etag.replace(/^W\//, "") },
    });
    assert.equal(response.status, 304);

    response = await fetch(`${runner.baseUrl}/range.txt`, {
      headers: {
        "if-none-match": 'W/"stale"',
        "if-modified-since": new Date(Date.now() + 60_000).toUTCString(),
      },
    });
    assert.equal(response.status, 200);

    response = await fetch(`${runner.baseUrl}/range.txt`, {
      headers: { range: "bytes=0-3" },
    });
    assert.equal(response.status, 206);
    assert.equal(await response.text(), "0123");

    response = await fetch(`${runner.baseUrl}/range.txt`, {
      headers: { range: "bytes=-4" },
    });
    assert.equal(response.status, 206);
    assert.equal((await response.text()).length, 4);

    response = await fetch(`${runner.baseUrl}/range.txt`, {
      headers: { range: "bytes=999999-" },
    });
    assert.equal(response.status, 416);

    response = await fetch(`${runner.baseUrl}/range.txt`, {
      headers: { range: "bytes=0-1,3-4" },
    });
    assert.equal(response.status, 200);

    response = await fetch(`${runner.baseUrl}/range.txt`, {
      headers: { range: "bytes=0-3", "if-range": '"different"' },
    });
    assert.equal(response.status, 200);

    response = await fetch(`${runner.baseUrl}/range.txt`, { method: "POST" });
    assert.notEqual(
      await response.text(),
      "0123456789abcdefghijklmnopqrstuvwxyz\n",
    );

    assert.notEqual((await fetch(`${runner.baseUrl}/.secret`)).status, 200);
    assert.equal(
      (await fetch(`${runner.baseUrl}/.well-known/security.txt`)).status,
      200,
    );
    assert.notEqual((await fetch(`${runner.baseUrl}/leak.mjs`)).status, 200);

    const port = Number(new URL(runner.baseUrl).port);
    assert.notEqual(await rawStatus(port, "/%2e%2e%2fserver/entry.mjs"), 200);
    await assertEncodedStaticNames(port);
    await assertEncodedPrerenderedHeaders(port);
    await assertErrorPageHeaders(runner.baseUrl);
    await assertAssetCacheHeaders(runner.baseUrl, pixelHref);
    await assertSurvivesForbiddenMethods(runner.baseUrl);

    // trailingSlash "never" drops the slash of a directory, but "//static/"
    // must not become "Location: //static", which browsers read as a host.
    const { head } = await rawRequest(port, "//static/");
    assert.doesNotMatch(
      head,
      /^location:\s*[/\\]{2}/im,
      "a scheme-relative path must not be echoed into Location",
    );
  } finally {
    await runner.stop();
  }
}

/**
 * Files whose names need percent-encoding are served by their decoded name,
 * and encoded traversal or dotfile forms never are, nor marked immutable.
 */
async function assertEncodedStaticNames(port: number) {
  for (const [requestPath, body] of [
    ["/my%20file.txt", "a public file with a space\n"],
    ["/zdj%C4%99cie.txt", "a public file with a non-ASCII name\n"],
    ["/_astro/a%20b.js", "export {};\n"],
  ] as const) {
    const response = await rawRequest(port, requestPath);
    assert.equal(response.status, 200, `${requestPath} must be served`);
    assert.equal(response.body, body);
  }
  const asset = await rawRequest(port, "/_astro/a%20b.js");
  assert.match(asset.head, /^cache-control:.*immutable/im);

  for (const requestPath of [
    "/%2e%2e/server/entry.mjs",
    "/.%2e/server/entry.mjs",
    "/_astro/..%2f..%2fserver/entry.mjs",
    "/_astro/%2e%2e/%2e%2e/server/entry.mjs",
    "/..%2fserver/entry.mjs",
    "/%2f.secret",
    "/%2Esecret",
    "/_astro/..%2f.secret",
    "/_astro/%2e%2e/.secret",
    "/_astro/..%5c.secret",
    "/_astro/a%20b.js%00",
  ]) {
    const { status, head } = await rawRequest(port, requestPath);
    assert.notEqual(status, 200, `${requestPath} must not be served`);
    assert.doesNotMatch(
      head,
      /^cache-control:.*immutable/im,
      `${requestPath} must not be marked immutable`,
    );
  }
}

/** Every answer about a hashed asset is immutable, except an error. */
async function assertAssetCacheHeaders(baseUrl: string, href: string) {
  const etag = (
    await fetch(`${baseUrl}${href}`, { method: "HEAD" })
  ).headers.get("etag");
  assert.ok(etag);
  for (const [init, status, expected] of [
    [{ method: "HEAD" }, 200, "public, max-age=31536000, immutable"],
    [
      { headers: { "if-none-match": etag } },
      304,
      "public, max-age=31536000, immutable",
    ],
    [{ headers: { range: "bytes=999999-" } }, 416, null],
  ] as const) {
    const response = await fetch(`${baseUrl}${href}`, init);
    await response.arrayBuffer();
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), expected, `${status}`);
  }
}

/**
 * Every spelling of a prerendered page's URL, encoded or not, its directory
 * or its index.html, is the same page with the same static headers.
 */
async function assertEncodedPrerenderedHeaders(port: number) {
  for (const [canonical, body, variants] of [
    [
      "/static",
      /prerendered fixture/,
      [
        "/static/index.html",
        "/st%61tic",
        "/%73tatic",
        "/st%61tic/index.html",
        "/static/ind%65x.html",
      ],
    ],
    [
      "/zdj%C4%99cie",
      /prerendered non-ASCII/,
      [
        "/zdj%c4%99cie",
        "/zdj%C4%99cie/index.html",
        "/zdj%C4%99cie/ind%65x.html",
      ],
    ],
    [
      "/fallback/built",
      /prerendered built/,
      [
        "/fallback/built/index.html",
        "/fallback/%62uilt",
        "/fallback/%62uilt/index.html",
      ],
    ],
  ] as const) {
    const expected = await rawRequest(port, canonical);
    assert.equal(expected.status, 200, `${canonical} must be served`);
    assert.match(expected.body, body);
    const csp = /^content-security-policy:\s*(.+)$/im.exec(expected.head)?.[1];
    assert.ok(csp, `${canonical} must get its page's headers`);
    for (const variant of variants) {
      const response = await rawRequest(port, variant);
      assert.equal(response.status, 200, `${variant} must be served`);
      assert.match(response.body, body);
      assert.equal(
        /^content-security-policy:\s*(.+)$/im.exec(response.head)?.[1],
        csp,
        `${variant} must get the same headers as ${canonical}`,
      );
    }
  }
}

/**
 * With `staticHeaders`, a prerendered error page's CSP is only in
 * `_headers.json`: it must reach the paths the page is served for.
 */
async function assertErrorPageHeaders(baseUrl: string) {
  for (const [requestPath, status, body, source] of [
    ["/no/such/page", 404, /not found page/, "https://not-found.example.com"],
    [
      "/data/unknown.json",
      404,
      /not found page/,
      "https://not-found.example.com",
    ],
    ["/missing", 404, /not found page/, "https://not-found.example.com"],
    ["/boom", 500, /server error page/, "https://server-error.example.com"],
  ] as const) {
    const response = await fetch(`${baseUrl}${requestPath}`);
    assert.equal(response.status, status, requestPath);
    assert.match(await response.text(), body, requestPath);
    const csp = response.headers.get("content-security-policy") ?? "";
    assert.ok(
      csp.includes(source),
      `${requestPath} must get the CSP of the prerendered ${status} page, got "${csp}"`,
    );
  }

  const response = await fetch(`${baseUrl}/fallback/other`);
  assert.equal(response.status, 200);
  await response.arrayBuffer();
  assert.doesNotMatch(
    response.headers.get("content-security-policy") ?? "",
    /not-found\.example\.com/,
    "an on-demand page must not get the error page's CSP",
  );
}

async function testErrorPageDirectories() {
  for (const status of [404, 500]) {
    assert.ok(
      existsSync(path.join(site, `dist/client/${status}/index.html`)),
      `the build must write ${status}/index.html`,
    );
  }
  const runner = await startRunner("standalone", "dist/server/entry.mjs");
  try {
    await assertErrorPageHeaders(runner.baseUrl);
  } finally {
    await runner.stop();
  }
}

/** Files under `directory` whose contents include `needle`. */
async function filesContaining(directory: string, needle: string) {
  const entries = await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => readFileSync(file, "utf8").includes(needle));
}

/** A node_modules directory of links to the fixture's installed packages. */
async function linkModules(modules: string) {
  await mkdir(modules, { recursive: true });
  for (const entry of await readdir(path.join(site, "node_modules"))) {
    if (entry.startsWith(".")) continue;
    await symlink(
      path.join(site, "node_modules", entry),
      path.join(modules, entry),
    );
  }
}

// Astro's portable build output: build in one directory, run `dist/` from
// another with its own node_modules next to it, as a CI artifact or a Docker
// stage copy does. Nothing may still point at the build directory.
async function testPortableOutput() {
  const deployed = path.join(temporary, "deployed");
  const modules = path.join(deployed, "node_modules");
  await linkModules(modules);
  await rename(path.join(site, "relocated-dist"), path.join(deployed, "dist"));

  // Astro keeps source paths as metadata (`$$file`); what the server reads
  // at runtime, the output directories and the session store, must not be
  // build-machine paths.
  for (const buildPath of ["dist/client", "node_modules"]) {
    assert.deepEqual(
      await filesContaining(
        path.join(deployed, "dist/server"),
        path.join(site, buildPath),
      ),
      [],
      `the server build must not embed the build path of ${buildPath}`,
    );
  }

  const buildSessions = path.join(site, "node_modules/.astro/sessions");
  await rm(buildSessions, { recursive: true, force: true });
  const runner = await startRunner(
    "standalone",
    "dist/server/entry.mjs",
    deployed,
  );
  try {
    let response = await fetch(`${runner.baseUrl}/session`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), />bun<\/body>/);
    assert.ok(
      existsSync(path.join(modules, ".astro/sessions")),
      "sessions must be stored next to the deployed output",
    );
    assert.ok(
      !existsSync(buildSessions),
      "sessions must not be stored in the build directory",
    );

    response = await fetch(`${runner.baseUrl}/static`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /prerendered fixture/);
    assert.ok(response.headers.get("content-security-policy"));
  } finally {
    await runner.stop();
  }
}

/**
 * Parallel requests of one visitor, writing values of different lengths, must
 * not damage the session file: Astro deletes a session it can't parse.
 */
async function assertSessionSurvivesParallelRequests(baseUrl: string) {
  const request = async (query: string, cookie = "") => {
    const response = await fetch(`${baseUrl}/api/session${query}`, {
      headers: { cookie },
    });
    assert.equal(response.status, 200, "a request lost its session");
    assert.deepEqual(await response.json(), { user: "ada" });
    return response.headers.get("set-cookie")?.split(";", 1)[0] ?? "";
  };
  const visit = async () => {
    const cookie = await request("?login&size=6000");
    for (const [first, second] of [
      [200, 3000],
      [5000, 100],
      [150, 187],
    ]) {
      await Promise.all([
        request(`?size=${first}`, cookie),
        request("", cookie),
        request(`?size=${second}`, cookie),
        request("", cookie),
      ]);
      await request("", cookie);
    }
  };
  for (let round = 0; round < 40; round++) {
    await Promise.all(Array.from({ length: 5 }, visit));
  }
}

async function assertImageSymlinkContained(baseUrl: string, href: string) {
  const query = new URLSearchParams({ href, w: "1", h: "1", f: "svg" });
  const response = await fetch(`${baseUrl}/_image?${query}`);
  const body = await response.text();
  assert.notEqual(response.status, 200, "/_image followed a symlink out");
  assert.doesNotMatch(body, /startServer/, "/_image leaked server code");
}

/**
 * GHSA-r3h5-4585-7x3w: a directory next to the build output whose name
 * differs only by letter case must stay out of reach of /_image. Only a
 * case-sensitive filesystem has such a sibling; Linux (CI) must run it.
 */
async function assertImageCaseVariantContained(
  baseUrl: string,
  outDir: string,
) {
  const name = path.basename(outDir);
  const variantName = name.toUpperCase();
  assert.notEqual(variantName, name);
  const variant = path.join(path.dirname(outDir), variantName);
  if (existsSync(variant)) {
    // On a case-insensitive filesystem, the name reaches the output itself.
    assert.equal(
      statSync(variant).ino,
      statSync(outDir).ino,
      `${variant} already exists`,
    );
    console.log("Skipping the case-variant /_image check: case-insensitive.");
    return;
  }
  const clientDir = path.join(outDir, "client");
  await mkdir(path.join(variant, "client"), { recursive: true });
  await cp(
    path.join(clientDir, (await hashedPixelHref(clientDir)).slice(1)),
    path.join(variant, "client/secret.png"),
  );
  try {
    for (const href of [
      `/../../${variantName}/client/secret.png`,
      `/%2e%2e/%2e%2e/${variantName}/client/secret.png`,
    ]) {
      const query = new URLSearchParams({ href, w: "1", h: "1", f: "png" });
      const response = await fetch(`${baseUrl}/_image?${query}`);
      await response.arrayBuffer();
      assert.ok(
        [400, 404].includes(response.status),
        `/_image must refuse a case-variant sibling of the output, got ${response.status}: ${href}`,
      );
    }
  } finally {
    await rm(variant, { recursive: true, force: true });
  }
}

/**
 * An app can opt into Astro's generic endpoint, which requests local images,
 * on-demand ones included, from the server itself.
 */
async function testGenericImageEndpoint() {
  const port = await reservePort();
  const custom = startWorkers("custom-server.ts", port);
  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    await waitFor(`${baseUrl}/api/worker`);
    await assertActionNameWithoutSlash(baseUrl);
    await assertImageLoads(baseUrl, "/api/pixel.png");
    await assertImageIgnoresHost(baseUrl, "/api/pixel.png");
    await assertImageRouteIsNotASource(baseUrl, "/api/pixel.png");
    await assertImagesLeaveRequestsFree(baseUrl, "/api/pixel.png");
    await assertImageHostRequests(baseUrl);
  } finally {
    custom.kill("SIGKILL");
    await custom.exited;
  }

  const runner = await startRunner("standalone", "dist/server/entry.mjs");
  try {
    const href = await hashedPixelHref(path.join(site, "dist/client"));
    await assertImageLoads(runner.baseUrl, href);
    await assertImageIgnoresHost(runner.baseUrl, href);
    await assertImageRouteIsNotASource(runner.baseUrl, href);
    await assertImagesLeaveRequestsFree(runner.baseUrl, href);
    await assertImageHostRequests(runner.baseUrl);
    // The route that renders the source sees the visitor's address.
    const { status, body } = await fetchImage(
      runner.baseUrl,
      "/api/account.svg",
      "svg",
      { headers: { "x-forwarded-for": "203.0.113.9" } },
    );
    assert.equal(status, 200);
    assert.match(body, /from 203\.0\.113\.9/);
    if (process.platform === "linux") {
      // Another loopback address is not in trustedProxies.
      const untrusted = await rawRequest(
        Number(new URL(runner.baseUrl).port),
        "/_image?href=/api/account.svg&f=svg",
        { "X-Forwarded-For": "203.0.113.9" },
        "localhost",
        "127.0.0.5",
      );
      assert.equal(untrusted.status, 200);
      assert.match(untrusted.body, /from 127\.0\.0\.5/);
    }
  } finally {
    await runner.stop();
  }
}

async function testNodeImageEndpoint() {
  // An app that opts into Astro's node endpoint reads local images from disk.
  const runner = await startRunner("standalone", "dist/server/entry.mjs");
  try {
    const href = await hashedPixelHref(path.join(site, "dist/client"));
    await assertImageLoads(runner.baseUrl, href);
    await assertImageCaseVariantContained(
      runner.baseUrl,
      path.join(site, "dist"),
    );
    await assertImageDataUriRefused(runner.baseUrl);
    await assertActionNameWithoutSlash(runner.baseUrl);
  } finally {
    await runner.stop();
  }
}

async function testBasePathImages(base: string, serverDir: string) {
  await symlink(
    `../${serverDir}/entry.mjs`,
    path.join(site, "dist/client/leak.svg"),
  );
  const runner = await startRunner("standalone", `dist/${serverDir}/entry.mjs`);
  try {
    const response = await fetch(`${runner.baseUrl}${base}`);
    assert.equal(response.status, 200);
    const src = /<img[^>]+src="([^"]+)"/.exec(await response.text())?.[1];
    assert.ok(
      src && src.startsWith(`${base}/images?`),
      `unexpected image URL ${src}`,
    );
    // Decode the HTML-escaped ampersands in one pass.
    const imageUrl = src.replace(/&(?:amp|#38);/g, "&");

    const image = await fetch(`${runner.baseUrl}${imageUrl}`);
    assert.equal(
      image.status,
      200,
      `${imageUrl} returned ${image.status} with a base and custom image route`,
    );
    assert.match(image.headers.get("content-type") ?? "", /^image\//);
    const cached = await fetch(`${runner.baseUrl}${imageUrl}`);
    await cached.arrayBuffer();
    assert.equal(cached.headers.get("x-astro-cache"), "HIT");
    // Or it would still be refused after the file or the limit changed.
    const large = new URLSearchParams({
      href: `${base}/large.png`,
      w: "1",
      h: "1",
      f: "png",
    });
    for (let request = 0; request < 2; request++) {
      const refused = await fetch(`${runner.baseUrl}${base}/images?${large}`);
      await refused.arrayBuffer();
      assert.equal(refused.status, 413);
      assert.equal(refused.headers.get("x-astro-cache"), null);
      assert.equal(refused.headers.get("cdn-cache-control"), null);
    }
    await assertOnlyImagesAreSources(runner.baseUrl, {
      endpoint: "/images",
      base,
    });
    await assertImageIgnoresHost(
      runner.baseUrl,
      new URLSearchParams(imageUrl.split("?")[1]).get("href")!,
      `${base}/images`,
    );

    const query = new URLSearchParams({
      href: `${base}/leak.svg`,
      w: "1",
      h: "1",
      f: "svg",
    });
    const leak = await fetch(`${runner.baseUrl}${base}/images?${query}`);
    assert.notEqual(leak.status, 200, "image route followed a symlink out");
    assert.doesNotMatch(await leak.text(), /startServer/);
  } finally {
    await runner.stop();
  }
}

async function testResolvedImageRoute(islandPrefix: string) {
  const runner = await startRunner("standalone", "dist/server/entry.mjs");
  try {
    await assertServerIsland(runner.baseUrl, islandPrefix);
    // Astro serves image.endpoint.route "/images/index.ts" at /images.
    const href = await hashedPixelHref(path.join(site, "dist/client"));
    await assertImageIgnoresHost(runner.baseUrl, href, "/images");
    // This build has its own image service, which keeps every source.
    await assertLargeSvgArrives(
      runner.baseUrl,
      path.join(site, "dist/client"),
      "/images",
    );
    const again = await fetchImage(runner.baseUrl, href, "png", {
      endpoint: "/images",
    });
    assert.equal(again.status, 200, "a kept source must stay usable");
    const large = await fetchImage(runner.baseUrl, "/large.png", "png", {
      endpoint: "/images",
    });
    assert.equal(large.status, 200, "the size limit must turn off");
    const converted = await fetchImage(runner.baseUrl, "/logo.svg", "webp", {
      endpoint: "/images",
    });
    assert.equal(converted.status, 200, "this build allows SVG conversion");
  } finally {
    await runner.stop();
  }
}

// The @astrojs/image-napi service (a native addon) and SQLite
// collection storage, whose entries the server reads on demand, through the
// standalone server and the Fetch handler.
async function testImageNapiAndCollectionStorage() {
  const server = path.join(site, "dist/server");
  assert.ok(
    (await filesContaining(server, "@napi-rs/image")).length > 0,
    "the build did not use the napi image service",
  );
  assert.deepEqual(
    await filesContaining(server, "Rendered from the notes collection"),
    [],
    "collection entries must stay in the database, not the bundle",
  );
  // A relative file: URL resolves against the working directory, as with
  // @astrojs/node: start the server elsewhere, next to the database.
  const elsewhere = path.join(temporary, "collection-storage");
  await mkdir(elsewhere);
  await rename(
    path.join(site, "collections.db"),
    path.join(elsewhere, "collections.db"),
  );
  const entry = path.join(server, "entry.mjs");
  const pixelHref = await hashedPixelHref(path.join(site, "dist/client"));
  for (const mode of ["standalone", "middleware"] as const) {
    const runner = await startRunner(mode, entry, elsewhere);
    try {
      await assertImageLoads(runner.baseUrl, pixelHref);
      await assertOnlyImagesAreSources(runner.baseUrl);

      let response = await fetch(`${runner.baseUrl}/notes/hello`);
      assert.equal(response.status, 200, `${mode} /notes/hello`);
      assert.match(
        await response.text(),
        /<h1>Hello<\/h1>.*Rendered from the notes collection/s,
      );
      response = await fetch(`${runner.baseUrl}/api/notes`);
      assert.equal(response.status, 200, `${mode} /api/notes`);
      assert.deepEqual(await response.json(), [
        { id: "hello", title: "Hello", body: false, rendered: false },
      ]);
    } finally {
      await runner.stop();
    }
  }
}

/** Each path in `_headers.json` names the file Astro wrote it to. */
async function assertRecordedFiles(dist: string) {
  const headers = JSON.parse(
    await readFile(path.join(dist, "_headers.json"), "utf8"),
  ) as { pathname: string; file: string }[];
  assert.ok(headers.length > 0, "Astro did not emit static CSP headers");
  for (const { pathname, file } of headers) {
    assert.ok(
      await Bun.file(path.join(dist, "client", file)).exists(),
      `${pathname} was not written to ${file}`,
    );
  }
}

/**
 * Builds a copy of test/fixture-pages in its own directory, so that builds
 * can run side by side.
 */
async function buildPages(
  name: string,
  environment: Record<string, string>,
  publicFiles: readonly string[],
) {
  const directory = path.join(temporary, name);
  await cp(path.join(root, "test/fixture-pages"), directory, {
    recursive: true,
  });
  await writeFile(
    path.join(directory, "package.json"),
    JSON.stringify({ private: true, type: "module" }),
  );
  for (const file of publicFiles) {
    const target = path.join(directory, "public", file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, "public file");
  }
  await linkModules(path.join(directory, "node_modules"));
  await run(
    ["bun", path.join(site, "node_modules/astro/bin/astro.mjs"), "build"],
    directory,
    environment,
  );
  await assertRecordedFiles(path.join(directory, "dist"));
  return directory;
}

/**
 * Public files named like the pages `pub/index.astro`, `man.astro` and `/amb/r`
 * from `amb/[...rest].astro`, at the paths where the format does not write
 * those pages.
 */
const similarPublicFiles = {
  directory: ["pub.html", "man.html"],
  file: ["pub/index.html", "man/index.html", "amb/r/index.html"],
  preserve: ["pub.html", "man/index.html", "amb/r/index.html"],
} as const;

/** Every page of test/fixture-pages allows a script host of its own. */
function assertPagePolicy(response: Response, policy: string, label: string) {
  const csp = response.headers.get("content-security-policy") ?? "";
  assert.deepEqual(
    csp.match(/https:\/\/\w+\.example\.com/g),
    [`https://${policy}.example.com`],
    `${label} must get its own page's CSP`,
  );
}

/**
 * Prerendered pages answer at every spelling `trailingSlash` allows, the home
 * page included, whatever file `build.format` writes them to.
 */
async function assertPrerenderedPages(
  baseUrl: string,
  trailingSlash: "ignore" | "always" | "never",
  base = "",
) {
  const label = `trailingSlash ${trailingSlash}, base "${base}"`;
  for (const [route, body, policy] of [
    ["", /prerendered home page/, "home"],
    ["/nested", /prerendered nested page/, "nested"],
    ["/nested/index", /prerendered nestedindex page/, "nestedindex"],
    ["/about", /prerendered about page/, "about"],
    ["/about/team", /prerendered team page/, "team"],
    ["/area/built", /prerendered built page/, "built"],
    ["/area", /on-demand area page/, "area"],
    ["/legacy/old.html", /prerendered old page/, "old"],
    ["/pub", /prerendered pub page/, "pub"],
    ["/man", /prerendered man page/, "man"],
    ["/en", /prerendered lang page/, "lang"],
  ] as const) {
    const plain = `${base}${route}`;
    const spellings = {
      ignore: [plain, `${plain}/`],
      always: [`${plain}/`],
      never: [plain || "/"],
    }[trailingSlash];
    for (const spelling of spellings) {
      const url = `${baseUrl}${spelling}`;
      let response = await fetch(url, { redirect: "manual" });
      assert.equal(response.status, 200, `${spelling} with ${label}`);
      assert.match(await response.text(), body, `${spelling} with ${label}`);
      assertPagePolicy(response, policy, `${spelling} with ${label}`);
      response = await fetch(url, { method: "HEAD", redirect: "manual" });
      assert.equal(response.status, 200, `HEAD ${spelling} with ${label}`);
    }
  }
}

/** Whatever path serves a page's file sends that page's headers. */
async function assertPageFileHeaders(
  baseUrl: string,
  format: keyof typeof similarPublicFiles,
  base: string,
) {
  const suffix = format === "directory" ? "/index.html" : ".html";
  for (const [requestPath, policy] of [
    [`/about${suffix}`, "about"],
    [`/about${suffix}/`, "about"],
    [`/legacy/old.html${suffix}`, "old"],
    [`/legacy/old.html${suffix}/`, "old"],
    ["/index.html/", "home"],
    [`/amb/r${suffix}`, "amb"],
  ] as const) {
    const response = await fetch(`${baseUrl}${base}${requestPath}`);
    assert.equal(response.status, 200, `${base}${requestPath} (${format})`);
    assert.ok(
      (await response.text()).includes(`prerendered ${policy} page`),
      requestPath,
    );
    assertPagePolicy(response, policy, `${base}${requestPath} (${format})`);
  }
  for (const [requestPath, policy] of [
    ["/widget.html", "widget"],
    ["/data.json", "data"],
  ] as const) {
    const response = await fetch(`${baseUrl}${base}${requestPath}`);
    assert.equal(response.status, 200, `${base}${requestPath} (${format})`);
    assertPagePolicy(response, policy, `${base}${requestPath} (${format})`);
  }
  for (const file of similarPublicFiles[format]) {
    const response = await fetch(`${baseUrl}${base}/${file}`);
    assert.equal(await response.text(), "public file", `${file} (${format})`);
    assert.equal(
      response.headers.get("content-security-policy"),
      null,
      `${file} (${format}) must get no page's CSP`,
    );
  }
}

async function testPrerenderedPages() {
  const variants = (["ignore", "always", "never"] as const).flatMap(
    (trailingSlash) =>
      (
        [
          { format: "directory", base: "" },
          { format: "directory", base: "/docs" },
          { format: "file", base: "" },
          { format: "preserve", base: "" },
        ] as const
      ).map((variant) => ({ ...variant, trailingSlash })),
  );
  const failures: unknown[] = [];
  const testNext = async () => {
    for (let variant = variants.shift(); variant; variant = variants.shift()) {
      const { trailingSlash, format, base } = variant;
      const name = `pages-${trailingSlash}-${format}${base.replace("/", "-")}`;
      try {
        const directory = await buildPages(
          name,
          {
            ADAPTER_MODE: "standalone",
            FIXTURE_TRAILING_SLASH: trailingSlash,
            FIXTURE_BUILD_FORMAT: format,
            FIXTURE_BASE: base,
          },
          similarPublicFiles[format],
        );
        const runner = await startRunner(
          "standalone",
          "dist/server/entry.mjs",
          directory,
        );
        try {
          await assertPrerenderedPages(runner.baseUrl, trailingSlash, base);
          await assertPageFileHeaders(runner.baseUrl, format, base);
        } finally {
          await runner.stop();
        }
      } catch (error) {
        console.error(`${name}: ${(error as Error).message}`);
        failures.push(error);
      }
    }
  };
  await Promise.all([testNext(), testNext(), testNext(), testNext()]);
  assert.equal(failures.length, 0, "prerendered pages were not served");

  const port = await reservePort();
  const preview = startPreview(
    port,
    path.join(temporary, "pages-ignore-directory"),
    {
      FIXTURE_TRAILING_SLASH: "ignore",
      FIXTURE_BUILD_FORMAT: "directory",
      FIXTURE_BASE: "",
    },
  );
  try {
    await waitFor(`http://127.0.0.1:${port}/area`);
    await assertPrerenderedPages(`http://127.0.0.1:${port}`, "ignore");
  } finally {
    preview.kill("SIGTERM");
    await preview.exited;
  }
}

async function testMiddleware() {
  const script = path.join(site, "dist/client/_astro/a b.js");
  await writeFile(script, "export {};\n");
  const runner = await startRunner("middleware", "dist/server/entry.mjs");
  try {
    let response = await fetch(`${runner.baseUrl}/`, {
      headers: {
        "x-forwarded-for": "198.51.100.9",
        "x-forwarded-proto": "https",
      },
    });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /data-address="198\.51\.100\.9"/);
    assert.match(html, /data-message="middleware"/);
    assert.match(html, /data-origin="https:\/\/127\.0\.0\.1:\d+"/);
    await assertCoolifyOrigin(runner.baseUrl);
    await assertUntrustedHostIgnored(runner.baseUrl);
    await assertRequestTargetKeepsHost(runner.baseUrl);
    await assertForwardedAddress(runner.baseUrl);
    await assertPrerenderedRouting(runner.baseUrl);
    // Read from disk, although this server serves no static files.
    const pixelHref = await hashedPixelHref(path.join(site, "dist/client"));
    await assertImageLoads(runner.baseUrl, pixelHref);
    await assertCodeIsNotAnImage(runner.baseUrl);
    await assertOnlyImagesAreSources(runner.baseUrl);
    await assertImageIgnoresHost(runner.baseUrl, pixelHref);
    await assertPagesAreNotImageSources(runner.baseUrl);
    await assertImageRouteIsNotASource(runner.baseUrl, pixelHref);
    await assertImageDataUriRefused(runner.baseUrl);
    await assertActionNameNotDoubleDecoded(runner.baseUrl);
    await assertServerIsland(runner.baseUrl);
    await assertRewriteStopsAction(runner.baseUrl);
    await assertRewrittenEndpoint(runner.baseUrl);
    await assertEndpointsStop(runner.baseUrl);
    // Reached through a rewrite, which rebuilds the request.
    await assertEndpointsStop(runner.baseUrl, "/api/members/events");

    response = await fetch(`${runner.baseUrl}/api/echo`, {
      method: "POST",
      headers: {
        origin: runner.baseUrl.replace(/^http:/, "https:"),
        "x-forwarded-for": "198.51.100.9",
        "x-forwarded-proto": "https",
      },
      body: "request body",
    });
    if (response.status !== 200) {
      throw new Error(
        `Middleware endpoint returned ${response.status}: ${await response.text()}`,
      );
    }
    assert.deepEqual(await response.json(), {
      address: "198.51.100.9",
      body: "request body",
      message: "middleware",
    });
  } finally {
    await runner.stop();
  }
}

try {
  await run(["bun", "run", "build"], root);
  await mkdir(site, { recursive: true });
  await run(
    ["bun", "pm", "pack", "--filename", archive, "--ignore-scripts", "--quiet"],
    root,
  );
  await cp(fixture, site, { recursive: true });
  const { devDependencies } = (await Bun.file(
    path.join(root, "package.json"),
  ).json()) as {
    devDependencies: Record<string, string>;
  };
  const astroVersion = process.env.ASTRO_VERSION ?? devDependencies.astro;
  await writeFile(
    path.join(site, "package.json"),
    JSON.stringify(
      {
        private: true,
        type: "module",
        dependencies: {
          "@igloczek/astro-bun-adapter": `file:${archive}`,
          astro: astroVersion,
        },
        devDependencies: { "@types/bun": devDependencies["@types/bun"] },
      },
      null,
      2,
    ),
  );
  await run(["bun", "install"], site);

  await testPrerenderedPages();
  await testEmptyHeadersFile();
  await testOwnHeadersFile();
  await testClientDirectories();

  await addLargeImage();

  await addNotImages();
  await run(["bunx", "astro", "build"], site, { ADAPTER_MODE: "standalone" });
  await assertRecordedFiles(path.join(site, "dist"));
  await addClientFiles();
  await testCompiledServer();
  await testCompiledSupervisor();
  await testUnsupportedExecutables();
  await testMissingHeadersWarning();
  await testStandalone();
  await testPortableOutput();

  await run(["bunx", "astro", "build"], site, { ADAPTER_MODE: "middleware" });
  await testMiddleware();
  await testEntryTypes();
  await testMiddlewareWorkers();
  await testMiddlewareRejections();

  await run(["bunx", "astro", "build"], site, {
    ADAPTER_MODE: "standalone",
    // A base containing "/_image" catches loaders that locate the base by
    // searching for the default endpoint name.
    FIXTURE_BASE: "/docs/_images",
    FIXTURE_IMAGE_ROUTE: "/images",
    FIXTURE_IMAGE_CACHE: "1",
    // A name that is percent-encoded in a URL.
    FIXTURE_SERVER_DIR: "my sérver",
  });
  await testBasePathImages("/docs/_images", "my sérver");

  // serverIslands.routePrefix rides along with this build.
  const islandPrefix = "/app1/_internal-islands/";
  await run(["bunx", "astro", "build"], site, {
    ADAPTER_MODE: "standalone",
    FIXTURE_IMAGE_ROUTE: "/images/index.ts",
    FIXTURE_NO_IMAGE_LIMIT: "1",
    FIXTURE_ISLAND_PREFIX: islandPrefix,
  });
  await testResolvedImageRoute(islandPrefix);

  await run(["bunx", "astro", "build"], site, {
    ADAPTER_MODE: "standalone",
    FIXTURE_VENDOR_CHUNK: "1",
  });
  await testOrphanedDuringInit();

  await run(["bunx", "astro", "build"], site, {
    ADAPTER_MODE: "middleware",
    FIXTURE_IMAGE_ENTRYPOINT: "astro/assets/endpoint/generic",
    FIXTURE_TRAILING_SLASH: "ignore",
  });
  await testGenericImageEndpoint();

  await run(["bunx", "astro", "build"], site, {
    ADAPTER_MODE: "standalone",
    FIXTURE_IMAGE_ENTRYPOINT: "astro/assets/endpoint/node",
    FIXTURE_TRAILING_SLASH: "ignore",
  });
  await testNodeImageEndpoint();

  for (const status of [404, 500]) {
    await mkdir(path.join(site, `src/pages/${status}`));
    await rename(
      path.join(site, `src/pages/${status}.astro`),
      path.join(site, `src/pages/${status}/index.astro`),
    );
  }
  await run(["bunx", "astro", "build"], site, {
    ADAPTER_MODE: "standalone",
    FIXTURE_BUILD_FORMAT: "preserve",
  });
  await testErrorPageDirectories();

  // Added last: every other build must work without these optional packages.
  await run(
    [
      "bun",
      "add",
      "@astrojs/image-napi@^0.1.0",
      "@astrojs/collection-storage-sqlite@^0.1.0",
      "@libsql/client@^0.18.0",
    ],
    site,
  );
  await run(["bunx", "astro", "build"], site, {
    ADAPTER_MODE: "standalone",
    FIXTURE_IMAGE_NAPI: "1",
    FIXTURE_COLLECTION_DB: "file:collections.db",
  });
  await testImageNapiAndCollectionStorage();

  console.log(`Integration passed with Astro ${astroVersion}`);
} finally {
  if (process.env.KEEP_INTEGRATION_FIXTURE)
    console.log(`Fixture kept at ${temporary}`);
  else await rm(temporary, { recursive: true, force: true });
}
