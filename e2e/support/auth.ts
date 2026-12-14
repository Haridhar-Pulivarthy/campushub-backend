/**
 * Authenticated browser sessions for the E2E suite. Tokens are minted with
 * this run's random signing secret (e2e-env.ts) using the same helper as the
 * dev token script, then pasted into the app's sign-in form, exactly as a
 * developer would. Nothing bypasses the backend's token verification.
 */
import { randomBytes } from "node:crypto";

import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { encodeJwtSecret, signAccessToken } from "../../src/config/auth.js";
import { E2E_JWT_SECRET_ENV } from "./e2e-env.ts";

const TOKEN_LIFETIME_SECONDS = 60 * 60;

function runSecret(): Uint8Array {
  // eslint-disable-next-line security/detect-object-injection -- E2E_JWT_SECRET_ENV is a constant; the variable name is a constant chosen by this code, not input; reading process.env by name is not an injection sink
  const secret = process.env[E2E_JWT_SECRET_ENV];
  if (secret === undefined || secret === "") {
    throw new Error(
      `${E2E_JWT_SECRET_ENV} is not set; run the suite through playwright.config.ts.`,
    );
  }
  return encodeJwtSecret(secret);
}

/** A valid student token for this run's API server. */
export function mintToken(userId: string): Promise<string> {
  return signAccessToken(runSecret(), {
    userId,
    lifetimeSeconds: TOKEN_LIFETIME_SECONDS,
  });
}

/** A well-formed token the API server must reject (unknown signing key). */
export function mintForeignToken(userId: string): Promise<string> {
  return signAccessToken(new Uint8Array(randomBytes(48)), {
    userId,
    lifetimeSeconds: TOKEN_LIFETIME_SECONDS,
  });
}

/** The development sign-in panel. */
export function signInRegion(page: Page): Locator {
  return page.getByRole("region", { name: "Sign in (development)" });
}

/** Paste `token` into the sign-in form and submit it. */
export async function submitToken(page: Page, token: string): Promise<void> {
  const form = signInRegion(page);
  await form.getByLabel("Access token").fill(token);
  await form.getByRole("button", { name: "Sign in" }).click();
}

/** Sign in through the UI as `userId` and wait for the signed-in banner. */
export async function signIn(page: Page, userId: string): Promise<void> {
  await submitToken(page, await mintToken(userId));
  await expect(page.getByRole("banner")).toContainText(
    `Signed in as ${userId}`,
  );
}
