// Structurally based on @astrojs/node, MIT licensed by the Astro contributors.
import type { AstroIntegration, IntegrationResolvedRoute } from "astro";

import {
  normalizeUserOptions,
  PACKAGE_NAME,
  runtimeOptions,
  sessionsBase,
} from "./config.js";
import {
  checkDirectories,
  checkServerFiles,
  createServerFilesPlugin,
  type ServerFiles,
} from "./directories.js";
import {
  findImageEndpointRoute,
  imageEndpointComponent,
} from "./image-endpoint-route.js";
import { writeEntryDeclaration } from "./entry-declaration.js";
import { outputFile } from "./page-files.js";
import { STATIC_HEADERS_FILE, writeHeadersJson } from "./shared.js";
import type {
  BunAppHeadersJson,
  BunRequestContext,
  Options,
  RequestHandler,
  StaticHeaders,
  UserOptions,
} from "./types.js";
import { createConfigPlugin, SESSION_DRIVER_ID } from "./vite-plugin-config.js";

const IMAGE_ENDPOINT = `${PACKAGE_NAME}/image-endpoint.js`;
const GENERIC_IMAGE_ENDPOINT = "astro/assets/endpoint/generic";

export type {
  BunAppHeadersJson,
  BunRequestContext,
  RequestHandler,
  UserOptions,
};

export function getAdapter({
  staticHeaders,
}: Pick<UserOptions, "staticHeaders">) {
  return {
    name: PACKAGE_NAME,
    entrypointResolution: "auto" as const,
    serverEntrypoint: `${PACKAGE_NAME}/server.js`,
    previewEntrypoint: `${PACKAGE_NAME}/preview.js`,
    adapterFeatures: {
      buildOutput: "server" as const,
      middlewareMode: "classic" as const,
      staticHeaders: staticHeaders ?? false,
    },
    supportedAstroFeatures: {
      hybridOutput: "stable" as const,
      staticOutput: "stable" as const,
      serverOutput: "stable" as const,
      sharpImageService: "stable" as const,
      i18nDomains: "experimental" as const,
      envGetSecret: "stable" as const,
    },
  };
}

export default function createIntegration(
  input: UserOptions,
): AstroIntegration {
  const userOptions = normalizeUserOptions(input);
  let config: import("astro").AstroConfig | undefined;
  let routeToHeaders:
    | Map<string, { headers: Headers; route: IntegrationResolvedRoute }>
    | undefined;
  let serverOptions: Options | undefined;
  let isBuild = false;
  const serverFiles: ServerFiles = {
    written: new Set(),
    lookups: new Set(),
  };

  return {
    name: PACKAGE_NAME,
    hooks: {
      "astro:config:setup": async ({
        updateConfig,
        config: astroConfig,
        logger,
        command,
      }) => {
        config = astroConfig;
        isBuild = command === "build";
        let session = astroConfig.session;

        if (session !== false && !session?.driver) {
          logger.info("Enabling sessions with filesystem storage");
          session = {
            driver: {
              entrypoint: SESSION_DRIVER_ID,
              config: { base: sessionsBase(astroConfig, command) },
            },
            cookie: session?.cookie,
            ttl: session?.ttl,
          };
        }

        serverOptions = runtimeOptions(userOptions, astroConfig);
        updateConfig({
          build: { redirects: false },
          image: {
            endpoint: {
              route: astroConfig.image.endpoint.route ?? "_image",
              entrypoint:
                astroConfig.image.endpoint.entrypoint ??
                (command === "dev"
                  ? "astro/assets/endpoint/dev"
                  : IMAGE_ENDPOINT),
            },
          },
          session,
          vite: {
            plugins: [
              createConfigPlugin(serverOptions),
              createServerFilesPlugin(serverFiles, () => config?.build),
            ],
          },
        });
      },
      "astro:routes:resolved": ({ routes, logger }) => {
        const entrypoint = config?.image.endpoint.entrypoint;
        if (!serverOptions || !config || !entrypoint) return;
        // It reads files and never requests the site itself.
        if (entrypoint === IMAGE_ENDPOINT) return;
        // The virtual config module is generated lazily, after routes resolve.
        const route = findImageEndpointRoute(
          routes,
          imageEndpointComponent(entrypoint, config.root),
        );
        if (route) {
          serverOptions.imageEndpointRoute = route;
        } else if (config.output === "server") {
          logger.warn(
            `Could not find the image endpoint route for ${entrypoint}; its requests keep the client Host and X-Forwarded-For, and may request themselves.`,
          );
        }
      },
      "astro:build:generated": ({
        routeToHeaders: generatedRouteToHeaders,
      }) => {
        routeToHeaders = generatedRouteToHeaders;
      },
      "astro:config:done": ({ setAdapter, config: astroConfig, logger }) => {
        config = astroConfig;
        // Another integration can change the directories after this one's setup.
        if (serverOptions)
          Object.assign(
            serverOptions,
            runtimeOptions(userOptions, astroConfig),
          );
        if (
          isBuild &&
          astroConfig.image.endpoint.entrypoint === GENERIC_IMAGE_ENDPOINT
        ) {
          logger.warn(
            `image.endpoint.entrypoint is "${GENERIC_IMAGE_ENDPOINT}", which requests local images from your own site with the visitor's request headers and marks the result as public. Remove the setting if your site has private pages.`,
          );
        }
        if (
          isBuild &&
          userOptions.imageSourceSizeLimit !== undefined &&
          astroConfig.image.endpoint.entrypoint !== IMAGE_ENDPOINT
        ) {
          logger.warn(
            `imageSourceSizeLimit only applies to the adapter's own image endpoint, but image.endpoint.entrypoint is "${astroConfig.image.endpoint.entrypoint}". Unless that file uses the adapter's endpoint, the option has no effect.`,
          );
        }
        if (isBuild) checkDirectories(astroConfig.build);
        setAdapter(getAdapter(userOptions));
      },
      "astro:build:done": async () => {
        if (!config) return;
        await checkServerFiles(config.build, serverFiles);
        await writeEntryDeclaration(
          config.build.server,
          config.build.serverEntry,
        );
        if (!userOptions.staticHeaders || !config.security.csp) return;

        const headersValue: StaticHeaders = [];
        for (const [pathname, { headers, route }] of routeToHeaders ?? []) {
          const csp = headers.get("Content-Security-Policy");
          if (csp) {
            headersValue.push({
              pathname,
              file: outputFile(pathname, route, config.build.format),
              headers: [{ key: "Content-Security-Policy", value: csp }],
            });
          }
        }

        // Written even when empty: a missing file means it was not deployed.
        await writeHeadersJson(
          new URL(STATIC_HEADERS_FILE, config.outDir),
          headersValue,
        );
      },
    },
  };
}
