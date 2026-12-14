/**
 * Serves the compiled React client (client/dist) in production, so the UI and
 * /api/v1 share one origin and no CORS configuration is needed. Mounted by
 * src/app.ts only when a frontend directory is configured; in development the
 * Vite dev server serves the client instead.
 *
 * - Hashed build assets (/assets/*) are cached for a year; everything else is
 *   revalidated, so a deployment is picked up on the next page load.
 * - GET/HEAD requests for a page (no file extension) get index.html. Missing
 *   files fall through to the app's JSON 404 instead of receiving HTML.
 * - /api never reaches this router (src/app.ts answers it first).
 */
import path from "node:path";

import express, { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import helmet from "helmet";

/**
 * Replaces the API's deny-all policy for pages and assets. Only same-origin
 * scripts, styles, images, and API calls are allowed: no inline code, no
 * third parties, no framing, and no native form posts (the forms submit
 * through fetch).
 */
const frontendContentSecurityPolicy = helmet.contentSecurityPolicy({
  useDefaults: false,
  directives: {
    defaultSrc: ["'none'"],
    scriptSrc: ["'self'"],
    styleSrc: ["'self'"],
    imgSrc: ["'self'"],
    connectSrc: ["'self'"],
    baseUri: ["'none'"],
    formAction: ["'none'"],
    frameAncestors: ["'none'"],
  },
});

/** @param directory - Absolute path of the client build (has index.html). */
export function createFrontendRouter(directory: string): Router {
  const router: Router = Router();

  router.use(frontendContentSecurityPolicy);
  router.use(
    "/assets",
    express.static(path.join(directory, "assets"), {
      immutable: true,
      index: false,
      maxAge: "1y",
      redirect: false,
    }),
  );
  router.use(express.static(directory, { index: false, redirect: false }));
  router.use((req: Request, res: Response, next: NextFunction): void => {
    const isRead = req.method === "GET" || req.method === "HEAD";
    if (!isRead || path.posix.basename(req.path).includes(".")) {
      next();
      return;
    }
    res.sendFile("index.html", { root: directory });
  });

  return router;
}
