/**
 * Authentication and reservation authorization middleware.
 *
 * `authenticate` verifies an `Authorization: Bearer <JWT>` header and sets
 * `req.auth`. Authorization middleware then compares that verified identity
 * with the resource being accessed:
 *   - requireSameUser:          GET /reservations/user/:userId
 *   - requireReservationOwner:  PATCH /reservations/:id/cancel
 *
 * Error precedence on protected routes: 401 (credentials) → 400 (malformed
 * path parameter) → 404 (unknown reservation) → 403 (not yours). Every
 * failure is a DomainError handled by middleware/errorHandler.ts. A 401
 * never says why the token was rejected.
 */
import { errors as joseErrors, jwtVerify } from "jose";
import type { NextFunction, Request, Response } from "express";

import {
  JWT_ALGORITHM,
  JWT_AUDIENCE,
  JWT_ISSUER,
  MAX_TOKEN_LIFETIME_SECONDS,
  USER_ID_PATTERN,
  isUserRole,
} from "../config/auth.js";
import { getJwtSecret } from "../config/env.js";
import {
  ForbiddenError,
  UnauthorizedError,
  ValidationError,
} from "../services/errors.js";
import { getReservationOwner } from "../services/reservation.service.js";
import type { AuthenticatedUser } from "../types/express.js";

/** Longer headers are rejected before any parsing or crypto. */
const MAX_AUTHORIZATION_HEADER_LENGTH = 4096;
/** "Bearer" (case-insensitive scheme) followed by exactly one compact JWS. */
const BEARER_PATTERN =
  /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i;

function unauthenticated(): UnauthorizedError {
  return new UnauthorizedError("UNAUTHENTICATED", "Authentication required");
}

/** Extract the token from the Authorization header, or throw 401. */
function readBearerToken(req: Request): string {
  const header = req.get("authorization");
  if (header === undefined || header.length > MAX_AUTHORIZATION_HEADER_LENGTH) {
    throw unauthenticated();
  }
  const token = BEARER_PATTERN.exec(header)?.[1];
  // eslint-disable-next-line security/detect-possible-timing-attacks -- compares an optional regex capture with undefined, not a secret; the token's signature is verified by jose
  if (token === undefined) {
    throw unauthenticated();
  }
  return token;
}

/**
 * Verify signature (HS256 only), issuer, audience, expiry, token age, subject,
 * and role. Returns the caller, or throws 401 for any invalid credential.
 */
async function verifyAccessToken(token: string): Promise<AuthenticatedUser> {
  // Read per request: a missing or weak secret is a server error (500),
  // never a reason to accept a token.
  const secret = getJwtSecret();
  let payload: Record<string, unknown>;
  try {
    ({ payload } = await jwtVerify(token, secret, {
      algorithms: [JWT_ALGORITHM],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      requiredClaims: ["sub", "iat", "exp", "role"],
      maxTokenAge: MAX_TOKEN_LIFETIME_SECONDS,
    }));
  } catch (err: unknown) {
    if (err instanceof joseErrors.JOSEError) {
      throw unauthenticated();
    }
    throw err;
  }

  const { sub, role } = payload;
  if (typeof sub !== "string" || !USER_ID_PATTERN.test(sub)) {
    throw unauthenticated();
  }
  if (!isUserRole(role)) {
    throw unauthenticated();
  }
  return { userId: sub, role };
}

/** Require a valid bearer token; sets `req.auth`. */
export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  req.auth = await verifyAccessToken(readBearerToken(req));
  next();
}

/** The verified caller; fails closed if `authenticate` did not run. */
export function requireAuthenticatedUser(req: Request): AuthenticatedUser {
  if (req.auth === undefined) {
    throw unauthenticated();
  }
  return req.auth;
}

/**
 * GET /reservations/user/:userId: the path must name the caller. Blank or
 * malformed ids are 400 (as before authentication existed); another valid
 * user's id is 403.
 */
export function requireSameUser(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const caller = requireAuthenticatedUser(req);
  const userId = req.params["userId"];
  if (typeof userId !== "string" || userId.trim() === "") {
    throw new ValidationError("INVALID_USER_ID", "userId is required");
  }
  if (!USER_ID_PATTERN.test(userId)) {
    throw new ValidationError(
      "INVALID_USER_ID",
      "userId must be 1-64 letters, digits, '.', '_' or '-' characters",
    );
  }
  if (userId !== caller.userId) {
    throw new ForbiddenError(
      "FORBIDDEN",
      "You can only view your own reservations",
    );
  }
  next();
}

/**
 * PATCH /reservations/:id/cancel: only the reservation's owner may cancel it.
 * Knowing a reservation id is not proof of ownership. The cancel service
 * also filters on the owner, so ownership is enforced atomically as well.
 */
export async function requireReservationOwner(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const caller = requireAuthenticatedUser(req);
  const id = req.params["id"];
  if (typeof id !== "string" || id.trim() === "") {
    throw new ValidationError("INVALID_RESERVATION_ID", "id is required");
  }
  // 400 for a malformed id, 404 for an unknown one.
  const owner = await getReservationOwner(id);
  if (owner !== caller.userId) {
    throw new ForbiddenError(
      "FORBIDDEN",
      "You can only cancel your own reservations",
    );
  }
  next();
}
