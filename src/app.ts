/**
 * Express application factory.
 *
 * Builds the Express (v5) application, mounts the versioned API router, and
 * registers not-found and error-handling middleware. Importing this module
 * has no side effects: src/server.ts connects to MongoDB and listens. Business
 * logic and DB access live in the service/model layers, not here.
 *
 * Middleware order (Lab 10):
 *   security headers → API rate limit (per IP) → JSON body parsing
 *   → no-store on /reservations → API router (per-route auth, write limit,
 *   sanitization, authorization) → JSON 404 for any other /api path
 *   → compiled frontend (production only) → 404 → errorHandler
 */
import express from "express";
import type { Request, Response, Express } from "express";

import { getRateLimitConfig } from "./config/env.js";
import type { RateLimitConfig } from "./config/env.js";
import { jsonBodyParser } from "./middleware/bodyParsing.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { createFrontendRouter } from "./middleware/frontend.js";
import { createRateLimiters } from "./middleware/rateLimit.js";
import { noStore, securityHeaders } from "./middleware/securityHeaders.js";
import { createApiRouter } from "./routes/index.js";

const API_PREFIX = "/api/v1" as const;

export interface AppOptions {
  /**
   * Rate limits for this app instance; defaults to getRateLimitConfig().
   * Tests pass explicit values; every instance has its own counters.
   */
  rateLimits?: RateLimitConfig;
  /**
   * Absolute path of the compiled client to serve at `/`; omitted in
   * development and tests, where the app is API-only.
   */
  frontendDirectory?: string;
  /**
   * Number of reverse proxies in front of the app (default 0: the client
   * address is the socket address and X-Forwarded-For is ignored).
   */
  trustedProxyHops?: number;
}

/** 404 for unmatched routes. */
function notFound(_req: Request, res: Response): void {
  res.status(404).json({ error: "Not Found" });
}

export function createApp(options: AppOptions = {}): Express {
  const app: Express = express();
  const limiters = createRateLimiters(
    options.rateLimits ?? getRateLimitConfig(),
  );

  // X-Forwarded-For is client-controlled except for the entries appended by
  // our own proxies, so only an exact hop count is ever trusted, never
  // `true`. With 0 hops the header is ignored.
  const trustedProxyHops = options.trustedProxyHops ?? 0;
  app.set("trust proxy", trustedProxyHops === 0 ? false : trustedProxyHops);
  app.disable("x-powered-by");
  app.use(securityHeaders);

  app.use(API_PREFIX, limiters.api);
  app.use(jsonBodyParser);
  app.use(`${API_PREFIX}/reservations`, noStore);

  app.use(
    API_PREFIX,
    createApiRouter({ reservationWriteLimiter: limiters.reservationWrites }),
  );

  // Unknown API paths are always JSON 404s, never the frontend's page.
  app.use("/api", notFound);
  if (options.frontendDirectory !== undefined) {
    app.use(createFrontendRouter(options.frontendDirectory));
  }
  app.use(notFound);

  // Centralized error handling: formats every error response (registered
  // last so it sees errors from routes, controllers, and body parsing).
  app.use(errorHandler);

  return app;
}
