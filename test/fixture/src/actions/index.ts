import { defineAction } from "astro:actions";

export const server = {
  admin: {
    // Refused by src/middleware.ts: GHSA-3285-4h5r-3q5x reached it anyway.
    ping: defineAction({ handler: () => "admin pong" }),
  },
};
