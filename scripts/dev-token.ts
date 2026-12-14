/**
 * Local development access token (Lab 10).
 *
 * Usage (repository root, same terminal as the backend):
 *   npm run token:dev -- <userId> [lifetimeMinutes]
 *
 * Signs a student JWT with JWT_SECRET from this terminal's environment and
 * prints only the token on stdout. CampusHub has no HTTP endpoint that issues
 * tokens: minting one requires the signing secret, which only the developer
 * running the backend holds. Tokens are bearer credentials; never commit or
 * share them. Run directly by Node 24 type stripping.
 */
import {
  MAX_TOKEN_LIFETIME_SECONDS,
  encodeJwtSecret,
  signAccessToken,
} from "../src/config/auth.ts";

const DEFAULT_LIFETIME_MINUTES = 8 * 60;
const USAGE = `Usage: npm run token:dev -- <userId> [lifetimeMinutes (1-${MAX_TOKEN_LIFETIME_SECONDS / 60}, default ${DEFAULT_LIFETIME_MINUTES})]`;

async function main(): Promise<void> {
  const [userId, minutesArg] = process.argv.slice(2);
  if (userId === undefined) {
    throw new Error(USAGE);
  }
  const minutes =
    minutesArg === undefined ? DEFAULT_LIFETIME_MINUTES : Number(minutesArg);

  const secret = process.env["JWT_SECRET"];
  if (secret === undefined || secret.trim() === "") {
    throw new Error(
      "JWT_SECRET is not set in this terminal; use the same value as the backend.",
    );
  }

  const token = await signAccessToken(encodeJwtSecret(secret), {
    userId,
    lifetimeSeconds: minutes * 60,
  });
  console.log(token);
}

try {
  await main();
} catch (error: unknown) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
