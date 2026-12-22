import type { AstroConfig, IntegrationResolvedRoute } from "astro";

type BuildFormat = AstroConfig["build"]["format"];

// Astro writes these to `404.html` even with `build.format: "directory"`.
const STATUS_PAGES = new Set(["/404", "/500", "/3xx"]);

/** Astro's own rule; it never treats an injected route as an index route. */
function isIndexRoute({ origin, entrypoint }: IntegrationResolvedRoute) {
  return origin === "project" && /(?:^|\/)index\.[^./]+$/.test(entrypoint);
}

/**
 * The file in the client output, such as `/about/index.html`, that Astro
 * writes a prerendered path to.
 */
export function outputFile(
  pathname: string,
  route: IntegrationResolvedRoute,
  format: BuildFormat,
) {
  const name = pathname.replace(/^\/?/, "/").replace(/\/$/, "");
  let file = `${name}/index.html`;
  if (route.type === "endpoint") {
    file = name;
  } else if (
    name &&
    (format === "file" ||
      (format === "preserve" && !isIndexRoute(route)) ||
      (format === "directory" && STATUS_PAGES.has(pathname)))
  ) {
    file = `${name}.html`;
  }
  return decodeURIComponent(new URL(encodeURI(file), "file:///").pathname);
}
