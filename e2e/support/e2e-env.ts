/**
 * Shared E2E settings, used by playwright.config.ts, the API launcher
 * (start-api.ts), and the database fixtures (fixtures.ts).
 */
import { randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";

/** The in-memory MongoDB started by start-api.ts; never the dev database. */
export const E2E_DB_NAME = "campushub_e2e";
export const E2E_MONGO_HOST = "127.0.0.1";
export const E2E_MONGO_PORT = 27027;
export const E2E_MONGO_URI = `mongodb://${E2E_MONGO_HOST}:${E2E_MONGO_PORT}/${E2E_DB_NAME}`;
/** mongod data directory; the fixtures check the server reports this path. */
export const E2E_DB_PATH: string = path.join(
  os.tmpdir(),
  "campushub-e2e-mongo",
);

/** The student the browser signs in as (see support/auth.ts). */
export const E2E_STUDENT_ID = "student-001";

/**
 * Environment variable holding this run's JWT signing secret. Never a
 * committed value: playwright.config.ts generates it once per run, passes it
 * to the API server as JWT_SECRET, and the workers (which inherit the
 * runner's environment) use it to mint test tokens.
 */
export const E2E_JWT_SECRET_ENV = "CAMPUSHUB_E2E_JWT_SECRET";

/** This run's signing secret, generated on first use in the runner process. */
export function ensureE2eJwtSecret(): string {
  // eslint-disable-next-line security/detect-object-injection -- E2E_JWT_SECRET_ENV is a constant; the variable name is a constant chosen by this code, not input; reading process.env by name is not an injection sink
  const existing = process.env[E2E_JWT_SECRET_ENV];
  if (existing !== undefined && existing !== "") {
    return existing;
  }
  const secret = randomBytes(48).toString("base64url");
  // eslint-disable-next-line security/detect-object-injection -- E2E_JWT_SECRET_ENV is a constant name; this sets the test-run secret in the runner's own environment
  process.env[E2E_JWT_SECRET_ENV] = secret;
  return secret;
}

/** Browser locale and time zone; dates.ts computes times in the same zone. */
export const E2E_LOCALE = "en-US";
export const E2E_TIME_ZONE = "America/Los_Angeles";
