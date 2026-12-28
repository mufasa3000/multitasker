import type { MiddlewareHandler } from "hono";

const SAFE_METHODS = new Set(["GET", "HEAD"]);

/** The origins this app answers on: `http://127.0.0.1:<port>` and `http://localhost:<port>`. */
export function allowedOrigins(port: number): string[] {
  return [`http://127.0.0.1:${String(port)}`, `http://localhost:${String(port)}`];
}

function forbidden(): Response {
  return new Response("Forbidden", {
    status: 403,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

/**
 * Guards the unauthenticated local app against DNS rebinding (Host check, AC-5.4) and
 * cross-site request forgery (Origin/Referer check on state-changing requests, AC-5.5).
 */
export function securityMiddleware(port: number): MiddlewareHandler {
  const origins = allowedOrigins(port);
  const hosts = new Set(origins.map((origin) => origin.slice("http://".length)));

  return async (c, next) => {
    const host = c.req.header("Host");
    if (host === undefined || !hosts.has(host)) return forbidden();

    if (!SAFE_METHODS.has(c.req.method)) {
      const origin = c.req.header("Origin");
      if (origin !== undefined) {
        if (!origins.includes(origin)) return forbidden();
      } else {
        const referer = c.req.header("Referer");
        if (referer === undefined || !origins.some((own) => referer.startsWith(`${own}/`))) {
          return forbidden();
        }
      }
    }
    await next();
  };
}

export const CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'";

/** Adds `X-Content-Type-Options: nosniff` to every response and the CSP to HTML responses. */
export const securityHeaders: MiddlewareHandler = async (c, next) => {
  await next();
  c.res.headers.set("X-Content-Type-Options", "nosniff");
  if (c.res.headers.get("Content-Type")?.includes("text/html") === true) {
    c.res.headers.set("Content-Security-Policy", CONTENT_SECURITY_POLICY);
  }
};
