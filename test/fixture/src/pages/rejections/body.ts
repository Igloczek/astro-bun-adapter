import type { APIRoute } from "astro";

// Starts reading the body and looks something else up before awaiting it.
export const POST: APIRoute = async ({ request }) => {
  const body = request.formData();
  await Bun.sleep(1000);
  return Response.json([...(await body).keys()]);
};
