import type { APIRoute } from "astro";

/** An image kept on another host. */
export const GET: APIRoute = ({ redirect }) =>
  redirect(`${process.env.FIXTURE_SERVICE_URL}/api/remote.png`, 302);
