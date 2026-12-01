/**
 * Reservation routes — route definitions only.
 *
 * Wires HTTP method + path to middleware and controller handlers per the
 * OpenAPI contract (docs/openapi.yaml). No request parsing, no business
 * logic, no DB access. Built per app (src/app.ts) so each app instance gets
 * its own rate-limiter state.
 *
 * Endpoints (middleware runs left to right):
 *   GET   /resources                 public: sanitize → listResources
 *   POST  /reservations              authenticate → writeLimit → sanitize
 *                                      → createReservation
 *   GET   /reservations/user/:userId authenticate → sanitize → requireSameUser
 *                                      → getUserReservations
 *   PATCH /reservations/:id/cancel   authenticate → writeLimit → sanitize
 *                                      → requireReservationOwner → cancelReservation
 */
import { Router } from "express";
import type { RequestHandler } from "express";

import {
  cancelReservation,
  createReservation,
  getUserReservations,
} from "../controllers/reservation.controller.js";
import { listResources } from "../controllers/resource.controller.js";
import {
  authenticate,
  requireReservationOwner,
  requireSameUser,
} from "../middleware/auth.js";
import { sanitizeRequest } from "../middleware/sanitize.js";

/** @param writeLimit - Per-user limiter for creates and cancels. */
export function createReservationRouter(writeLimit: RequestHandler): Router {
  const reservationRouter: Router = Router();

  reservationRouter.get("/resources", sanitizeRequest, listResources);
  reservationRouter.post(
    "/reservations",
    authenticate,
    writeLimit,
    sanitizeRequest,
    createReservation,
  );
  reservationRouter.get(
    "/reservations/user/:userId",
    authenticate,
    sanitizeRequest,
    requireSameUser,
    getUserReservations,
  );
  reservationRouter.patch(
    "/reservations/:id/cancel",
    authenticate,
    writeLimit,
    sanitizeRequest,
    requireReservationOwner,
    cancelReservation,
  );

  return reservationRouter;
}
