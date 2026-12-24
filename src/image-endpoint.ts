import type { APIContext, APIRoute } from "astro";
import { imageConfig } from "astro:assets";
import {
  handleImageRequest,
  type LocalImageLoadResult,
} from "astro/assets/endpoint/shared";
import * as config from "virtual:igloczek-astro-bun-adapter:config";

import {
  explainFailure,
  IMAGE_NAME,
  NOT_AN_IMAGE,
  TOO_SHORT,
  type Failure,
  type Source,
} from "./image-failure.js";
import { freeSource, holdSourceBytes, readSource } from "./image-queue.js";
import { findClientImage, refusedType } from "./serve-static.js";
import { removeBase } from "./shared.js";

/** Image services known to be done with a source once `transform` settles. */
const RELEASING_SERVICES = new Set([
  "astro/assets/services/sharp",
  "astro/assets/services/noop",
  "@astrojs/image-napi/service",
]);

/** What the log has said once: a cause, and a file or type of file. */
const logged = new Set<string>();

function isFirst(cause: string, subject = "") {
  const key = JSON.stringify([cause, subject]);
  if (logged.has(key)) return false;
  logged.add(key);
  return true;
}

interface TooLarge {
  kind: "too-large";
  name: string;
  size: number;
}

interface NotAnImage {
  kind: "not-an-image";
  name: string;
}

const STATUS_TEXT = {
  400: "Invalid request",
  404: "Not Found",
  500: "Internal Server Error",
};

/** The file or the site's config can change, so an answer is never stored. */
function answer(status: keyof typeof STATUS_TEXT) {
  return new Response(STATUS_TEXT[status], {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function refuse(
  { status, cause, level }: Failure,
  name: string,
  logger: APIContext["logger"],
) {
  if (isFirst(cause.split(": ", 1)[0]!, name)) {
    logger[level](
      `${JSON.stringify(name)} in the client output ${cause} This is logged once per file.`,
    );
  }
  return answer(status);
}

/** Reads a size as the image services do. */
function isNegative(size: string | null) {
  return size !== null && Number.parseInt(size) < 0;
}

/** How the services start a warning about a file that they pass on unchanged. */
const UNCHANGED_FILE = [
  "Astro could not optimize image ",
  "Astro expected an SVG for ",
];

/**
 * The rest of such a warning can hold values from the request, so only its
 * start is remembered.
 */
function logOncePerFile(
  logger: APIContext["logger"],
  href: string | null,
  fileName: () => string | undefined,
): APIContext["logger"] {
  return {
    info: (message) => logger.info(message),
    error: (message) => logger.error(message),
    warn(message) {
      const name = fileName();
      const cause = UNCHANGED_FILE.find((start) =>
        message.startsWith(`${start}"${href}"`),
      );
      if (!name || !cause) return logger.warn(message);
      if (isFirst(cause, name)) {
        logger.warn(`${message} This is logged once per file.`);
      }
    },
  };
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
): Promise<
  | Exclude<LocalImageLoadResult, { kind: "loaded" }>
  | { kind: "loaded"; buffer: Buffer; name: string }
  | TooLarge
  | NotAnImage
> {
  if (!URL.canParse(src, requestUrl.origin)) return { kind: "invalid-path" };
  const source = new URL(src, requestUrl.origin);
  if (source.origin !== requestUrl.origin) return { kind: "invalid-path" };

  const file = await findClientImage(
    config,
    removeBase(source.pathname, import.meta.env.BASE_URL),
  );
  if (!file) return { kind: "not-found" };
  let { size } = file;
  if (size < TOO_SHORT && !IMAGE_NAME.test(file.name)) {
    return { kind: "not-an-image", name: file.name };
  }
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
  return { kind: "loaded", buffer: loaded, name: file.name };
}

export const GET: APIRoute = async ({ request, logger, cache }) => {
  const cleanups: (() => void)[] = [];
  let refusal: Response | undefined;
  let source: Source | undefined;
  const query = new URL(request.url).searchParams;
  let isImage = false;
  try {
    // No image service can make an image with a negative size.
    if (isNegative(query.get("w")) || isNegative(query.get("h"))) {
      if (isFirst("negative size")) {
        logger.warn(
          "An image was requested with a negative width or height, which no image service can make. If a page of your site does this, correct the size there. This is logged once.",
        );
      }
      return answer(400);
    }
    const response = await handleImageRequest({
      request,
      logger: logOncePerFile(logger, query.get("href"), () => source?.name),
      async loadLocalImage(src, requestUrl) {
        const result = await loadLocalImage(
          src,
          requestUrl,
          request.signal,
          cleanups,
        );
        const type =
          result.kind === "not-found" &&
          refusedType(new URL(src, requestUrl.origin).pathname);
        if (type && isFirst("refused type", type)) {
          logger.warn(
            `${JSON.stringify(src.slice(0, 200))} was requested as an image, but ${type} files are not image sources. This is logged once per type of file.`,
          );
        }
        if (result.kind === "not-found" && !type && isFirst("not found")) {
          logger.warn(
            `${JSON.stringify(src.slice(0, 200))} is not a file in the client output, so it can't be optimized. To optimize an image that a route renders on demand, use its absolute URL and allow that path in \`image.remotePatterns\`. This is logged once.`,
          );
        }
        if (result.kind === "too-large") {
          if (isFirst("too large", result.name)) {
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
        if (result.kind === "not-an-image") {
          refusal = refuse(NOT_AN_IMAGE, result.name, logger);
          return { kind: "failed" };
        }
        if (result.kind === "loaded") {
          source = {
            name: result.name,
            size: result.buffer.length,
            isServiceKnown: releasesSources(),
          };
        }
        return result;
      },
    });
    isImage = !refusal && response.ok;
    return refusal ?? response;
  } catch (error) {
    const failure = source && explainFailure(error, source, query);
    if (source && failure) return refuse(failure, source.name, logger);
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
