import type { APIRoute } from "astro";

export const GET: APIRoute = async ({ session, url }) => {
  if (url.searchParams.has("login")) session!.set("user", "ada");
  const size = Number(url.searchParams.get("size"));
  if (size) session!.set("value", "x".repeat(size));
  return Response.json({ user: (await session!.get("user")) ?? null });
};
