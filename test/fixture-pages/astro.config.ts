import bun from "@igloczek/astro-bun-adapter";
import { defineConfig, type AstroUserConfig } from "astro/config";

// Built once for every trailingSlash, build format and base.
export default defineConfig({
  output: "server",
  trailingSlash: process.env
    .FIXTURE_TRAILING_SLASH as AstroUserConfig["trailingSlash"],
  build: {
    format: process.env.FIXTURE_BUILD_FORMAT as NonNullable<
      AstroUserConfig["build"]
    >["format"],
  },
  ...(process.env.FIXTURE_BASE ? { base: process.env.FIXTURE_BASE } : {}),
  adapter: bun({
    mode:
      process.env.ADAPTER_MODE === "middleware" ? "middleware" : "standalone",
    staticHeaders: true,
  }),
  security: { csp: true },
});
