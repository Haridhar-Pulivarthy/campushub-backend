/**
 * User-facing error messages for failed API calls.
 */
import { ApiError } from "../api/campushubApi.ts";

export const RATE_LIMITED_MESSAGE =
  "Too many requests right now. Wait a minute, then try again.";

export const UNAUTHORIZED_MESSAGE =
  "Your sign-in is missing, invalid, or expired. Sign in again with a new token.";

/**
 * Message to show for an error thrown by the API layer. Client errors (4xx)
 * and network failures carry a useful message; server errors do not expose
 * details, so they get a generic one.
 */
export function getErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 401) {
      return UNAUTHORIZED_MESSAGE;
    }
    if (err.status === 429) {
      return RATE_LIMITED_MESSAGE;
    }
    if (err.status === 403) {
      return `You are not allowed to do that. ${err.message}`;
    }
    if (err.status >= 500) {
      return "The CampusHub server ran into a problem. Please try again.";
    }
    return err.message;
  }
  return "Something went wrong. Please try again.";
}
