/**
 * Test credentials. Tokens are signed with the per-file random JWT_SECRET set
 * in src/test/setup.ts, exactly as a real issuer would sign them; tests never
 * bypass the authentication middleware.
 */
import { SignJWT } from "jose";
import type { JWTPayload } from "jose";

import {
  JWT_ALGORITHM,
  JWT_AUDIENCE,
  JWT_ISSUER,
  signAccessToken,
} from "../config/auth.js";
import { getJwtSecret } from "../config/env.js";

const TEST_TOKEN_LIFETIME_SECONDS = 600;

/** `Authorization` header value for a valid student token. */
export async function bearerFor(userId: string): Promise<string> {
  const token = await signAccessToken(getJwtSecret(), {
    userId,
    lifetimeSeconds: TEST_TOKEN_LIFETIME_SECONDS,
  });
  return `Bearer ${token}`;
}

export interface CustomTokenOptions {
  /** Claims replacing the valid defaults; `undefined` removes a claim. */
  claims?: Record<string, unknown>;
  /** Signing algorithm (default HS256). */
  alg?: string;
  /** Signing key (default: the test JWT_SECRET). */
  secret?: Uint8Array;
}

/** Sign a token with chosen claims, algorithm, or key, for negative tests. */
export async function customToken(
  userId: string,
  { claims = {}, alg = JWT_ALGORITHM, secret }: CustomTokenOptions = {},
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const merged: Record<string, unknown> = {
    sub: userId,
    role: "student",
    iss: JWT_ISSUER,
    aud: JWT_AUDIENCE,
    iat: now,
    exp: now + TEST_TOKEN_LIFETIME_SECONDS,
    ...claims,
  };
  const payload: JWTPayload = Object.fromEntries(
    Object.entries(merged).filter(
      ([, value]: [string, unknown]): boolean => value !== undefined,
    ),
  );
  return new SignJWT(payload)
    .setProtectedHeader({ alg, typ: "JWT" })
    .sign(secret ?? getJwtSecret());
}

/** base64url-encode a JSON value (for hand-built, unsigned tokens). */
export function base64UrlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}
