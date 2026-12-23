interface ImportMetaEnv {
  /** Astro's `base`, inlined into the server build. */
  readonly BASE_URL: string;
}

declare module "virtual:igloczek-astro-bun-adapter:config" {
  import type { Options } from "./types.js";

  export const bodySizeLimit: Options["bodySizeLimit"];
  export const client: Options["client"];
  export const experimentalDisableStreaming: Options["experimentalDisableStreaming"];
  export const host: Options["host"];
  export const imageSourceSizeLimit: Options["imageSourceSizeLimit"];
  export const imageEndpointRoute: Options["imageEndpointRoute"];
  export const idleTimeout: Options["idleTimeout"];
  export const mode: Options["mode"];
  export const outDir: Options["outDir"];
  export const port: Options["port"];
  export const reusePort: Options["reusePort"];
  export const server: Options["server"];
  export const shutdownTimeout: Options["shutdownTimeout"];
  export const staticHeaders: Options["staticHeaders"];
  export const trustedProxies: Options["trustedProxies"];
}

/** Only what the image endpoint reads, as resolved for the server build. */
declare module "astro:assets" {
  export const imageConfig: { service: { entrypoint: string } };
}
