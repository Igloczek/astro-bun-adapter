import { expect, test } from "bun:test";

import type { IntegrationResolvedRoute } from "astro";

import { outputFile } from "../../src/page-files.ts";

function route(
  entrypoint: string,
  type: IntegrationResolvedRoute["type"] = "page",
  origin: IntegrationResolvedRoute["origin"] = "project",
) {
  return { entrypoint, type, origin } as IntegrationResolvedRoute;
}

const page = route("src/pages/about.astro");
const index = route("src/pages/about/index.astro");

test.each([
  // The file with "directory", "file" and "preserve".
  ["/", index, "/index.html", "/index.html", "/index.html"],
  ["", index, "/index.html", "/index.html", "/index.html"],
  ["/about", page, "/about/index.html", "/about.html", "/about.html"],
  ["/about/", page, "/about/index.html", "/about.html", "/about.html"],
  ["/about", index, "/about/index.html", "/about.html", "/about/index.html"],
  ["/404", page, "/404.html", "/404.html", "/404.html"],
  ["/a b/ż", page, "/a b/ż/index.html", "/a b/ż.html", "/a b/ż.html"],
  [
    "/old.html",
    route("src/pages/old.html.astro"),
    "/old.html/index.html",
    "/old.html.html",
    "/old.html.html",
  ],
  // An injected route is never an index route, whatever its file is called.
  [
    "/about",
    route("node_modules/pkg/index.astro", "page", "external"),
    "/about/index.html",
    "/about.html",
    "/about.html",
  ],
  [
    "/pl/about",
    route("src/pages/about/index.astro", "fallback"),
    "/pl/about/index.html",
    "/pl/about.html",
    "/pl/about/index.html",
  ],
  [
    "/feed/index.xml",
    route("src/pages/feed/index.xml.ts", "endpoint"),
    "/feed/index.xml",
    "/feed/index.xml",
    "/feed/index.xml",
  ],
  [
    "/plain/",
    route("src/pages/plain.ts", "endpoint"),
    "/plain",
    "/plain",
    "/plain",
  ],
] as const)(
  "%s is written to its file",
  (pathname, from, directory, file, preserve) => {
    expect(
      (["directory", "file", "preserve"] as const).map((format) =>
        outputFile(pathname, from, format),
      ),
    ).toEqual([directory, file, preserve]);
  },
);
