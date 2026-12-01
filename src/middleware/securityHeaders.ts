/**
 * HTTP security headers (Lab 10, CH-12), built on helmet.
 *
 * The API serves only JSON, so its Content-Security-Policy allows nothing to
 * load and nothing to frame it. Helmet's other defaults stay on: HSTS,
 * X-Content-Type-Options: nosniff, Referrer-Policy: no-referrer,
 * Cross-Origin-Opener/Resource-Policy: same-origin, X-Frame-Options, and no
 * X-Powered-By. No CORS headers are added: the browser reaches the API
 * same-origin through the Vite proxy, so cross-origin reads stay blocked.
 */
import helmet from "helmet";
import type { NextFunction, Request, RequestHandler, Response } from "express";

export const securityHeaders: RequestHandler = helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'none'"],
      frameAncestors: ["'none'"],
    },
  },
});

/** Per-user reservation data must not be stored by browsers or proxies. */
export function noStore(
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  res.set("Cache-Control", "no-store");
  next();
}
