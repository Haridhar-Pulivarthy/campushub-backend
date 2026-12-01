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
 *   sanitization, authorization) → 404 → errorHandler
 */
import express from "express";
import type { Request, Response, Express } from "express";

import { getRateLimitConfig } from "./config/env.js";
import type { RateLimitConfig } from "./config/env.js";
import { jsonBodyParser } from "./middleware/bodyParsing.js";
import { errorHandler } from "./middleware/errorHandler.js";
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
}

export function createApp(options: AppOptions = {}): Express {
  const app: Express = express();
  const limiters = createRateLimiters(
    options.rateLimits ?? getRateLimitConfig(),
  );

  // Never derive the client address from X-Forwarded-For (client-controlled).
  app.set("trust proxy", false);
  app.disable("x-powered-by");
  app.use(securityHeaders);

  app.use(API_PREFIX, limiters.api);
  app.use(jsonBodyParser);
  app.use(`${API_PREFIX}/reservations`, noStore);

  app.use(
    API_PREFIX,
    createApiRouter({ reservationWriteLimiter: limiters.reservationWrites }),
  );

  // 404 for unmatched routes.
  app.use((_req: Request, res: Response): void => {
    res.status(404).json({ error: "Not Found" });
  });

  // Centralized error handling: formats every error response (registered
  // last so it sees errors from routes, controllers, and body parsing).
  app.use(errorHandler);

  return app;
}
