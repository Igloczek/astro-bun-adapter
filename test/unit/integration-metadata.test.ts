import { expect, test } from "bun:test";

import createIntegration, { getAdapter } from "../../src/index.ts";

test("declares the current Astro adapter contract", () => {
  const adapter = getAdapter({ staticHeaders: true });
  expect(adapter).toMatchObject({
    name: "@igloczek/astro-bun-adapter",
    entrypointResolution: "auto",
    serverEntrypoint: "@igloczek/astro-bun-adapter/server.js",
    previewEntrypoint: "@igloczek/astro-bun-adapter/preview.js",
    adapterFeatures: {
      buildOutput: "server",
      middlewareMode: "classic",
      staticHeaders: true,
    },
  });
});

test("requires an explicit runtime mode", () => {
  expect(() => createIntegration(undefined as never)).toThrow("options");
});

async function runConfigSetup(
  session: unknown,
  endpoint: { entrypoint?: string } = {},
  command = "build",
  options: { imageSourceSizeLimit?: number } = {},
) {
  const integration = createIntegration({ mode: "standalone", ...options });
  const setup = integration.hooks["astro:config:setup"] as unknown as (
    options: Record<string, unknown>,
  ) => Promise<void>;
  const updates: Record<string, unknown>[] = [];
  const messages: string[] = [];
  await setup({
    command,
    config: {
      build: {
        client: new URL("file:///project/dist/client/"),
        server: new URL("file:///project/dist/server/"),
      },
      cacheDir: new URL("file:///project/node_modules/.astro/"),
      outDir: new URL("file:///project/dist/"),
      root: new URL("file:///project/"),
      image: { endpoint },
      server: { host: false, port: 4321 },
      session,
    },
    logger: { info: (message: string) => messages.push(message) },
    updateConfig: (update: Record<string, unknown>) => updates.push(update),
  });
  const image = updates[0]?.image as { endpoint: { entrypoint: string } };
  return {
    integration,
    messages,
    session: updates[0]?.session,
    entrypoint: image.endpoint.entrypoint,
  };
}

test("enables filesystem sessions when no driver is configured", async () => {
  const { messages, session } = await runConfigSetup({ ttl: 60 });
  expect(messages).toEqual(["Enabling sessions with filesystem storage"]);
  // Relative, so a build deployed elsewhere stores sessions next to itself.
  expect(session).toMatchObject({
    ttl: 60,
    driver: {
      // Recorded in the build, so it must not be a path on the build machine.
      entrypoint: "virtual:igloczek-astro-bun-adapter:session-driver",
      config: { base: "node_modules/.astro/sessions" },
    },
  });
});

test("respects session: false", async () => {
  const { messages, session } = await runConfigSetup(false);
  expect(messages).toEqual([]);
  expect(session).toBe(false);
});

const ownEndpoint = "@igloczek/astro-bun-adapter/image-endpoint.js";
const genericEndpoint = "astro/assets/endpoint/generic";

/** Runs the hooks after setup with the entrypoint Astro ended up with. */
async function finalConfigWarnings(
  entrypoint: string,
  command = "build",
  { client = "client/", server = "server/" } = {},
  adapterOptions = {},
) {
  const { integration } = await runConfigSetup(
    false,
    {},
    command,
    adapterOptions,
  );
  const warnings: string[] = [];
  const logger = { warn: (message: string) => warnings.push(message) };
  const run = (hook: string, options: Record<string, unknown>) =>
    (
      integration.hooks as unknown as Record<
        string,
        (options: Record<string, unknown>) => void
      >
    )[hook]!({ logger, ...options });
  run("astro:config:done", {
    setAdapter() {},
    config: {
      build: {
        client: new URL(client, "file:///project/dist/"),
        server: new URL(server, "file:///project/dist/"),
      },
      image: { endpoint: { entrypoint } },
      output: "server",
      outDir: new URL("file:///project/dist/"),
      server: { host: false, port: 4321 },
      root: new URL("../../", import.meta.url),
    },
  });
  run("astro:routes:resolved", { routes: [] });
  return warnings;
}

test("builds read local images from the client output by default", async () => {
  expect((await runConfigSetup(false)).entrypoint).toBe(ownEndpoint);
  expect((await runConfigSetup(false, {}, "dev")).entrypoint).toBe(
    "astro/assets/endpoint/dev",
  );
  expect(await finalConfigWarnings(ownEndpoint)).toEqual([]);
});

test("keeps an image endpoint that is already configured", async () => {
  const entrypoint = "./src/custom-image.ts";
  expect((await runConfigSetup(false, { entrypoint })).entrypoint).toBe(
    entrypoint,
  );
});

test("warns about the generic image endpoint, whoever configured it", async () => {
  const [generic, route] = await finalConfigWarnings(genericEndpoint);
  expect(generic).toContain("private pages");
  expect(route).toContain("Could not find the image endpoint route");
  expect(await finalConfigWarnings(genericEndpoint, "dev")).toHaveLength(1);
});

test("warns when the image size limit has no effect", async () => {
  const options = { imageSourceSizeLimit: 0 };
  const warnings = (entrypoint: string, command = "build") =>
    finalConfigWarnings(entrypoint, command, {}, options);
  expect(await warnings(ownEndpoint)).toEqual([]);
  expect(await warnings("./src/custom-image.ts")).toContainEqual(
    expect.stringContaining("imageSourceSizeLimit only applies to"),
  );
  expect(await warnings("astro/assets/endpoint/dev", "dev")).not.toContainEqual(
    expect.stringContaining("imageSourceSizeLimit"),
  );
});

test.each([
  ["./", "./", "are the same directory"],
  ["./", "server/", "is inside build.client"],
  ["client/", "client/app/", "is inside build.client"],
  ["Client/", "client/app/", "is inside build.client"],
  ["App/", "app/", "differ only in letter case"],
])("does not build client %s with server %s", async (client, server, text) => {
  const directories = { client, server };
  const failure: unknown = await finalConfigWarnings(
    ownEndpoint,
    "build",
    directories,
  ).catch((error: unknown) => error);
  expect(String(failure)).toContain(text);
  expect(await finalConfigWarnings(ownEndpoint, "dev", directories)).toEqual(
    [],
  );
});

test.each([
  ["client/", "server/"],
  ["assets/client/", "server/"],
  ["client/", "./"],
  ["server/client/", "server/"],
  ["server-files/", "server/"],
  ["./", "../server/"],
])("builds client %s with server %s", async (client, server) => {
  expect(
    await finalConfigWarnings(ownEndpoint, "build", { client, server }),
  ).toEqual([]);
});
