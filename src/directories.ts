import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { AstroConfig } from "astro";

import { PACKAGE_NAME } from "./config.js";
import { isInside, isSameFile } from "./shared.js";
import type { VitePlugin } from "./types.js";

type BuildDirectories = Pick<AstroConfig["build"], "client" | "server">;

/** What the server build wrote. */
export interface ServerFiles {
  written: Set<string>;
  /** The files with the code that finds the server directory by its name. */
  lookups: Set<string>;
}

const ADVICE =
  "remove build.client and build.server from your Astro config to use the default directories, `./client/` and `./server/`, or set them to separate ones. Then delete the old build output, also where the app is deployed, and build again.";
// Part of the error in `resolveServerDir`. It is in every copy of the adapter.
const LOOKUP_TEXT = "Could not find the server directory";

function resolveDirectories(build: BuildDirectories) {
  return {
    client: path.resolve(fileURLToPath(build.client)),
    server: path.resolve(fileURLToPath(build.server)),
  };
}

/** The build output can be copied to a case-insensitive file system. */
function isInsideAnyCase(root: string, candidate: string) {
  return isInside(root.toLowerCase(), candidate.toLowerCase());
}

function overlapProblem(client: string, server: string) {
  if (client === server)
    return "build.client and build.server are the same directory.";
  if (client.toLowerCase() === server.toLowerCase())
    return "build.client and build.server differ only in letter case.";
  if (isInside(client, server))
    return "The build.server directory is inside build.client.";
  return "The build.server directory is inside build.client when letter case is ignored.";
}

export function checkDirectories(build: BuildDirectories) {
  const { client, server } = resolveDirectories(build);
  if (isInsideAnyCase(client, server))
    throw new Error(
      `[${PACKAGE_NAME}] ${overlapProblem(client, server)} To fix this, ${ADVICE}`,
    );
}

/** Collects every file the server build writes. */
export function createServerFilesPlugin(
  { written, lookups }: ServerFiles,
  getBuild: () => BuildDirectories | undefined,
): VitePlugin {
  return {
    name: `${PACKAGE_NAME}:server-files`,
    writeBundle(options, bundle) {
      const build = getBuild();
      if (this.environment.name !== "ssr" || !build) return;
      const directory = options.dir ?? resolveDirectories(build).server;
      for (const output of Object.values(bundle)) {
        const file = path.resolve(directory, output.fileName);
        written.add(file);
        if (output.type === "chunk" && output.code.includes(LOOKUP_TEXT))
          lookups.add(file);
      }
    },
  };
}

function parentDirectories(file: string) {
  const parents: string[] = [];
  let current = file;
  while (path.dirname(current) !== current) {
    current = path.dirname(current);
    parents.push(current);
  }
  return parents;
}

/**
 * The server finds its directory by walking up to the first one with its name,
 * so a folder in it with the same name moves the client directory as well.
 */
function possibleClientDirectories(
  { client, server }: ReturnType<typeof resolveDirectories>,
  { written, lookups }: ServerFiles,
) {
  const sameName = [...(lookups.size > 0 ? lookups : written)]
    .flatMap(parentDirectories)
    .filter(
      (parent) =>
        isInside(server, parent) &&
        path.basename(parent) === path.basename(server),
    );
  const relative = path.relative(server, client);
  return new Set([
    client,
    ...sameName.map((directory) => path.resolve(directory, relative)),
  ]);
}

/** Stops the build when a file of the server was left in the client output. */
export async function checkServerFiles(
  build: BuildDirectories,
  serverFiles: ServerFiles,
) {
  const { client, server } = resolveDirectories(build);
  const parents = new Map<string, string>();
  for (const file of serverFiles.written) {
    // Astro moves the assets of the server build to the client output.
    if (!existsSync(file)) continue;
    for (const parent of [
      ...parentDirectories(await realpath(file)),
      ...parentDirectories(file),
    ])
      parents.set(parent, file);
  }
  for (const directory of possibleClientDirectories(
    { client, server },
    serverFiles,
  )) {
    for (const [parent, file] of parents) {
      const isClient =
        parent === directory || (await isSameFile(parent, directory));
      if (!isClient && parent.toLowerCase() !== directory.toLowerCase())
        continue;
      const name = path.relative(server, file);
      const problem =
        directory === client
          ? `The server file "${name}" ${isClient ? "was written inside build.client" : "would be inside build.client when letter case is ignored"}.`
          : `A folder inside build.server is also named "${path.basename(server)}", so the server would look for client files in "${path.relative(server, directory)}", next to the server file "${name}"${isClient ? "" : " when letter case is ignored"}.`;
      throw new Error(
        `[${PACKAGE_NAME}] ${problem} Do not deploy this build output. If a setting such as \`build.serverEntry\` or \`chunkFileNames\` puts the file there, change that one. Otherwise, ${ADVICE}`,
      );
    }
  }
}
