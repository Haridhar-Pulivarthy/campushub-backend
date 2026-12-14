/**
 * Jest global setup: runs once, before the parallel workers start.
 *
 * Starting one in-memory server downloads the mongod binary if it is not
 * cached yet. Without this, on a fresh checkout every worker downloads it at
 * the same time and some suites fail on the download's lock file.
 */
import { MongoMemoryServer } from "mongodb-memory-server";

export default async function globalSetup(): Promise<void> {
  const server = await MongoMemoryServer.create();
  await server.stop();
}
