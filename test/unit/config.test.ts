import { describe, expect, test } from "bun:test";

import {
  DEFAULT_REUSE_PORT,
  normalizeBodySizeLimit,
  normalizeIdleTimeout,
  normalizeUserOptions,
  runtimeOptions,
  sessionsBase,
} from "../../src/config.ts";

describe("adapter options", () => {
  test("preserves Bun defaults unless explicitly configured", () => {
    expect(DEFAULT_REUSE_PORT).toBe(false);
    expect(normalizeBodySizeLimit(undefined)).toBeUndefined();
    expect(normalizeIdleTimeout(undefined)).toBeUndefined();
  });

  test("normalizes documented unlimited body sizes", () => {
    expect(normalizeBodySizeLimit(0)).toBe(Number.MAX_SAFE_INTEGER);
    expect(normalizeBodySizeLimit(Number.POSITIVE_INFINITY)).toBe(
      Number.MAX_SAFE_INTEGER,
    );
  });

  test("rejects unsafe runtime values", () => {
    for (const value of [-1, 1.5, Number.NaN]) {
      expect(() => normalizeBodySizeLimit(value)).toThrow("bodySizeLimit");
    }
    for (const imageSourceSizeLimit of [-1, 1.5, Number.NaN, "10mb", null]) {
      expect(() =>
        normalizeUserOptions({
          mode: "standalone",
          imageSourceSizeLimit,
        } as never),
      ).toThrow(
        "'imageSourceSizeLimit' must be a positive safe integer, 0, or Infinity.",
      );
    }
    for (const value of [-1, 1.5, 256]) {
      expect(() => normalizeIdleTimeout(value)).toThrow("idleTimeout");
    }
    expect(() => normalizeUserOptions({ mode: "invalid" } as never)).toThrow(
      "mode",
    );
    expect(() =>
      normalizeUserOptions({ mode: "standalone", trustedProxies: ["host"] }),
    ).toThrow("trustedProxies");
    expect(() =>
      normalizeUserOptions({
        mode: "standalone",
        tls: { certPath: "cert.pem", keyPath: "key.pem" },
      } as never),
    ).toThrow("'tls' is no longer supported. Native TLS was removed in 1.0.0.");
    for (const removed of ["workers", "beforeStart"]) {
      expect(() =>
        normalizeUserOptions({ mode: "standalone", [removed]: 2 } as never),
      ).toThrow(`'${removed}' was removed in 1.2.0`);
    }
    for (const shutdownTimeout of [-1, Number.NaN, Infinity, 2_147_484, "10"]) {
      expect(() =>
        normalizeUserOptions({ mode: "standalone", shutdownTimeout } as never),
      ).toThrow(
        "'shutdownTimeout' must be a number of seconds from 0 through 2147483",
      );
    }
    expect(
      normalizeUserOptions({ mode: "middleware", shutdownTimeout: 0.5 }),
    ).toEqual(expect.objectContaining({ shutdownTimeout: 0.5 }));
  });

  test("defaults the shutdown timeout to 60 seconds", () => {
    const options = runtimeOptions({ mode: "standalone" }, {
      root: new URL("file:///project/"),
      outDir: new URL("file:///project/dist/"),
      build: {
        client: new URL("file:///project/dist/client/"),
        server: new URL("file:///project/dist/server/"),
      },
      server: { host: false, port: 4321 },
    } as never);
    expect(options.shutdownTimeout).toBe(60);
  });

  test("embeds output paths relative to the server output, not the build machine", () => {
    const options = runtimeOptions({ mode: "standalone" }, {
      root: new URL("file:///project/"),
      outDir: new URL("file:///project/dist/"),
      build: {
        client: new URL("file:///project/dist/client/"),
        server: new URL("file:///project/dist/server/"),
      },
      server: { host: false, port: 4321 },
    } as never);
    expect(options.client).toBe("../client");
    expect(options.outDir).toBe("..");
    expect(options.server).toBe("server");
    expect(JSON.stringify(options)).not.toContain("/project");
  });
});

describe("default session storage", () => {
  const config = {
    root: new URL("file:///project/"),
    cacheDir: new URL("file:///project/node_modules/.astro/"),
  };

  test("is relative to the project in a build, so deployed output uses its own", () => {
    expect(sessionsBase(config, "build")).toBe("node_modules/.astro/sessions");
  });

  test("stays absolute for the dev server, which resolves from its own cwd", () => {
    expect(sessionsBase(config, "dev")).toBe(
      "/project/node_modules/.astro/sessions",
    );
  });

  test("stays absolute for a cache directory outside the project", () => {
    expect(
      sessionsBase(
        { ...config, cacheDir: new URL("file:///var/cache/astro/") },
        "build",
      ),
    ).toBe("/var/cache/astro/sessions");
  });
});

test("limits image sources to 10 MB unless told otherwise", () => {
  const limit = (imageSourceSizeLimit?: number) =>
    runtimeOptions(
      normalizeUserOptions({
        mode: "standalone",
        ...(imageSourceSizeLimit === undefined ? {} : { imageSourceSizeLimit }),
      }),
      {
        build: {
          client: new URL("file:///app/dist/client/"),
          server: new URL("file:///app/dist/server/"),
        },
        outDir: new URL("file:///app/dist/"),
        server: {},
      } as never,
    ).imageSourceSizeLimit;
  expect(limit()).toBe(10 * 1024 * 1024);
  expect(limit(25_000_000)).toBe(25_000_000);
  expect(limit(0)).toBe(Number.MAX_SAFE_INTEGER);
  expect(limit(Infinity)).toBe(Number.MAX_SAFE_INTEGER);
});
