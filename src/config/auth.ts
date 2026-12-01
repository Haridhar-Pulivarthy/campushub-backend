/**
 * JWT settings shared by the API's verifier (src/middleware/auth.ts), the
 * local development token script (scripts/dev-token.ts), and the Jest and
 * Playwright suites.
 *
 * CampusHub is a resource server: it verifies bearer tokens but exposes no
 * HTTP endpoint that issues them. `signAccessToken` exists for out-of-band
 * issuance only (the dev script and tests), and works only for a caller that
 * already holds the signing secret.
 *
 * No relative imports: scripts/dev-token.ts runs this file directly under
 * Node type stripping.
 */
import { SignJWT } from "jose";

/** The only accepted signing algorithm (pinned in verification). */
export const JWT_ALGORITHM = "HS256";
/** `iss` claim: the out-of-band issuer (dev script, tests). */
export const JWT_ISSUER = "campushub-auth";
/** `aud` claim: this API. */
export const JWT_AUDIENCE = "campushub-api";

/** Roles the API accepts. Only students are supported (no admin features). */
export const SUPPORTED_ROLES = ["student"] as const;
export type UserRole = (typeof SUPPORTED_ROLES)[number];

/** HS256 needs a key at least as long as its 256-bit output (RFC 7518 §3.2). */
export const MIN_JWT_SECRET_BYTES = 32;
/** Rejects trivially weak secrets such as one repeated character. */
const MIN_JWT_SECRET_DISTINCT_CHARS = 8;
/** Upper bound on token age; verification rejects older tokens. */
export const MAX_TOKEN_LIFETIME_SECONDS = 12 * 60 * 60;

/** A user id (the `sub` claim): 1-64 letters, digits, '.', '_' or '-'. */
export const USER_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

export function isUserRole(value: unknown): value is UserRole {
  return (
    typeof value === "string" &&
    (SUPPORTED_ROLES as readonly string[]).includes(value)
  );
}

/** Thrown when JWT_SECRET is too short or too weak. Never includes the secret. */
export class InvalidJwtSecretError extends Error {
  public constructor(reason: string) {
    super(
      `JWT_SECRET is invalid: ${reason}. Generate one with ` +
        `node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"`,
    );
    this.name = "InvalidJwtSecretError";
  }
}

/** Validate a signing secret and return its key bytes. */
export function encodeJwtSecret(secret: string): Uint8Array {
  const bytes = new TextEncoder().encode(secret);
  if (bytes.byteLength < MIN_JWT_SECRET_BYTES) {
    throw new InvalidJwtSecretError(
      `it must be at least ${MIN_JWT_SECRET_BYTES} bytes`,
    );
  }
  if (new Set(secret).size < MIN_JWT_SECRET_DISTINCT_CHARS) {
    throw new InvalidJwtSecretError(
      `it must contain at least ${MIN_JWT_SECRET_DISTINCT_CHARS} distinct characters`,
    );
  }
  return bytes;
}

export interface AccessTokenOptions {
  /** The `sub` claim; must match USER_ID_PATTERN. */
  userId: string;
  /** Seconds until `exp`; 1 to MAX_TOKEN_LIFETIME_SECONDS. */
  lifetimeSeconds: number;
}

/** Sign a student access token. For the dev script and tests only. */
export async function signAccessToken(
  secret: Uint8Array,
  { userId, lifetimeSeconds }: AccessTokenOptions,
): Promise<string> {
  if (!USER_ID_PATTERN.test(userId)) {
    throw new Error(
      "userId must be 1-64 letters, digits, '.', '_' or '-' characters",
    );
  }
  if (
    !Number.isInteger(lifetimeSeconds) ||
    lifetimeSeconds < 1 ||
    lifetimeSeconds > MAX_TOKEN_LIFETIME_SECONDS
  ) {
    throw new Error(
      `lifetimeSeconds must be an integer from 1 to ${MAX_TOKEN_LIFETIME_SECONDS}`,
    );
  }
  const issuedAt = Math.floor(Date.now() / 1000);
  const role: UserRole = "student";
  return new SignJWT({ role })
    .setProtectedHeader({ alg: JWT_ALGORITHM, typ: "JWT" })
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setSubject(userId)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + lifetimeSeconds)
    .sign(secret);
}
