import type { APIRoute } from "astro";

export const GET: APIRoute = () => {
  void Promise.reject(new Error("fixture: unawaited promise"));
  return new Response("answered");
};
