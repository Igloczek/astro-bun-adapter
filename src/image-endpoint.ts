import type { APIRoute } from "astro";
import { imageConfig } from "astro:assets";
import {
  handleImageRequest,
  type LocalImageLoadResult,
} from "astro/assets/endpoint/shared";
import * as config from "virtual:igloczek-astro-bun-adapter:config";

import { freeSource, holdSourceBytes, readSource } from "./image-queue.js";
import { findClientImage } from "./serve-static.js";
import { removeBase } from "./shared.js";

/** Image services known to be done with a source once `transform` settles. */
const RELEASING_SERVICES = new Set([
  "astro/assets/services/sharp",
  "astro/assets/services/noop",
  "@astrojs/image-napi/service",
]);

let explained = false;
/** Files over the size limit that the log has named. */
const explainedFiles = new Set<string>();

interface TooLarge {
  kind: "too-large";
  name: string;
  size: number;
}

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
): Promise<LocalImageLoadResult | TooLarge> {
  if (!URL.canParse(src, requestUrl.origin)) return { kind: "invalid-path" };
  const source = new URL(src, requestUrl.origin);
  if (source.origin !== requestUrl.origin) return { kind: "invalid-path" };

  const file = await findClientImage(
    config,
    removeBase(source.pathname, import.meta.env.BASE_URL),
  );
  if (!file) return { kind: "not-found" };
  let { size } = file;
  let buffer: Buffer<ArrayBuffer> | undefined;
  let release: (() => void) | undefined;
  while (!buffer || !release) {
    if (size > config.imageSourceSizeLimit) {
      return { kind: "too-large", name: file.name, size };
    }
    release = await holdSourceBytes(size, signal);
    if (!release) return { kind: "failed" };
    cleanups.push(release);
    // A file that grew needs a turn for its new size.
    ({ buffer, size } = await readSource(file.path, size));
    if (!buffer) release();
  }
  const loaded = buffer;
  if (signal.aborted) {
    freeSource(loaded);
    return { kind: "failed" };
  }
  if (releasesSources()) {
    cleanups.unshift(() => freeSource(loaded));
  } else {
    // This service may never answer, which must not block other images.
    signal.addEventListener("abort", release, { once: true });
  }
  return { kind: "loaded", buffer: loaded };
}

export const GET: APIRoute = async ({ request, logger, cache }) => {
  const cleanups: (() => void)[] = [];
  let refusal: Response | undefined;
  let isImage = false;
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
        if (result.kind === "too-large") {
          if (!explainedFiles.has(result.name)) {
            explainedFiles.add(result.name);
            logger.warn(
              `${JSON.stringify(result.name)} in the client output is ${result.size} bytes, over the image source limit of ${config.imageSourceSizeLimit}, so it isn't loaded. Make the file smaller, or raise \`imageSourceSizeLimit\` in the adapter options and rebuild. This is logged once per file.`,
            );
          }
          refusal = new Response("Image source too large", {
            status: 413,
            headers: { "Cache-Control": "no-store" },
          });
          return { kind: "failed" };
        }
        // The visitor left. Without a body, so it is never cached for others.
        if (result.kind === "failed") {
          refusal = new Response(null, { status: 500 });
        }
        return result;
      },
    });
    isImage = !refusal && response.ok;
    return refusal ?? response;
  } catch (error) {
    logger.error(`Could not process image request: ${String(error)}`);
    return new Response("Internal Server Error", { status: 500 });
  } finally {
    // The response has its own copy of a source that is returned unchanged.
    for (const cleanup of cleanups) cleanup();
    // A route rule for this endpoint is meant for images, not for errors. An
    // app that composes its own request handler can leave the cache out.
    if (!isImage && cache?.enabled) cache.set(false);
  }
};
