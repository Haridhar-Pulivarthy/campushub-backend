/**
 * Centralized error-handling middleware.
 *
 * Express 5 forwards anything a route handler throws, including rejected
 * promises from async controllers, to this middleware. It is the only place
 * that turns errors into HTTP responses:
 *   - body-parser client errors (bodyParsing.ts):
 *       oversized body                      -> 413 PAYLOAD_TOO_LARGE
 *       compressed body / non-UTF-8 charset -> 415 UNSUPPORTED_ENCODING
 *       malformed JSON, anything else 4xx   -> 400 INVALID_BODY
 *   - DomainError (services/errors.ts)      -> 400/401/403/404/409/429 with its code
 *     (401 also sends a WWW-Authenticate: Bearer challenge, RFC 6750)
 *   - anything else                         -> logged, generic 500
 * Responses use the OpenAPI ErrorResponse shape and never expose internals.
 */
import type { NextFunction, Request, Response } from "express";

import type { ErrorResponse } from "../../shared/api.js";
import {
  ConflictError,
  DomainError,
  ForbiddenError,
  NotFoundError,
  TooManyRequestsError,
  UnauthorizedError,
  ValidationError,
} from "../services/errors.js";
import { MAX_JSON_BODY_BYTES } from "./bodyParsing.js";

/** Challenge sent with every 401; never says why a credential failed. */
const BEARER_CHALLENGE = 'Bearer realm="campushub"';

/**
 * The `type` of a client error raised by express.json() (it carries a 4xx
 * `status` and a string `type` such as "entity.parse.failed"), or
 * undefined for any other error.
 */
function bodyParserErrorType(err: unknown): string | undefined {
  if (typeof err !== "object" || err === null) {
    return undefined;
  }
  const { status, type } = err as { status?: unknown; type?: unknown };
  return typeof type === "string" &&
    typeof status === "number" &&
    status >= 400 &&
    status < 500
    ? type
    : undefined;
}

/** Status and body for a body-parser client error. */
function bodyParserResponse(type: string): {
  status: number;
  body: ErrorResponse;
} {
  switch (type) {
    case "entity.too.large":
      return {
        status: 413,
        body: {
          code: "PAYLOAD_TOO_LARGE",
          message: `Request body must be at most ${MAX_JSON_BODY_BYTES / 1024} kB`,
        },
      };
    case "encoding.unsupported":
      return {
        status: 415,
        body: {
          code: "UNSUPPORTED_ENCODING",
          message: "Compressed request bodies are not supported",
        },
      };
    case "charset.unsupported":
      return {
        status: 415,
        body: {
          code: "UNSUPPORTED_ENCODING",
          message: "Request body must be UTF-8 encoded JSON",
        },
      };
    default:
      return {
        status: 400,
        body: {
          code: "INVALID_BODY",
          message: "Request body must be valid JSON",
        },
      };
  }
}

/** HTTP status for a domain error, or undefined for an unmapped subclass. */
function statusFor(err: DomainError): number | undefined {
  if (err instanceof ValidationError) {
    return 400;
  }
  if (err instanceof UnauthorizedError) {
    return 401;
  }
  if (err instanceof ForbiddenError) {
    return 403;
  }
  if (err instanceof NotFoundError) {
    return 404;
  }
  if (err instanceof ConflictError) {
    return 409;
  }
  if (err instanceof TooManyRequestsError) {
    return 429;
  }
  return undefined;
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  // A response is already partly sent; let Express close the connection.
  if (res.headersSent) {
    next(err);
    return;
  }

  // Unreadable request bodies are client errors (4xx), not server errors.
  const parseErrorType = bodyParserErrorType(err);
  if (parseErrorType !== undefined) {
    const { status, body } = bodyParserResponse(parseErrorType);
    res.status(status).json(body);
    return;
  }

  if (err instanceof DomainError) {
    const status = statusFor(err);
    if (status !== undefined) {
      const body: ErrorResponse = { code: err.code, message: err.message };
      if (status === 401) {
        res.set("WWW-Authenticate", BEARER_CHALLENGE);
      }
      res.status(status).json(body);
      return;
    }
  }

  // Unexpected: log details server-side, send only a generic body.
  console.error(err);
  const body: ErrorResponse = {
    code: "INTERNAL_ERROR",
    message: "Internal Server Error",
  };
  res.status(500).json(body);
}
