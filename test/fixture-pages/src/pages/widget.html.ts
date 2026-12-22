import type { APIRoute } from "astro";

export const prerender = true;

export const GET: APIRoute = () =>
  new Response("prerendered widget endpoint", {
    headers: {
      "Content-Type": "text/html",
      "Content-Security-Policy": "script-src https://widget.example.com",
    },
  });
