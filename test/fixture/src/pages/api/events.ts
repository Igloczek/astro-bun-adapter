import type { APIRoute } from "astro";

let open = 0;

// Server-sent events that stop only on `request.signal`, as many apps do. A
// timer left running after its stream closed throws and ends the process.
export const GET: APIRoute = ({ request, url }) => {
  if (url.searchParams.has("open")) return Response.json(open);
  let timer: ReturnType<typeof setInterval>;
  open++;
  request.signal.addEventListener("abort", () => {
    open--;
    clearInterval(timer);
  });
  return new Response(
    new ReadableStream({
      start(controller) {
        const send = () =>
          controller.enqueue(new TextEncoder().encode("data: tick\n\n"));
        send();
        timer = setInterval(send, 50);
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
};
