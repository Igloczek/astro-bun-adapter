import { defineAction } from "astro:actions";

import { members } from "../members";

const countRun = () => ++members.runs;

export const server = {
  admin: {
    // Refused by src/middleware.ts: GHSA-3285-4h5r-3q5x reached it anyway.
    ping: defineAction({ handler: () => "admin pong" }),
  },
  // Turned away by a rewrite in src/middleware.ts: GHSA-v2f4-925c-4gpg ran
  // them anyway.
  members: {
    leave: defineAction({ handler: countRun }),
    renew: defineAction({ accept: "form", handler: countRun }),
  },
  // Refused by its exact name: GHSA-gpc7-gg9f-5q7r reached it as "purge/".
  purge: defineAction({ accept: "form", handler: () => "purged" }),
  like: defineAction({ accept: "form", handler: () => "liked" }),
};
