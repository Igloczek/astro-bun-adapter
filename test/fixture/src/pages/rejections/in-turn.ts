import type { APIRoute } from "astro";

async function load(ms: number, error?: string) {
  await Bun.sleep(ms);
  if (error) throw new Error(error);
  return "loaded";
}

// Two loads started together: the second fails while the first is awaited.
export const GET: APIRoute = async () => {
  const first = load(500);
  const second = load(10, "fixture: second load");
  return Response.json([await first, await second]);
};
