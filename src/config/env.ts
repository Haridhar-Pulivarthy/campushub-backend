/**
 * Environment configuration.
 *
 * Reads settings from environment variables. Secrets and connection strings
 * have no hardcoded fallbacks: a missing or invalid value fails fast at
 * startup (src/server.ts reads every setting before listening). Reservation
 * policy limits have documented defaults that the environment may override.
 */
import path from "node:path";

import { encodeJwtSecret } from "./auth.js";

/** Error thrown when a required environment variable is absent or empty. */
export class MissingEnvError extends Error {
  public constructor(name: string, example: string) {
    super(
      `Missing required environment variable ${name}. ` +
        `Set it before starting the server (e.g. ${name}=${example}).`,
    );
    this.name = "MissingEnvError";
  }
}

/** Error thrown when an optional environment variable has an invalid value. */
export class InvalidEnvError extends Error {
  public constructor(name: string, requirement: string) {
    super(`Environment variable ${name} ${requirement}.`);
    this.name = "InvalidEnvError";
  }
}

/** Return the value of a required environment variable, or throw. */
function requireEnv(name: string, example: string): string {
  // eslint-disable-next-line security/detect-object-injection -- callers pass literal names (MONGODB_URI, JWT_SECRET); the variable name is a constant chosen by this code, not input; reading process.env by name is not an injection sink
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new MissingEnvError(name, example);
  }
  return value;
}

/** MongoDB connection URI, from MONGODB_URI. */
export function getMongoUri(): string {
  return requireEnv("MONGODB_URI", "mongodb://localhost:27017/campushub");
}

/**
 * HS256 signing key, from JWT_SECRET (at least 32 bytes; see
 * src/config/auth.ts). The value is never logged or echoed in errors.
 */
export function getJwtSecret(): Uint8Array {
  return encodeJwtSecret(requireEnv("JWT_SECRET", "<48 random bytes>"));
}

/** Limits on when and for how long a resource may be booked. */
export interface ReservationPolicy {
  /** Longest allowed reservation, in minutes. */
  maxDurationMinutes: number;
  /** How far ahead a reservation may start, in days. */
  maxAdvanceDays: number;
}

/**
 * Defaults introduced in Lab 10 (no limits existed before): a working day
 * per booking and roughly one academic term ahead.
 */
export const DEFAULT_RESERVATION_POLICY: Readonly<ReservationPolicy> = {
  maxDurationMinutes: 8 * 60,
  maxAdvanceDays: 90,
};

/** Upper bounds that keep an override within a sensible range. */
const MAX_DURATION_MINUTES_LIMIT = 7 * 24 * 60;
const MAX_ADVANCE_DAYS_LIMIT = 365;

/** Read an optional integer setting (at least `min`), or return its default. */
function readInt(name: string, fallback: number, max: number, min = 1): number {
  // eslint-disable-next-line security/detect-object-injection -- callers pass literal RESERVATION_* / RATE_LIMIT_* / TRUST_PROXY_HOPS names; the variable name is a constant chosen by this code, not input; reading process.env by name is not an injection sink
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new InvalidEnvError(name, `must be an integer from ${min} to ${max}`);
  }
  return value;
}

/**
 * Reservation limits, from RESERVATION_MAX_DURATION_MINUTES and
 * RESERVATION_MAX_ADVANCE_DAYS (optional; defaults above).
 */
export function getReservationPolicy(): ReservationPolicy {
  return {
    maxDurationMinutes: readInt(
      "RESERVATION_MAX_DURATION_MINUTES",
      DEFAULT_RESERVATION_POLICY.maxDurationMinutes,
      MAX_DURATION_MINUTES_LIMIT,
    ),
    maxAdvanceDays: readInt(
      "RESERVATION_MAX_ADVANCE_DAYS",
      DEFAULT_RESERVATION_POLICY.maxAdvanceDays,
      MAX_ADVANCE_DAYS_LIMIT,
    ),
  };
}

/** Request rate limits (Lab 10, CH-11); enforced by middleware/rateLimit.ts. */
export interface RateLimitConfig {
  /** Length of one fixed counting window, in milliseconds. */
  windowMs: number;
  /** Requests per window per client IP, across the whole /api/v1 API. */
  apiRequestsPerWindow: number;
  /** Reservation creates and cancels per window per authenticated user. */
  reservationWritesPerWindow: number;
}

/**
 * Defaults introduced in Lab 10. One page load of the UI makes about three
 * API requests, so 300/minute per IP leaves ample headroom even for several
 * users behind one address (e.g. the Vite proxy or a campus NAT). A person
 * cannot meaningfully book or cancel 30 times a minute, while a script that
 * tries to fill every slot is stopped quickly.
 */
export const DEFAULT_RATE_LIMITS: Readonly<RateLimitConfig> = {
  windowMs: 60_000,
  apiRequestsPerWindow: 300,
  reservationWritesPerWindow: 30,
};

const MAX_API_REQUESTS_PER_MINUTE = 100_000;
const MAX_RESERVATION_WRITES_PER_MINUTE = 10_000;

/**
 * Rate limits, from RATE_LIMIT_API_PER_MINUTE and
 * RATE_LIMIT_RESERVATION_WRITES_PER_MINUTE (optional; defaults above).
 */
export function getRateLimitConfig(): RateLimitConfig {
  return {
    windowMs: DEFAULT_RATE_LIMITS.windowMs,
    apiRequestsPerWindow: readInt(
      "RATE_LIMIT_API_PER_MINUTE",
      DEFAULT_RATE_LIMITS.apiRequestsPerWindow,
      MAX_API_REQUESTS_PER_MINUTE,
    ),
    reservationWritesPerWindow: readInt(
      "RATE_LIMIT_RESERVATION_WRITES_PER_MINUTE",
      DEFAULT_RATE_LIMITS.reservationWritesPerWindow,
      MAX_RESERVATION_WRITES_PER_MINUTE,
    ),
  };
}

/** More proxies than any supported host uses; catches typos. */
const MAX_TRUSTED_PROXY_HOPS = 5;

/**
 * Exact number of reverse proxies in front of the app, from TRUST_PROXY_HOPS
 * (optional; default 0, which ignores X-Forwarded-For). Too low a value makes
 * clients share a rate-limit bucket; too high a value lets a client choose its
 * own address, so never guess high.
 */
export function getTrustedProxyHops(): number {
  return readInt("TRUST_PROXY_HOPS", 0, MAX_TRUSTED_PROXY_HOPS, 0);
}

/**
 * Absolute path of the compiled client, from FRONTEND_DIR (optional). Set in
 * the production image; unset in development, where Vite serves the client.
 */
export function getFrontendDirectory(): string | undefined {
  const raw = process.env["FRONTEND_DIR"];
  return raw === undefined || raw.trim() === "" ? undefined : path.resolve(raw);
}
