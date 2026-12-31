import { getActionContext } from "astro:actions";
import { defineMiddleware } from "astro:middleware";

// An app that refuses actions by name in middleware, as Astro documents.
export const onRequest = defineMiddleware((context, next) => {
  const { action } = getActionContext(context);
  if (action?.name.startsWith("admin.") || action?.name === "purge") {
    return new Response("Forbidden", { status: 403 });
  }
  return next();
});
