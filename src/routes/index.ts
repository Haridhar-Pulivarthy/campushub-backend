/**
 * API router — aggregates feature routers under the versioned API prefix.
 * Route definitions/mappings only.
 */
import { Router } from "express";
import type { RequestHandler } from "express";

import { healthRouter } from "./health.routes.js";
import { createReservationRouter } from "./reservation.routes.js";

export interface ApiRouterDependencies {
  /** Per-user limiter for reservation creates and cancels. */
  reservationWriteLimiter: RequestHandler;
}

export function createApiRouter({
  reservationWriteLimiter,
}: ApiRouterDependencies): Router {
  const apiRouter: Router = Router();
  apiRouter.use(healthRouter);
  apiRouter.use(createReservationRouter(reservationWriteLimiter));
  return apiRouter;
}
