/**
 * Request rate limiting (Lab 10, CH-11), built on express-rate-limit.
 *
 * - `api`: every /api/v1 request, keyed by client IP. It runs before body
 *   parsing and authentication, so floods are cut off cheaply.
 * - `reservationWrites`: POST /reservations and PATCH /reservations/:id/cancel,
 *   keyed by the authenticated user (it runs after `authenticate`), so one
 *   account cannot fill the schedule even from many addresses.
 *
 * Client IP is Express's `req.ip`. By default the app sets `trust proxy` to
 * false, so an `X-Forwarded-For` header is never used to pick the key. Behind
 * a reverse proxy, TRUST_PROXY_HOPS sets the exact proxy hop count; entries
 * the client adds itself are still ignored. If it is too low, clients share a
 * proxy's address (and budget).
 *
 * Responses: 429 `RATE_LIMITED` (through errorHandler.ts) with IETF draft-8
 * `RateLimit` / `RateLimit-Policy` headers and `Retry-After`.
 *
 * Limitation: counters live in this process's memory (the default
 * MemoryStore). They reset on restart and are not shared between replicas,
 * so N instances allow up to N times the limit. A multi-instance deployment
 * needs a shared store (e.g. Redis).
 */
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import type { NextFunction, Request, RequestHandler, Response } from "express";

import type { RateLimitConfig } from "../config/env.js";
import { TooManyRequestsError } from "../services/errors.js";

export interface RateLimiters {
  api: RequestHandler;
  reservationWrites: RequestHandler;
}

/** Hand the rejection to errorHandler.ts, the only place errors become responses. */
function rejectTooManyRequests(
  _req: Request,
  _res: Response,
  next: NextFunction,
): void {
  next(
    new TooManyRequestsError(
      "RATE_LIMITED",
      "Too many requests; try again later",
    ),
  );
}

/** The client's address, IPv6 addresses grouped by /56 subnet. */
function clientIpKey(req: Request): string {
  return `ip:${ipKeyGenerator(req.ip ?? "unknown")}`;
}

/** The authenticated user, or the client IP if authentication did not run. */
function userKey(req: Request): string {
  return req.auth === undefined ? clientIpKey(req) : `user:${req.auth.userId}`;
}

/**
 * Fresh limiters with their own in-memory counters. Each app instance
 * (src/app.ts) creates its own, so tests never share limiter state.
 */
export function createRateLimiters(config: RateLimitConfig): RateLimiters {
  const shared = {
    windowMs: config.windowMs,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: rejectTooManyRequests,
  } as const;
  return {
    api: rateLimit({
      ...shared,
      limit: config.apiRequestsPerWindow,
      identifier: "api",
      keyGenerator: clientIpKey,
    }),
    reservationWrites: rateLimit({
      ...shared,
      limit: config.reservationWritesPerWindow,
      identifier: "reservation-writes",
      keyGenerator: userKey,
    }),
  };
}
