import { getCollection } from "astro:content";

// `content: false` needs Astro 7.5's experimental.collectionStorageDrivers.
export async function GET() {
  const notes = await getCollection({ name: "notes", content: false });
  return Response.json(
    notes.map(({ id, data, body, rendered }) => ({
      id,
      title: data.title,
      body: body !== undefined,
      rendered: rendered !== undefined,
    })),
  );
}
