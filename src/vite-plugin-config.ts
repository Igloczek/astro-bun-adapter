import { fileURLToPath } from "node:url";

import type { Options, VitePlugin } from "./types.js";
import { PACKAGE_NAME, toPosix } from "./config.js";

const VIRTUAL_CONFIG_ID = "virtual:igloczek-astro-bun-adapter:config";
const RESOLVED_VIRTUAL_CONFIG_ID = `\0${VIRTUAL_CONFIG_ID}`;
/**
 * The default session driver. Astro records the driver's entrypoint in the
 * build, so a virtual ID keeps the build machine's path out of it.
 * Typed as `string` to keep the ID out of the published declarations.
 */
export const SESSION_DRIVER_ID: string =
  "virtual:igloczek-astro-bun-adapter:session-driver";
const SERVER_ENVIRONMENTS = new Set(["ssr", "prerender", "astro"]);

const UNSAFE_CHARS: Record<string, string> = {
  "<": "\\u003C",
  ">": "\\u003E",
  "\u2028": "\\u2028",
  "\u2029": "\\u2029",
};

/** A JavaScript literal for `value`, safe to embed in generated code. */
export function toLiteral(value: unknown) {
  const json = JSON.stringify(value);
  if (json === undefined) return "undefined";
  return json.replace(/[<>\u2028\u2029]/g, (char) => UNSAFE_CHARS[char]!);
}

export function createConfigPlugin(config: Options): VitePlugin {
  return {
    name: VIRTUAL_CONFIG_ID,
    configEnvironment(environmentName) {
      if (SERVER_ENVIRONMENTS.has(environmentName)) {
        return { resolve: { noExternal: [PACKAGE_NAME] } };
      }
    },
    resolveId: {
      filter: {
        id: new RegExp(`^(?:${VIRTUAL_CONFIG_ID}|${SESSION_DRIVER_ID})$`),
      },
      handler(id) {
        return id === SESSION_DRIVER_ID
          ? toPosix(
              fileURLToPath(new URL("./session-driver.js", import.meta.url)),
            )
          : RESOLVED_VIRTUAL_CONFIG_ID;
      },
    },
    load: {
      filter: { id: new RegExp(`^${RESOLVED_VIRTUAL_CONFIG_ID}$`) },
      handler() {
        return Object.entries(config)
          .map(([key, value]) => `export const ${key} = ${toLiteral(value)};`)
          .join("\n");
      },
    },
  };
}
