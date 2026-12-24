import { fileURLToPath } from "node:url";

import { defineConfig, memoryCache } from "astro/config";
import bun from "@igloczek/astro-bun-adapter";

const mode =
  process.env.ADAPTER_MODE === "middleware" ? "middleware" : "standalone";

const imageRoute = process.env.FIXTURE_IMAGE_ROUTE;
// Astro's own image endpoints, e.g. astro/assets/endpoint/node, which apps
// can opt into instead of the adapter's default.
const imageEntrypoint = process.env.FIXTURE_IMAGE_ENTRYPOINT;
// Astro 7.5+ only: the @astrojs/image-napi service instead of Sharp, and
// SQLite collection storage (src/content.config.ts).
const napiService = process.env.FIXTURE_IMAGE_NAPI
  ? (await import("@astrojs/image-napi")).napiImageService()
  : undefined;
const collectionStorage = Boolean(process.env.FIXTURE_COLLECTION_DB);

const directories = {
  ...(process.env.FIXTURE_SERVER_DIR
    ? { server: `./${process.env.FIXTURE_SERVER_DIR}/` }
    : {}),
  ...(process.env.FIXTURE_CLIENT_DIR
    ? { client: process.env.FIXTURE_CLIENT_DIR }
    : {}),
};

export default defineConfig({
  output: "server",
  ...(process.env.FIXTURE_OUT_DIR
    ? { outDir: process.env.FIXTURE_OUT_DIR }
    : {}),
  ...(process.env.FIXTURE_BASE ? { base: process.env.FIXTURE_BASE } : {}),
  image: {
    // A remote host allowed by name, as most apps that load remote images do.
    domains: ["cdn.example.com"],
    dangerouslyProcessSVG: Boolean(process.env.FIXTURE_NO_IMAGE_LIMIT),
    // The app's own on-demand images, by their absolute URL.
    remotePatterns: [
      { protocol: "http", hostname: "127.0.0.1", pathname: "/api/**" },
    ],
    ...(imageRoute
      ? {
          endpoint: { route: imageRoute },
          service: { entrypoint: "./src/image-service.ts" },
        }
      : imageEntrypoint
        ? { endpoint: { entrypoint: imageEntrypoint } }
        : napiService
          ? { service: napiService }
          : {}),
  },
  ...(process.env.FIXTURE_IMAGE_CACHE
    ? {
        cache: { provider: memoryCache() },
        routeRules: { [imageRoute!]: { maxAge: 300 } },
      }
    : {}),
  ...(collectionStorage
    ? { experimental: { collectionStorageDrivers: true } }
    : {}),
  integrations: [
    {
      name: "fixture-renderer",
      hooks: {
        "astro:config:setup": ({ addRenderer, config, updateConfig }) => {
          // Integrations run after the adapter's own setup.
          if (process.env.FIXTURE_LATE_DIRS) {
            updateConfig({
              build: {
                client: new URL(directories.client!, config.outDir),
                server: new URL(directories.server!, config.outDir),
              },
            });
          }
          addRenderer({
            name: "fixture-renderer",
            serverEntrypoint: fileURLToPath(
              new URL("./src/renderer.ts", import.meta.url),
            ),
          });
        },
      },
    },
  ],
  adapter: bun({
    mode,
    bodySizeLimit: 1024 * 1024,
    ...(process.env.FIXTURE_NO_IMAGE_LIMIT ? { imageSourceSizeLimit: 0 } : {}),
    staticHeaders: true,
    trustedProxies: ["127.0.0.1", "::1"],
  }),
  // "preserve" writes src/pages/404/index.astro to 404/index.html; the other
  // formats always write 404.html.
  build: {
    ...(process.env.FIXTURE_LATE_DIRS
      ? { client: "./chunks/", server: "./" }
      : directories),
    format:
      process.env.FIXTURE_BUILD_FORMAT === "preserve"
        ? "preserve"
        : "directory",
  },
  // Astro 7.5+ only: older releases have no serverIslands option.
  ...(process.env.FIXTURE_ISLAND_PREFIX
    ? { serverIslands: { routePrefix: process.env.FIXTURE_ISLAND_PREFIX } }
    : {}),
  security: {
    csp: !process.env.FIXTURE_NO_CSP,
    allowedDomains: [
      { hostname: "127.0.0.1" },
      { hostname: "cringe-o-meter.com" },
    ],
  },
  server: {
    host: "127.0.0.1",
    port: 4321,
    headers: { "x-adapter-preview": "active" },
  },
  trailingSlash: "never",
  // Source folders in the chunk names, some named like the output directories.
  ...(process.env.FIXTURE_CHUNK_FOLDERS
    ? {
        vite: {
          build: {
            rolldownOptions: {
              output: {
                chunkFileNames: ({ moduleIds, name }) => {
                  if (moduleIds.some((id) => id.includes("astro-bun-adapter")))
                    return "chunks/[name]_[hash].mjs";
                  const folder = name.length % 2 ? "server" : "client";
                  return `chunks/lib/${folder}/[name]_[hash].mjs`;
                },
              },
            },
          },
        },
      }
    : {}),
  // One chunk for all of Astro, as an app might configure: workers must still
  // watch their supervisor before the app loads.
  ...(process.env.FIXTURE_VENDOR_CHUNK
    ? {
        vite: {
          build: {
            rolldownOptions: {
              output: {
                manualChunks: (id: string) =>
                  id.includes("/node_modules/astro/")
                    ? "astro-vendor"
                    : undefined,
              },
            },
          },
        },
      }
    : {}),
});
