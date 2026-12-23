import type { APIRoute } from "astro";

/** A route that calls another service, as most server apps do. */
export const GET: APIRoute = async () => {
  const response = await fetch(`${process.env.FIXTURE_SERVICE_URL}/api/status`);
  return new Response(await response.text(), { status: response.status });
};
