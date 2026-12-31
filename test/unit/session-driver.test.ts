import { afterAll, afterEach, describe, expect, spyOn, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { sessionDrivers } from "astro/config";
import { createStorage } from "unstorage";

import sessionDriver from "../../src/session-driver.ts";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "session-driver-"));
afterAll(() => fs.rm(root, { recursive: true, force: true }));

let count = 0;
const newBase = () => path.join(root, String(count++));
const failure = (action: Promise<unknown>) =>
  action.then(() => "no error", String);
const errno = (code: string) => Object.assign(new Error(code), { code });

describe("default session driver", () => {
  const spies: { mockRestore(): void }[] = [];
  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
  });

  test("parallel requests only ever see a complete value", async () => {
    const driver = sessionDriver({ base: newBase() });
    const values = ["a".repeat(6000), "b".repeat(200), "c".repeat(2500)];
    await driver.setItem("id", values[0]!);
    const damaged = new Set<string>();
    for (let round = 0; round < 300; round++) {
      const [, , ...reads] = await Promise.all([
        driver.setItem("id", values[round % 3]!),
        driver.setItem("id", values[(round + 1) % 3]!),
        driver.getItem("id"),
        driver.getItem("id"),
        driver.getItem("id"),
      ]);
      reads.push(await driver.getItem("id"));
      for (const read of reads) {
        if (!values.includes(read ?? "")) damaged.add(String(read));
      }
    }
    expect(damaged.size).toBe(0);
  });

  test("shares its files with unstorage's fs-lite driver", async () => {
    const base = newBase();
    const { entrypoint } = sessionDrivers.fsLite({ base });
    const { default: fsLite } = await import(String(entrypoint));
    const before = createStorage({ driver: fsLite({ base }) });
    const after = createStorage({ driver: sessionDriver({ base }) as never });

    await before.setItem("old", '[["Map"]]');
    expect(await after.getItem<unknown>("old")).toEqual([["Map"]]);
    await after.setItem("a:b", '[["Set"]]');
    expect(await before.getItem<unknown>("a:b")).toEqual([["Set"]]);
    expect(await fs.readdir(path.join(base, "a"))).toEqual(["b"]);
  });

  test("reads a missing session as null and removes sessions", async () => {
    const driver = sessionDriver({ base: newBase() });
    expect(await driver.getItem("id")).toBeNull();
    await driver.removeItem("id");
    await driver.setItem("id", "value");
    await driver.removeItem("id");
    expect(await driver.getItem("id")).toBeNull();
  });

  test("refuses keys that leave the directory", async () => {
    const driver = sessionDriver({ base: newBase() });
    expect(await failure(driver.getItem("..:secret"))).toContain(
      "Invalid session key",
    );
    expect(await failure(driver.setItem("a:..", "x"))).toContain(
      "Invalid session key",
    );
  });

  test.skipIf(process.platform === "win32")("keeps the file mode", async () => {
    const base = newBase();
    const driver = sessionDriver({ base });
    await driver.setItem("id", "one");
    await fs.chmod(path.join(base, "id"), 0o666);
    await driver.setItem("id", "two");
    expect((await fs.stat(path.join(base, "id"))).mode & 0o777).toBe(0o666);
  });

  test("a failed write keeps the old value and no temporary file", async () => {
    const base = newBase();
    const driver = sessionDriver({ base });
    await driver.setItem("id", "old");
    spies.push(spyOn(fs, "rename").mockRejectedValue(errno("ENOSPC")));
    expect(await failure(driver.setItem("id", "new"))).toContain("ENOSPC");
    expect(await driver.getItem("id")).toBe("old");
    expect(await fs.readdir(base)).toEqual(["id"]);
  });

  test("a session removed during a write stays removed", async () => {
    const base = newBase();
    const driver = sessionDriver({ base });
    await driver.setItem("id", "old");
    const writeFile = fs.writeFile;
    spies.push(
      spyOn(fs, "writeFile").mockImplementationOnce((async (
        ...args: Parameters<typeof writeFile>
      ) => {
        await writeFile(...args);
        await driver.removeItem("id");
      }) as typeof writeFile),
    );
    await driver.setItem("id", "new");
    expect(await driver.getItem("id")).toBeNull();
    expect(await fs.readdir(base)).toEqual([]);
  });

  test("accepts an id as long as a file name can be", async () => {
    const driver = sessionDriver({ base: newBase() });
    const id = "i".repeat(250);
    await driver.setItem(id, "value");
    expect(await driver.getItem(id)).toBe("value");
  });

  test("works where file modes can't be changed", async () => {
    const base = newBase();
    const driver = sessionDriver({ base });
    await driver.setItem("id", "old");
    await fs.chmod(path.join(base, "id"), 0o666);
    const chmod = spyOn(fs, "chmod").mockRejectedValue(errno("ENOTSUP"));
    spies.push(chmod);
    await driver.setItem("id", "new");
    // Windows only has a read-only flag, so the modes never differ there.
    if (process.platform !== "win32") expect(chmod).toHaveBeenCalled();
    expect(await driver.getItem("id")).toBe("new");
    expect(await fs.readdir(base)).toEqual(["id"]);
  });

  for (const refusals of [1, Infinity]) {
    test(`a session removed after ${refusals} refused replacements stays removed`, async () => {
      const base = newBase();
      const driver = sessionDriver({ base });
      await driver.setItem("id", "old");
      const rename = fs.rename;
      let calls = 0;
      spies.push(
        spyOn(fs, "rename").mockImplementation(async (from, to) => {
          calls++;
          if (calls > refusals) return rename(from, to);
          if (refusals === 1 || calls === 5) await driver.removeItem("id");
          throw errno("EPERM");
        }),
      );
      await driver.setItem("id", "new");
      expect(await driver.getItem("id")).toBeNull();
      expect(await fs.readdir(base)).toEqual([]);
    });
  }

  test("retries a file that is briefly open elsewhere", async () => {
    const base = newBase();
    const driver = sessionDriver({ base });
    const rename = spyOn(fs, "rename").mockRejectedValueOnce(errno("EPERM"));
    spies.push(rename);
    await driver.setItem("id", "new");
    expect(rename).toHaveBeenCalledTimes(2);
    expect(await driver.getItem("id")).toBe("new");
  });

  test("writes in place where a file can't be replaced", async () => {
    const base = newBase();
    const driver = sessionDriver({ base });
    await driver.setItem("id", "old");
    spies.push(spyOn(fs, "rename").mockRejectedValue(errno("EPERM")));
    await driver.setItem("id", "new");
    expect(await driver.getItem("id")).toBe("new");
    expect(await fs.readdir(base)).toEqual(["id"]);
  });
});
