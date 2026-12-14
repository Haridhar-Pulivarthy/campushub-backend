/**
 * Reads a development access token pasted into the sign-in form.
 *
 * The payload is decoded WITHOUT verifying the signature: the subject is used
 * only to label the UI and to build the My Bookings path. It is never an
 * authorization decision. The backend verifies the token on every request
 * and answers 401/403 if it is invalid or names someone else.
 */

/** Same rule the backend applies to the `sub` claim. */
const USER_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const COMPACT_JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export type TokenReadResult =
  { ok: true; token: string; userId: string } | { ok: false; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function decodeBase64Url(segment: string): string {
  const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const bytes = Uint8Array.from(atob(padded), (c: string): number =>
    c.charCodeAt(0),
  );
  return new TextDecoder().decode(bytes);
}

/** Decode the payload segment; undefined when it is not a JSON object. */
function readPayload(token: string): Record<string, unknown> | undefined {
  const segment = token.split(".")[1];
  if (segment === undefined) {
    return undefined;
  }
  try {
    const payload: unknown = JSON.parse(decodeBase64Url(segment));
    return isRecord(payload) ? payload : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Check that `input` looks like a CampusHub token and return its subject.
 * @param nowMs - Current time, for the (unverified) expiry hint.
 */
export function readDevToken(input: string, nowMs: number): TokenReadResult {
  const token = input.trim();
  if (!COMPACT_JWT_PATTERN.test(token)) {
    return {
      ok: false,
      message: "Paste the whole token printed by npm run token:dev.",
    };
  }
  const payload = readPayload(token);
  const sub = payload?.["sub"];
  if (typeof sub !== "string" || !USER_ID_PATTERN.test(sub)) {
    return { ok: false, message: "This token does not name a valid user." };
  }
  const exp = payload?.["exp"];
  if (typeof exp === "number" && exp * 1000 <= nowMs) {
    return {
      ok: false,
      message: "This token has expired. Generate a new one.",
    };
  }
  return { ok: true, token, userId: sub };
}
