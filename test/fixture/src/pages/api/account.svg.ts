import type { APIRoute } from "astro";

export const prerender = false;

/** An image that differs per visitor, like a chart of their own data. */
export const GET: APIRoute = ({ clientAddress, cookies }) =>
  new Response(
    `<svg xmlns="http://www.w3.org/2000/svg"><title>account of ${cookies.get("user")?.value ?? "nobody"} from ${clientAddress}</title></svg>`,
    { headers: { "Content-Type": "image/svg+xml" } },
  );
