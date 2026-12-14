/**
 * JSON request body parsing (Lab 10, CH-07 / CH-13).
 *
 * - `inflate: false`: compressed bodies (Content-Encoding gzip, deflate, br)
 *   are rejected with 415 before any decompression stream is created. The
 *   client never compresses requests, so this removes an attack surface
 *   (decompression bugs, compression bombs) at no cost.
 * - `limit`: the body-parser default of 100 kB, stated explicitly.
 * - `strict` (default): only JSON objects and arrays are accepted.
 *
 * Parse failures are mapped to ErrorResponse bodies in errorHandler.ts.
 */
import express from "express";
import type { RequestHandler } from "express";

/** Largest accepted JSON body, in bytes (body-parser's default). */
export const MAX_JSON_BODY_BYTES = 100 * 1024;

export const jsonBodyParser: RequestHandler = express.json({
  inflate: false,
  limit: MAX_JSON_BODY_BYTES,
});
