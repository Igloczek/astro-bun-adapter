import { existsSync } from "node:fs";
import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { BaseApp } from "astro/app";

import type { BunAppHeadersJson, Options, StaticHeaders } from "./types.js";
import { PACKAGE_NAME } from "./config.js";

export const STATIC_HEADERS_FILE = "_headers.json";

/** Where Bun puts the files of an executable: `B:/~BUN/` on Windows. */
const EMBEDDED_URL = /^file:\/\/\/(\$bunfs|B:\/~BUN)\//;

export function resolveServerDir(
  options: Options,
  entryUrl: string = import.meta.url,
): string {
  // `server` is the server output directory's name. Walk file-system paths,
  // not URLs: a name like "my server" is percent-encoded in a URL.
  const serverFolder = options.server;
  let serverDir = path.dirname(fileURLToPath(entryUrl));

  while (path.basename(serverDir) !== serverFolder) {
    const parent = path.dirname(serverDir);
    if (parent === serverDir) {
      const advice = EMBEDDED_URL.test(entryUrl)
        ? "In an executable, the server needs its client files and Bun 1.5 or newer: build it with a command such as `bun compile ./dist/server/entry.mjs --asset dist/client`, or with your own server file as the entry, without `--no-aot`. `bun build --compile` only works with `--aot`."
        : `Keep the built server entry inside a "${serverFolder}" directory when relocating or bundling the Astro output.`;
      throw new Error(
        `[${PACKAGE_NAME}] Could not find the server directory "${serverFolder}" by walking up from "${entryUrl}". ${advice}`,
      );
    }
    serverDir = parent;
  }

  return serverDir;
}

export function resolveClientDir(
  options: Options,
  entryUrl: string = import.meta.url,
): string {
  // `client` is relative to the server output directory, such as "../client".
  const serverDir = resolveServerDir(options, entryUrl);
  return `${path.resolve(serverDir, options.client)}${path.sep}`;
}

export function isInside(root: string, candidate: string) {
  return candidate === root || candidate.startsWith(`${root}${path.sep}`);
}

/** Whether two paths are one file, also when only their letter case differs. */
export async function isSameFile(first: string, second: string) {
  const [a, b] = await Promise.all(
    [first, second].map((file) =>
      stat(file, { bigint: true }).catch(() => undefined),
    ),
  );
  return a !== undefined && a.dev === b?.dev && a.ino === b.ino;
}

/** Strips Astro's `base` from a URL path that starts with it. */
export function removeBase(pathname: string, base: string) {
  const prefix = base.replace(/\/$/, "");
  return prefix && pathname.startsWith(`${prefix}/`)
    ? pathname.slice(prefix.length)
    : pathname;
}

export function resolveOutputDir(options: Options): string {
  return path.resolve(resolveServerDir(options), options.outDir);
}

function isHeadersJson(value: unknown): value is BunAppHeadersJson {
  return (
    Array.isArray(value) &&
    value.every(
      (entry) =>
        typeof entry === "object" &&
        entry !== null &&
        "pathname" in entry &&
        typeof entry.pathname === "string" &&
        "headers" in entry &&
        Array.isArray(entry.headers) &&
        entry.headers.every((header: unknown) => {
          if (typeof header !== "object" || header === null) return false;
          const record = header as Record<string, unknown>;
          return (
            typeof record.key === "string" && typeof record.value === "string"
          );
        }),
    )
  );
}

function namesFile(
  entry: BunAppHeadersJson[number],
): entry is StaticHeaders[number] {
  return "file" in entry && typeof entry.file === "string";
}

export async function readHeadersJson(
  outDir: string | URL,
): Promise<StaticHeaders | undefined> {
  const file = Bun.file(
    outDir instanceof URL
      ? new URL(STATIC_HEADERS_FILE, outDir)
      : path.join(outDir, STATIC_HEADERS_FILE),
  );
  if (!(await file.exists())) return undefined;

  try {
    const value: unknown = JSON.parse(await file.text());
    if (!isHeadersJson(value)) throw new Error("unexpected data shape");
    const ignored = value.filter((entry) => !namesFile(entry));
    if (ignored.length > 0) {
      console.warn(
        `[${PACKAGE_NAME}] Ignoring the entries in ${STATIC_HEADERS_FILE} without a "file": ${ignored.map(({ pathname }) => pathname).join(", ")}. Add the path in the client output, such as "/about/index.html".`,
      );
    }
    return value.filter(namesFile);
  } catch (error) {
    console.error(
      `[${PACKAGE_NAME}] Could not parse ${STATIC_HEADERS_FILE}: ${(error as Error).message}`,
    );
    return undefined;
  }
}

/**
 * Prerendered pages get their CSP only from `_headers.json`. The build always
 * writes it when CSP is on, so an app without the file was deployed without it.
 */
export function warnMissingHeaders(
  app: Pick<BaseApp, "manifest">,
  options: Options,
) {
  const { csp, routes } = app.manifest;
  const hasPages = routes.some(
    ({ routeData }) => routeData.prerender && routeData.type === "page",
  );
  if (!options.staticHeaders || !csp || !hasPages) return;
  const outDir = resolveOutputDir(options);
  if (existsSync(path.join(outDir, STATIC_HEADERS_FILE))) return;
  console.warn(
    `[${PACKAGE_NAME}] ${STATIC_HEADERS_FILE} is missing from ${outDir}, so prerendered pages are sent without their Content Security Policy (CSP). Deploy it with the rest of the build output. With \`bun compile\`, embed it, such as with \`--asset dist/${STATIC_HEADERS_FILE}\`.`,
  );
}

export async function writeHeadersJson(output: URL, value: StaticHeaders) {
  // With both build directories elsewhere, nothing else creates `outDir`.
  await mkdir(new URL(".", output), { recursive: true });
  await writeFile(output, JSON.stringify(value, null, 2), "utf8");
}
