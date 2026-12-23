import type { AstroConfig } from "astro";

export interface UserOptions {
  /**
   * `standalone` starts Bun.serve automatically. `middleware` exports a Fetch
   * handler for Hono, Elysia, or a custom Bun server.
   */
  mode: "middleware" | "standalone";
  /** Disables Astro HTML streaming. */
  experimentalDisableStreaming?: boolean;
  /** Persists Astro's generated static headers for the runtime server. */
  staticHeaders?: boolean;
  /**
   * Maximum request body size in bytes. `0` or `Infinity` disables the limit.
   * When omitted, Bun's default is preserved.
   */
  bodySizeLimit?: number;
  /**
   * Maximum size in bytes of a local file that `/_image` optimizes or returns
   * at runtime; a larger one gets a `413`. `0` or `Infinity` disables the
   * limit. Remote images and images optimized during the build have none.
   * Defaults to `10485760` (10 MB).
   */
  imageSourceSizeLimit?: number;
  /** Allows multiple Bun processes to accept connections on the same port. */
  reusePort?: boolean;
  /**
   * Seconds the standalone server gets after `SIGTERM` or `SIGINT` to finish
   * in-flight requests and the app's own signal handlers before it exits.
   * Fractions are allowed; `0` exits at once. Without other listeners for
   * the signal, the process exits as soon as requests finish; with any, it
   * waits to exit by itself, which open connections nothing closes delay
   * until the timeout. Only the standalone server started by the entry uses
   * it: a custom server, or `startServer()`, handles its own signals, and
   * processes started by `supervise()` get the supervisor's deadline.
   * `ASTRO_BUN_SHUTDOWN_TIMEOUT` overrides it at runtime. Defaults to `60`.
   */
  shutdownTimeout?: number;
  /**
   * Bun's HTTP idle timeout in seconds (`0` disables it, maximum `255`).
   * When omitted, Bun's 10-second default is preserved.
   */
  idleTimeout?: number;
  /**
   * Exact proxy IPs allowed to supply `X-Forwarded-For`. Client addresses are
   * taken from the peer unless the proxy is listed.
   */
  trustedProxies?: string[];
}

export interface Options extends UserOptions {
  /** Client output directory, relative to the server output directory. */
  client: string;
  /**
   * Route Astro serves an image endpoint other than the adapter's own on,
   * without `base` (e.g. `/_image`).
   */
  imageEndpointRoute?: string;
  experimentalDisableStreaming: boolean;
  imageSourceSizeLimit: number;
  host: string | boolean;
  /** Build output directory, relative to the server output directory. */
  outDir: string;
  port: number;
  reusePort: boolean;
  /** Name of the server output directory, found by walking up at runtime. */
  server: string;
  staticHeaders: boolean;
  trustedProxies: string[];
  shutdownTimeout: number;
}

export interface BunRequestContext {
  /** Direct peer address, normally from `server.requestIP(request)?.address`. */
  clientAddress?: string;
  /**
   * Port the request was received on, normally `server.port`. Used for the
   * `localhost` origin that replaces a `Host` header not listed in
   * `security.allowedDomains`, and by image endpoints that request local
   * sources from the site, such as Astro's generic one. Defaults to `PORT`,
   * then Astro's configured `server.port`.
   */
  serverPort?: number;
  /** Values exposed as `Astro.locals`. */
  locals?: object;
}

export type RequestHandler = (
  request: Request,
  context?: BunRequestContext,
) => Promise<Response>;

export type BunAppHeadersJson = {
  pathname: string;
  headers: { key: string; value: string }[];
}[];

/** `_headers.json`: also names the client file each path was written to. */
export type StaticHeaders = (BunAppHeadersJson[number] & { file: string })[];

export type VitePlugin = NonNullable<AstroConfig["vite"]["plugins"]>[number];
