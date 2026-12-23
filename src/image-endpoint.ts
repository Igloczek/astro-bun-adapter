import { readFile, stat } from "node:fs/promises";

import type { APIRoute } from "astro";
import { imageConfig } from "astro:assets";
import {
  handleImageRequest,
  type LocalImageLoadResult,
} from "astro/assets/endpoint/shared";
import * as config from "virtual:igloczek-astro-bun-adapter:config";

import { freeSource, holdSourceBytes } from "./image-queue.js";
import { findClientImage } from "./serve-static.js";
import { removeBase } from "./shared.js";

/** Image services known to be done with a source once `transform` settles. */
const RELEASING_SERVICES = new Set([
  "astro/assets/services/sharp",
  "astro/assets/services/noop",
  "@astrojs/image-napi/service",
]);

let explained = false;

function releasesSources() {
  return RELEASING_SERVICES.has(imageConfig.service.entrypoint);
}

/**
 * Reads a local image source from the client output, under the same rules as
 * the static file handler. Nothing is requested from the site itself, so an
 * image response never holds what a page or endpoint renders for a visitor.
 */
async function loadLocalImage(
  src: string,
  requestUrl: URL,
  signal: AbortSignal,
  cleanups: (() => void)[],
): Promise<LocalImageLoadResult> {
  if (!URL.canParse(src, requestUrl.origin)) return { kind: "invalid-path" };
  const source = new URL(src, requestUrl.origin);
  if (source.origin !== requestUrl.origin) return { kind: "invalid-path" };

  const file = await findClientImage(
    config,
    removeBase(source.pathname, import.meta.env.BASE_URL),
  );
  if (!file) return { kind: "not-found" };
  let { size } = file;
  let hasRoom = false;
  while (!hasRoom) {
    const release = await holdSourceBytes(size, signal);
    if (!release) return { kind: "failed" };
    cleanups.push(release);
    // Another service may never answer, which must not block other images.
    if (!releasesSources()) {
      signal.addEventListener("abort", release, { once: true });
    }
    // A file that grew while it waited needs a turn for its new size.
    const current = await stat(file.path);
    if (signal.aborted) return { kind: "failed" };
    hasRoom = current.size <= size;
    if (!hasRoom) release();
    size = current.size;
  }
  const buffer = await readFile(file.path);
  if (releasesSources()) cleanups.unshift(() => freeSource(buffer));
  return { kind: "loaded", buffer };
}

export const GET: APIRoute = async ({ request, logger }) => {
  const cleanups: (() => void)[] = [];
  let hasLeft = false;
  try {
    const response = await handleImageRequest({
      request,
      logger,
      async loadLocalImage(src, requestUrl) {
        const result = await loadLocalImage(
          src,
          requestUrl,
          request.signal,
          cleanups,
        );
        if (result.kind === "not-found" && !explained) {
          explained = true;
          logger.warn(
            `${JSON.stringify(src.slice(0, 200))} is not a file in the client output, so it can't be optimized. To optimize an image that a route renders on demand, use its absolute URL and allow that path in \`image.remotePatterns\`. This is logged once.`,
          );
        }
        hasLeft = result.kind === "failed";
        return result;
      },
    });
    // Without a body, so it is never cached for other visitors.
    return hasLeft ? new Response(null, { status: 500 }) : response;
  } catch (error) {
    logger.error(`Could not process image request: ${String(error)}`);
    return new Response("Internal Server Error", { status: 500 });
  } finally {
    // The response has its own copy of a source that is returned unchanged.
    for (const cleanup of cleanups) cleanup();
  }
};
