import { defineAction } from "astro:actions";

export const server = {
  admin: {
    // Refused by src/middleware.ts: GHSA-3285-4h5r-3q5x reached it anyway.
    ping: defineAction({ handler: () => "admin pong" }),
  },
  // Refused by its exact name: GHSA-gpc7-gg9f-5q7r reached it as "purge/".
  purge: defineAction({ accept: "form", handler: () => "purged" }),
  like: defineAction({ accept: "form", handler: () => "liked" }),
};
