/**
 * Structural request sanitization (Lab 10).
 *
 * Rejects untrusted input whose *shape* is unsafe before any controller sees
 * it. It never rewrites, strips, or reassigns request data (Express 5's
 * `req.query` is a read-only getter). It complements, and does not replace,
 * the field-specific validation in controllers and services: the typed
 * checks there (strings only, ObjectId format, enums, fixed query keys) are
 * still what keeps operator objects out of Mongoose queries.
 *
 * Rules:
 *   - Body: undefined (no JSON body) or a plain JSON object. Every field name
 *     must be safe (no leading `$`, no `.`, no `__proto__` / `constructor` /
 *     `prototype`, no NUL) and every value a string, number, boolean, or
 *     null. CampusHub request bodies are flat, so nested objects and arrays
 *     (e.g. `{ "userId": { "$ne": null } }`) are rejected outright.
 *   - Query: names must be simple identifiers (so `type[$ne]=x` or
 *     `__proto__=x` is rejected rather than silently ignored); values must be
 *     strings. Repeated parameters (arrays) are left to each controller,
 *     which rejects them with its field-specific error code.
 */
import type { NextFunction, Request, Response } from "express";

import { ValidationError } from "../services/errors.js";

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const QUERY_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/** True for a field name that could act as a MongoDB operator, path, or prototype key. */
function isUnsafeKey(key: string): boolean {
  return (
    key.startsWith("$") ||
    key.includes(".") ||
    key.includes("\0") ||
    FORBIDDEN_KEYS.has(key)
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isPrimitive(value: unknown): boolean {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  );
}

function assertSafeBody(body: unknown): void {
  if (body === undefined) {
    return;
  }
  if (!isPlainObject(body)) {
    throw new ValidationError(
      "INVALID_BODY",
      "Request body must be a JSON object",
    );
  }
  for (const [key, value] of Object.entries(body)) {
    if (isUnsafeKey(key)) {
      throw new ValidationError(
        "INVALID_BODY",
        "Request body contains a disallowed field name",
      );
    }
    if (!isPrimitive(value)) {
      throw new ValidationError(
        "INVALID_BODY",
        "Request body values must be strings, numbers, booleans, or null",
      );
    }
  }
}

function assertSafeQuery(query: Record<string, unknown>): void {
  for (const [name, value] of Object.entries(query)) {
    if (!QUERY_NAME_PATTERN.test(name) || FORBIDDEN_KEYS.has(name)) {
      throw new ValidationError(
        "INVALID_QUERY",
        "Query parameter names must be simple identifiers",
      );
    }
    const values: unknown[] = Array.isArray(value) ? value : [value];
    if (!values.every((v: unknown): boolean => typeof v === "string")) {
      throw new ValidationError(
        "INVALID_QUERY",
        "Query parameter values must be strings",
      );
    }
  }
}

/** Reject structurally unsafe bodies and query strings with 400. */
export function sanitizeRequest(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const body: unknown = req.body;
  assertSafeBody(body);
  assertSafeQuery(req.query);
  next();
}
