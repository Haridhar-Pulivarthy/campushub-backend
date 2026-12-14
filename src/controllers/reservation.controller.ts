/**
 * Reservation controller — HTTP request/response handling only.
 *
 * Reads and shape-checks inputs from the request, awaits the reservation
 * service, and sends the success response. No DB access and no business
 * logic here. Every route is authenticated (middleware/auth.ts): the owner of
 * a reservation is always the verified caller (`req.auth`), never a value
 * from the body or path. Malformed requests throw a ValidationError; those
 * and the service's domain errors propagate (Express 5 forwards rejected
 * handlers) to the centralized error middleware.
 */
import type { Request, Response } from "express";

import { requireAuthenticatedUser } from "../middleware/auth.js";
import { ValidationError } from "../services/errors.js";
import {
  cancelReservation as cancelReservationService,
  createReservation as createReservationService,
  getUserReservations as getUserReservationsService,
} from "../services/reservation.service.js";

/** The only fields accepted in a create request (strict allowlist). */
const CREATE_FIELDS: readonly string[] = ["resourceId", "startTime", "endTime"];

/** POST /reservations — create a PENDING reservation for the caller. */
export async function createReservation(
  req: Request,
  res: Response,
): Promise<void> {
  const caller = requireAuthenticatedUser(req);
  const body: unknown = req.body;
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new ValidationError(
      "INVALID_BODY",
      "Request body must be a JSON object",
    );
  }

  const record = body as Record<string, unknown>;
  if (Object.hasOwn(record, "userId")) {
    throw new ValidationError(
      "INVALID_BODY",
      "userId is not accepted; reservations belong to the authenticated user",
    );
  }
  if (Object.hasOwn(record, "status")) {
    throw new ValidationError(
      "INVALID_BODY",
      "status is not accepted; new reservations are always PENDING",
    );
  }
  if (Object.keys(record).some((key) => !CREATE_FIELDS.includes(key))) {
    throw new ValidationError(
      "INVALID_BODY",
      "Only resourceId, startTime, and endTime are accepted",
    );
  }

  const { resourceId, startTime, endTime } = record;
  if (
    typeof resourceId !== "string" ||
    typeof startTime !== "string" ||
    typeof endTime !== "string"
  ) {
    throw new ValidationError(
      "INVALID_BODY",
      "resourceId, startTime, and endTime are required strings",
    );
  }

  const created = await createReservationService(
    { resourceId, startTime, endTime },
    caller.userId,
  );
  res.status(201).json(created);
}

/** PATCH /reservations/:id/cancel — cancel the caller's reservation (idempotent). */
export async function cancelReservation(
  req: Request,
  res: Response,
): Promise<void> {
  const caller = requireAuthenticatedUser(req);
  const id = req.params["id"];
  if (typeof id !== "string" || id.trim() === "") {
    throw new ValidationError("INVALID_RESERVATION_ID", "id is required");
  }
  res.status(200).json(await cancelReservationService(id, caller.userId));
}

/** GET /reservations/user/:userId — the caller's active reservations. */
export async function getUserReservations(
  req: Request,
  res: Response,
): Promise<void> {
  const caller = requireAuthenticatedUser(req);
  const userId = req.params["userId"];
  if (typeof userId !== "string" || userId.trim() === "") {
    throw new ValidationError("INVALID_USER_ID", "userId is required");
  }
  // requireSameUser has already rejected any other user's id; querying by
  // the verified caller keeps this fail-closed if that wiring ever changes.
  res.status(200).json(await getUserReservationsService(caller.userId));
}
