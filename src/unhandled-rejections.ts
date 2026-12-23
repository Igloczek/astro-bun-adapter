import { PACKAGE_NAME } from "./runtime-env.js";

// On `globalThis`, not in this module: one process can load several builds,
// each with its own copy of the adapter, and two copies would each take the
// other's listener for the app's. Every version must keep these keys: copies
// with different ones would leave every rejection to each other, unlogged, or
// stop protecting requests while another copy still drains.
const LISTENER = Symbol.for(`${PACKAGE_NAME}.unhandledRejection`);
const DRAINING = Symbol.for(`${PACKAGE_NAME}.draining`);
const shared = globalThis as typeof globalThis & {
  [LISTENER]?: (reason: unknown) => void;
  [DRAINING]?: number;
};

function describe(reason: unknown) {
  // Runs a custom inspector or getters of the app's error, which can throw,
  // and a listener that throws ends the process.
  try {
    return Bun.inspect(reason);
  } catch {
    return "(the rejection reason could not be printed)";
  }
}

function logRejection(reason: unknown) {
  // An app that listens too decides what happens, as without the adapter.
  if (process.listenerCount("unhandledRejection") > 1) return;
  console.error(
    `[${PACKAGE_NAME}] Unhandled promise rejection; the server keeps running. Await or catch this promise.\n${describe(reason)}`,
  );
}

let moved = false;

/**
 * A `once` listener is removed just before it runs, so the adapter's must run
 * first to count it, also when the app prepends one later. `newListener` fires
 * before that one is added, hence the microtask; an unhandled rejection is
 * only reported after microtasks. Once removed, the adapter's isn't added back.
 *
 * It moves at most once every 10 ms. Another listener that insists on being
 * first would otherwise trade places with it forever, and the process would
 * stop answering or keep a CPU busy. Losing the first place only costs an
 * extra log line.
 */
function keepFirst(event: string | symbol) {
  if (event !== "unhandledRejection") return;
  queueMicrotask(() => {
    const listeners = process.listeners("unhandledRejection");
    if (moved || listeners.indexOf(logRejection) < 1) return;
    moved = true;
    setTimeout(() => {
      moved = false;
    }, 10).unref();
    process.off("unhandledRejection", logRejection);
    process.prependListener("unhandledRejection", logRejection);
  });
}

/**
 * Keeps the process serving when a route leaves a promise rejection
 * unhandled, on which Bun would exit and drop every other request in flight.
 *
 * Called on the first request that the app handles, not earlier: until then a
 * rejection is a failed startup, such as an unawaited `main()` in a custom
 * server, and must still end the process. The rejection isn't tied to its
 * request, because Bun 1.4.5 runs the listener without the AsyncLocalStorage
 * context, and 1.5.0 still does for promises that Bun itself rejects.
 */
export function surviveUnhandledRejections() {
  if (shared[LISTENER]) return;
  shared[LISTENER] = logRejection;
  process.prependListener("unhandledRejection", logRejection);
  process.on("newListener", keepFirst);
}

/**
 * Lets an unhandled rejection end the process again once every standalone
 * server that is stopping has drained: several copies stop on the same signal,
 * and one can finish while another still has requests to protect.
 */
export async function stopSurvivingOnceDrained(drained: Promise<void>) {
  shared[DRAINING] = (shared[DRAINING] ?? 0) + 1;
  await drained;
  shared[DRAINING] -= 1;
  const listener = shared[LISTENER];
  if (listener && shared[DRAINING] === 0) {
    process.off("unhandledRejection", listener);
  }
}
