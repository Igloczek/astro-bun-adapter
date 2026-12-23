import type { APIRoute } from "astro";

// Streams at once, then leaves a rejection before the response is complete.
export const GET: APIRoute = () =>
  new Response(
    new ReadableStream({
      async start(controller) {
        const encoder = new TextEncoder();
        controller.enqueue(encoder.encode("started "));
        await Bun.sleep(1000);
        void Promise.reject(new Error("fixture: late promise"));
        await Bun.sleep(200);
        controller.enqueue(encoder.encode("finished"));
        controller.close();
      },
    }),
  );
