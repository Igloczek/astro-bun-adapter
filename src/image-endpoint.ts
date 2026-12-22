import type { APIRoute } from "astro";
import {
  handleImageRequest,
  type LocalImageLoadResult,
} from "astro/assets/endpoint/shared";
import * as config from "virtual:igloczek-astro-bun-adapter:config";

import { readClientFile } from "./serve-static.js";
import { removeBase, resolveClientDir } from "./shared.js";

let explained = false;

/**
 * Reads a local image source from the client output, under the same rules as
 * the static file handler. Nothing is requested from the site itself, so an
 * image response never holds what a page or endpoint renders for a visitor.
 */
async function loadLocalImage(
  src: string,
  requestUrl: URL,
): Promise<LocalImageLoadResult> {
  if (!URL.canParse(src, requestUrl.origin)) return { kind: "invalid-path" };
  const source = new URL(src, requestUrl.origin);
  if (source.origin !== requestUrl.origin) return { kind: "invalid-path" };

  const buffer = await readClientFile(
    resolveClientDir(config),
    removeBase(source.pathname, import.meta.env.BASE_URL),
  );
  return buffer ? { kind: "loaded", buffer } : { kind: "not-found" };
}

export const GET: APIRoute = async ({ request, logger }) => {
  try {
    return await handleImageRequest({
      request,
      logger,
      async loadLocalImage(src, requestUrl) {
        const result = await loadLocalImage(src, requestUrl);
        if (result.kind === "not-found" && !explained) {
          explained = true;
          logger.warn(
            `${JSON.stringify(src.slice(0, 200))} is not a file in the client output, so it can't be optimized. To optimize an image that a route renders on demand, use its absolute URL and allow that path in \`image.remotePatterns\`. This is logged once.`,
          );
        }
        return result;
      },
    });
  } catch (error) {
    logger.error(`Could not process image request: ${String(error)}`);
    return new Response("Internal Server Error", { status: 500 });
  }
};
