import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";

// Astro 7.5+ only: SQLite collection storage, read on demand by the server.
// Elsewhere the collection stays in Astro's bundled data store.
const database = process.env.FIXTURE_COLLECTION_DB;
const storage = database
  ? (await import("@astrojs/collection-storage-sqlite")).sqlite({
      url: database,
    })
  : undefined;

const notes = defineCollection({
  loader: glob({ pattern: "**/*.md", base: "./src/notes" }),
  ...(storage ? { storage } : {}),
});

export const collections = { notes };
