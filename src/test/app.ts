/**
 * App instances for functional route tests.
 *
 * Rate limiting is not bypassed: every app has real limiters with their own
 * in-memory counters. Functional suites send hundreds of requests from one
 * address within a minute, so they use explicit high limits rather than the
 * production defaults. The limits themselves, with small explicit values,
 * are tested in http-hardening.routes.test.ts.
 */
import type { Express } from "express";

import { createApp } from "../app.js";
import type { RateLimitConfig } from "../config/env.js";

export const FUNCTIONAL_TEST_RATE_LIMITS: Readonly<RateLimitConfig> = {
  windowMs: 60_000,
  apiRequestsPerWindow: 100_000,
  reservationWritesPerWindow: 10_000,
};

export function createFunctionalTestApp(): Express {
  return createApp({ rateLimits: { ...FUNCTIONAL_TEST_RATE_LIMITS } });
}
