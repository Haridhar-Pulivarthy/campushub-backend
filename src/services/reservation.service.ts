/**
 * Reservation service — business logic and data access for reservations.
 *
 * The only layer that queries the Reservation (and, for existence checks, the
 * Resource) models. Returns plain API-shaped data (per docs/openapi.yaml) to
 * controllers and throws typed domain errors for invalid input and scheduling
 * conflicts. No HTTP concerns (no `res`, no status codes) live here.
 *
 * Owners are verified user ids passed in by the caller (from the JWT), never
 * request data. Every filter is built from fixed keys and validated values.
 */
import { Types } from "mongoose";

import type {
  CreateReservationRequest,
  Reservation,
  ReservationStatus,
} from "../../shared/api.js";
import { getReservationPolicy } from "../config/env.js";
import type { ReservationPolicy } from "../config/env.js";
import {
  ReservationModel,
  type IReservation,
} from "../models/Reservation.model.js";
import { ResourceModel, type IResource } from "../models/Resource.model.js";
import { ConflictError, NotFoundError, ValidationError } from "./errors.js";
import { withResourceLock } from "./resourceLock.js";

/** A lean Reservation document as returned by Mongoose queries. */
type LeanReservation = IReservation & { _id: Types.ObjectId };

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

/** Statuses of existing reservations that block an overlapping booking. */
const BLOCKING_STATUSES: readonly ReservationStatus[] = [
  "PENDING",
  "CONFIRMED",
];

/** Status of every new reservation; clients cannot choose another. */
const NEW_RESERVATION_STATUS: ReservationStatus = "PENDING";

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;

/**
 * Accepted date-time format: ISO 8601 (RFC 3339 profile) with an explicit
 * time zone, `YYYY-MM-DDTHH:mm[:ss[.sss]]` followed by `Z` or `±HH:mm`.
 * Milliseconds, when present, have exactly three digits (as produced by
 * `Date.prototype.toISOString`). Date-only values, local times without an
 * offset, and other strings that `Date.parse` would accept (e.g. "1") are
 * rejected. The pattern is anchored and has no nested quantifiers, so
 * matching is linear; milliseconds without seconds are rejected in
 * isValidCalendarDateTime.
 */
const ISO_DATE_TIME_PATTERN =
  /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)(?::(\d\d))?(\.\d\d\d)?(?:Z|[+-](\d\d):(\d\d))$/;

/** Options for createReservation; tests pass a fixed clock and policy. */
export interface CreateReservationOptions {
  /** Current time; defaults to the system clock. */
  now?: Date;
  /** Booking limits; defaults to getReservationPolicy(). */
  policy?: ReservationPolicy;
}

function invalidInstant(field: string): ValidationError {
  return new ValidationError(
    "INVALID_RESERVATION",
    `${field} must be a valid ISO-8601 date-time`,
  );
}

/** True when each component is in range and the day exists in its month. */
function isValidCalendarDateTime(match: RegExpExecArray): boolean {
  const [, , , , , , secondPart, fractionPart] = match;
  if (fractionPart !== undefined && secondPart === undefined) {
    return false;
  }
  const [year, month, day, hour, minute, second] = match
    .slice(1, 7)
    .map((part: string | undefined): number => Number(part ?? "0"));
  const [offsetHour, offsetMinute] = match
    .slice(8, 10)
    .map((part: string | undefined): number => Number(part ?? "0"));
  if (
    year === undefined ||
    month === undefined ||
    day === undefined ||
    hour === undefined ||
    minute === undefined ||
    second === undefined ||
    offsetHour === undefined ||
    offsetMinute === undefined ||
    month < 1 ||
    month > 12
  ) {
    return false;
  }
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return (
    day >= 1 &&
    day <= daysInMonth &&
    hour <= 23 &&
    minute <= 59 &&
    second <= 59 &&
    offsetHour <= 23 &&
    offsetMinute <= 59
  );
}

/** Parse a strict ISO-8601 date-time with a time zone, or throw. */
function parseInstant(value: string, field: string): Date {
  const match = ISO_DATE_TIME_PATTERN.exec(value);
  if (match === null || !isValidCalendarDateTime(match)) {
    throw invalidInstant(field);
  }
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw invalidInstant(field);
  }
  return new Date(ms);
}

/** Reject empty, over-long, past, and too-distant bookings. */
function assertWithinPolicy(
  start: Date,
  end: Date,
  now: Date,
  policy: ReservationPolicy,
): void {
  if (start.getTime() >= end.getTime()) {
    throw new ValidationError(
      "INVALID_RESERVATION",
      "startTime must be before endTime",
    );
  }
  if (
    end.getTime() - start.getTime() >
    policy.maxDurationMinutes * MS_PER_MINUTE
  ) {
    throw new ValidationError(
      "INVALID_RESERVATION",
      `A reservation may last at most ${policy.maxDurationMinutes} minutes`,
    );
  }
  if (start.getTime() < now.getTime()) {
    throw new ValidationError(
      "INVALID_RESERVATION",
      "startTime must not be in the past",
    );
  }
  if (start.getTime() > now.getTime() + policy.maxAdvanceDays * MS_PER_DAY) {
    throw new ValidationError(
      "INVALID_RESERVATION",
      `startTime must be within ${policy.maxAdvanceDays} days from now`,
    );
  }
}

/** Validate a reservation id (24 hex characters) and convert it. */
function toReservationObjectId(id: string): Types.ObjectId {
  if (typeof id !== "string" || !OBJECT_ID_PATTERN.test(id)) {
    throw new ValidationError(
      "INVALID_RESERVATION_ID",
      "id must be a valid ObjectId",
    );
  }
  return new Types.ObjectId(id);
}

function reservationNotFound(id: string): NotFoundError {
  return new NotFoundError(
    "RESERVATION_NOT_FOUND",
    `Reservation ${id} not found`,
  );
}

/** Map a stored Reservation document to the API `Reservation` shape. */
function toReservation(doc: LeanReservation): Reservation {
  return {
    id: doc._id.toString(),
    resourceId: doc.resourceId.toString(),
    userId: doc.userId,
    startTime: doc.startTime.toISOString(),
    endTime: doc.endTime.toISOString(),
    status: doc.status,
  };
}

/**
 * Validate and persist a new PENDING reservation owned by `ownerId`.
 * @param ownerId - The verified caller (JWT subject), never request data.
 * @throws ValidationError when fields are missing or malformed, the times
 *   break the reservation policy, or the resource does not exist or is
 *   unavailable.
 * @throws ConflictError when the resource is already reserved for the range.
 */
export async function createReservation(
  input: CreateReservationRequest,
  ownerId: string,
  options: CreateReservationOptions = {},
): Promise<Reservation> {
  const { resourceId, startTime, endTime } = input;
  const now = options.now ?? new Date();
  const policy = options.policy ?? getReservationPolicy();

  if (typeof ownerId !== "string" || ownerId.trim() === "") {
    // Unreachable through the API: auth.ts validates the token subject.
    throw new Error("createReservation requires an authenticated owner");
  }
  if (typeof resourceId !== "string" || resourceId.trim() === "") {
    throw new ValidationError("INVALID_RESERVATION", "resourceId is required");
  }
  if (!OBJECT_ID_PATTERN.test(resourceId)) {
    throw new ValidationError(
      "INVALID_RESERVATION",
      "resourceId must be a valid ObjectId",
    );
  }

  const start = parseInstant(startTime, "startTime");
  const end = parseInstant(endTime, "endTime");
  assertWithinPolicy(start, end, now, policy);

  const resourceObjectId = new Types.ObjectId(resourceId);
  // Canonical lowercase hex, so "ABC…" and "abc…" share one lock.
  const lockKey = resourceObjectId.toHexString();

  // Availability check, overlap check, and insert run as one critical
  // section per resource (CH-06): concurrent requests for the same resource
  // are serialized, so the second sees the first's reservation and gets 409.
  // Single-process only; see services/resourceLock.ts.
  return withResourceLock(lockKey, (): Promise<Reservation> =>
    insertIfAvailable(resourceObjectId, resourceId, ownerId, start, end),
  );
}

/** The critical section of createReservation; call only under the lock. */
async function insertIfAvailable(
  resourceObjectId: Types.ObjectId,
  resourceId: string,
  ownerId: string,
  start: Date,
  end: Date,
): Promise<Reservation> {
  const resource = await ResourceModel.findById(resourceObjectId)
    .select("isAvailable")
    .lean<Pick<IResource, "isAvailable">>()
    .exec();
  if (resource === null) {
    throw new ValidationError(
      "INVALID_RESERVATION",
      `Unknown resourceId: ${resourceId}`,
    );
  }
  if (!resource.isAvailable) {
    throw new ValidationError(
      "INVALID_RESERVATION",
      `Resource ${resourceId} is not available`,
    );
  }

  // Two intervals overlap when each starts before the other ends.
  const conflict = await ReservationModel.exists({
    resourceId: resourceObjectId,
    status: { $in: BLOCKING_STATUSES },
    startTime: { $lt: end },
    endTime: { $gt: start },
  }).exec();
  if (conflict !== null) {
    throw new ConflictError(
      "RESERVATION_CONFLICT",
      `Resource ${resourceId} is already reserved for the requested time`,
    );
  }

  const created = await ReservationModel.create({
    resourceId: resourceObjectId,
    userId: ownerId,
    startTime: start,
    endTime: end,
    status: NEW_RESERVATION_STATUS,
  });
  return toReservation(created.toObject<LeanReservation>());
}

/**
 * The owner (userId) of a reservation, for authorization checks.
 * @throws ValidationError when id is not a valid ObjectId.
 * @throws NotFoundError when no reservation has the given id.
 */
export async function getReservationOwner(id: string): Promise<string> {
  const reservationId = toReservationObjectId(id);
  const found = await ReservationModel.findById(reservationId)
    .select("userId")
    .lean<Pick<IReservation, "userId">>()
    .exec();
  if (found === null) {
    throw reservationNotFound(id);
  }
  return found.userId;
}

/**
 * Cancel one of the owner's reservations. Idempotent: an already-cancelled
 * reservation is returned unchanged.
 * @param ownerId - The verified caller. The owner is part of every filter,
 *   so another user's reservation is never modified, even if the route-level
 *   ownership check were bypassed (it would then read as not found).
 * @throws ValidationError when id is not a valid ObjectId.
 * @throws NotFoundError when the owner has no reservation with the given id.
 */
export async function cancelReservation(
  id: string,
  ownerId: string,
): Promise<Reservation> {
  const reservationId = toReservationObjectId(id);

  // Atomic transition: only the owner's PENDING/CONFIRMED reservation is
  // updated, and only its status field is written.
  const cancelled = await ReservationModel.findOneAndUpdate(
    {
      _id: reservationId,
      userId: ownerId,
      status: { $in: BLOCKING_STATUSES },
    },
    { $set: { status: "CANCELLED" } },
    { returnDocument: "after" },
  )
    .lean<LeanReservation>()
    .exec();
  if (cancelled !== null) {
    return toReservation(cancelled);
  }

  // Nothing transitioned: already cancelled, or not the owner's.
  const existing = await ReservationModel.findOne({
    _id: reservationId,
    userId: ownerId,
  })
    .lean<LeanReservation>()
    .exec();
  if (existing === null) {
    throw reservationNotFound(id);
  }
  return toReservation(existing);
}

/**
 * Return a user's active (non-cancelled) reservations.
 * @param userId - The verified caller.
 * @throws ValidationError when userId is missing.
 */
export async function getUserReservations(
  userId: string,
): Promise<Reservation[]> {
  if (typeof userId !== "string" || userId.trim() === "") {
    throw new ValidationError("INVALID_USER_ID", "userId is required");
  }
  const docs = await ReservationModel.find({
    userId,
    status: { $ne: "CANCELLED" },
  })
    .lean<LeanReservation[]>()
    .exec();
  return docs.map(toReservation);
}
