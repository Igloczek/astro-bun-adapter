import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const TRAVERSAL = /\.\.:|\.\.$/;
const RENAME_ATTEMPTS = 5;
// Windows refuses to replace a file that is open elsewhere, and a directory
// may allow changing its files but not adding new ones.
const REPLACE_REFUSED = new Set(["EACCES", "EBUSY", "EPERM"]);

function hasCode(error: unknown, codes: ReadonlySet<string>) {
  return codes.has((error as NodeJS.ErrnoException).code ?? "");
}

const MISSING = new Set(["ENOENT", "EISDIR"]);

function missingAsNull(error: unknown) {
  if (hasCode(error, MISSING)) return null;
  throw error;
}

async function rename(from: string, to: string) {
  let renamed = false;
  for (let attempt = 1; !renamed; attempt++) {
    try {
      await fs.rename(from, to);
      renamed = true;
    } catch (error) {
      if (attempt === RENAME_ATTEMPTS || !hasCode(error, REPLACE_REFUSED))
        throw error;
      await delay(attempt * 10);
    }
  }
}

/** Readers and parallel writers only ever see one complete value. */
async function replaceFile(file: string, value: string) {
  // Its length doesn't depend on the key, so a long key can't exceed the limit.
  const temporary = path.join(path.dirname(file), `.${randomUUID()}.tmp`);
  try {
    const before = await fs.stat(file).catch(missingAsNull);
    await fs.writeFile(temporary, value, {
      encoding: "utf8",
      flag: "wx",
      mode: before ? before.mode & 0o777 : 0o666,
    });
    const [current, written] = await Promise.all([
      fs.stat(file).catch(missingAsNull),
      fs.stat(temporary),
    ]);
    if (before && !current) {
      // A parallel request removed the session: a logout must not be undone.
      await fs.rm(temporary, { force: true });
      return;
    }
    if (current && current.mode !== written.mode)
      await fs.chmod(temporary, current.mode & 0o7777);
    await rename(temporary, file);
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => {});
    if (!hasCode(error, REPLACE_REFUSED)) throw error;
    await fs.writeFile(file, value, "utf8");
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
