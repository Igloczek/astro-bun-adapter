import { getActionContext } from "astro:actions";
import { defineMiddleware } from "astro:middleware";

/** What a visitor gets instead of something for members. */
function visitorRoute(pathname: string, action: string | undefined) {
  if (action?.startsWith("members.")) return "/login";
  if (pathname === "/api/members/events") return "/api/events";
  if (pathname.startsWith("/api/members/")) return "/api/visitors/7";
}

// An app that refuses actions by name in middleware, as Astro documents. It
// must stay the last middleware: one after it hides GHSA-v2f4-925c-4gpg.
export const onRequest = defineMiddleware((context, next) => {
  const { action } = getActionContext(context);
  if (action?.name.startsWith("admin.") || action?.name === "purge") {
    return new Response("Forbidden", { status: 403 });
  }
  const rewrite = visitorRoute(context.url.pathname, action?.name);
  if (rewrite && !context.cookies.has("member")) return next(rewrite);
  return next();
});
