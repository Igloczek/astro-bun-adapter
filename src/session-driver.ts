import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const TRAVERSAL = /\.\.:|\.\.$/;
const RENAME_ATTEMPTS = 5;
// Windows refuses to replace a file that is open elsewhere, a directory may
// allow changing its files but not adding new ones, and some file systems
// can't change modes.
const REPLACE_REFUSED = new Set([
  "EACCES",
  "EBUSY",
  "ENOSYS",
  "ENOTSUP",
  "EOPNOTSUPP",
  "EPERM",
]);

function hasCode(error: unknown, codes: ReadonlySet<string>) {
  return codes.has((error as NodeJS.ErrnoException).code ?? "");
}

const MISSING = new Set(["ENOENT", "EISDIR"]);

function missingAsNull(error: unknown) {
  if (hasCode(error, MISSING)) return null;
  throw error;
}

/**
 * Readers and parallel writers only ever see one complete value. A write is
 * dropped when its session was removed meanwhile, so it rarely undoes a logout.
 */
async function replaceFile(file: string, value: string) {
  const stat = () => fs.stat(file).catch(missingAsNull);
  // Its length doesn't depend on the key, so a long key can't exceed the limit.
  const temporary = path.join(path.dirname(file), `.${randomUUID()}.tmp`);
  const before = await stat();
  let attempt = 0;
  let done = false;
  try {
    await fs.writeFile(temporary, value, {
      encoding: "utf8",
      flag: "wx",
      mode: before ? before.mode & 0o777 : 0o666,
    });
    const written = await fs.stat(temporary);
    if (before && before.mode !== written.mode)
      await fs.chmod(temporary, before.mode & 0o7777);
    while (!done) {
      if (before && !(await stat())) break;
      try {
        await fs.rename(temporary, file);
        done = true;
      } catch (error) {
        attempt++;
        if (attempt === RENAME_ATTEMPTS || !hasCode(error, REPLACE_REFUSED))
          throw error;
        await delay(attempt * 10);
      }
    }
  } catch (error) {
    if (!hasCode(error, REPLACE_REFUSED)) throw error;
    if (!before || (await stat())) await fs.writeFile(file, value, "utf8");
  } finally {
    if (!done) await fs.rm(temporary, { force: true }).catch(() => {});
  }
}

/**
 * Default session storage: the same files as unstorage's `fs-lite` driver,
 * which overwrites them in place, so that two parallel requests of one visitor
 * could leave a damaged file and Astro then deleted the session. Can go once
 * every supported Astro has an unstorage with atomic writes.
 */
export default function sessionDriver({ base }: { base: string }) {
  const directory = path.resolve(base);
  const fileFor = (key: string) => {
    if (TRAVERSAL.test(key)) {
      throw new Error(
        `Invalid session key: ${JSON.stringify(key)}. It should not contain .. segments`,
      );
    }
    return path.join(directory, key.replaceAll(":", "/"));
  };

  return {
    name: "astro-bun-adapter-fs",
    async getItem(key: string) {
      return fs.readFile(fileFor(key), "utf8").catch(missingAsNull);
    },
    async setItem(key: string, value: string) {
      const file = fileFor(key);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await replaceFile(file, value);
    },
    async removeItem(key: string) {
      await fs.unlink(fileFor(key)).catch(missingAsNull);
    },
  };
}
