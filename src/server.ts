/**
 * Server entry point.
 *
 * Connects to MongoDB, then serves the Express application over HTTP. Kept
 * separate from src/app.ts so the application can be imported without side
 * effects. On SIGTERM/SIGINT (sent by container hosts on every deploy or
 * restart) it finishes in-flight requests, closes the database connection,
 * and exits.
 */
import type { Server } from "node:http";

import { createApp } from "./app.js";
import { connectDatabase, disconnectDatabase } from "./config/database.js";
import {
  getFrontendDirectory,
  getJwtSecret,
  getMongoUri,
  getRateLimitConfig,
  getReservationPolicy,
  getTrustedProxyHops,
} from "./config/env.js";

const DEFAULT_PORT = 3000 as const;

function resolvePort(): number {
  const raw = process.env["PORT"];
  if (raw === undefined) {
    return DEFAULT_PORT;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) ? DEFAULT_PORT : parsed;
}

/** Stop accepting requests, let open ones finish, then disconnect and exit. */
function shutDownOnSignals(server: Server): void {
  function shutDown(): void {
    server.close((): void => {
      disconnectDatabase().then(
        (): void => {
          process.exit(0);
        },
        (err: unknown): void => {
          console.error("Failed to close the database connection:", err);
          process.exit(1);
        },
      );
    });
    server.closeIdleConnections();
  }
  process.once("SIGTERM", shutDown);
  process.once("SIGINT", shutDown);
}

/**
 * Validate configuration, connect to MongoDB, then start serving HTTP
 * requests. Auth and policy settings are read here so a missing or weak
 * JWT_SECRET stops startup instead of failing the first request.
 */
async function start(): Promise<void> {
  const mongoUri = getMongoUri();
  getJwtSecret();
  getReservationPolicy();
  const rateLimits = getRateLimitConfig();
  const trustedProxyHops = getTrustedProxyHops();
  const frontendDirectory = getFrontendDirectory();
  await connectDatabase(mongoUri);

  const app = createApp({
    rateLimits,
    trustedProxyHops,
    ...(frontendDirectory !== undefined ? { frontendDirectory } : {}),
  });
  const port = resolvePort();

  // No host argument: Node listens on every interface (IPv4 and IPv6), as
  // containers and hosting platforms require. Express 5 passes listen errors
  // (e.g. EADDRINUSE) to this callback.
  const server = app.listen(port, (err?: Error): void => {
    if (err !== undefined) {
      console.error("Failed to start CampusHub backend:", err);
      process.exit(1);
    }
    console.log(`CampusHub backend listening on port ${port}`);
  });
  shutDownOnSignals(server);
}

start().catch((err: unknown): void => {
  console.error("Failed to start CampusHub backend:", err);
  process.exit(1);
});
