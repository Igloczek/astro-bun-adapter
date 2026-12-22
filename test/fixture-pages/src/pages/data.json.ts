import type { APIRoute } from "astro";

export const prerender = true;

export const GET: APIRoute = () =>
  new Response("{}", {
    headers: {
      "Content-Type": "application/json",
      "Content-Security-Policy": "script-src https://data.example.com",
    },
  });
