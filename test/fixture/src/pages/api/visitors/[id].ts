import type { APIRoute } from "astro";

// The route an endpoint is told it runs for, after a rewrite too.
export const GET: APIRoute = ({ params, request, routePattern, url }) =>
  Response.json({
    params,
    request: new URL(request.url).pathname,
    routePattern,
    url: url.pathname,
  });
