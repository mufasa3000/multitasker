import type { Context } from "hono";

/** True when the request was issued by htmx and expects an HTML fragment back. */
export function isHtmxRequest(c: Context): boolean {
  return c.req.header("HX-Request") === "true";
}
