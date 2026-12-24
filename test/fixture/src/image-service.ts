import sharp from "astro/assets/services/sharp";
import type { LocalImageService } from "astro";

// Path-aware local service: it only accepts requests at the configured
// endpoint route, so adapters must pass the original request URL to parseURL.
// It keeps the sources it was given, as a service with its own cache does.
const kept: Uint8Array[] = [];

const service: LocalImageService = {
  ...sharp,
  async transform(source, ...rest) {
    kept.push(source);
    if (kept.some(({ buffer }) => (buffer as ArrayBuffer).detached)) {
      throw new Error("a source this service keeps was freed");
    }
    return sharp.transform(source, ...rest);
  },
  parseURL(url, imageConfig, ...rest) {
    if (!url.pathname.endsWith("/images")) return undefined;
    return sharp.parseURL(url, imageConfig, ...rest);
  },
};

export default service;
