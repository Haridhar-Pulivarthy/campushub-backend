/**
 * Request augmentation for the identity established by
 * src/middleware/auth.ts. Only `authenticate` sets `req.auth`, after it has
 * verified a bearer token; nothing reads identity from the request body,
 * path, or an unsigned header.
 */
import type { UserRole } from "../config/auth.js";

/** The caller, taken from a verified JWT (`sub` and `role` claims). */
export interface AuthenticatedUser {
  readonly userId: string;
  readonly role: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      /** Set by `authenticate`; undefined on public routes. */
      auth?: AuthenticatedUser;
    }
  }
}
