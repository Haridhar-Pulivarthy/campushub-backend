/**
 * Seed command: adds the starter resources to the database in MONGODB_URI.
 *
 * Usage, after `npm run build`: `npm run seed`. In the production image:
 * `node dist/seed.js`. Safe to rerun (see services/seed.service.ts). The URI
 * is never printed.
 */
import { connectDatabase, disconnectDatabase } from "./config/database.js";
import { getMongoUri } from "./config/env.js";
import { seedStarterResources } from "./services/seed.service.js";

async function seed(): Promise<void> {
  await connectDatabase(getMongoUri());
  try {
    const { created, existing } = await seedStarterResources();
    console.log(`Added: ${created.join(", ") || "none"}`);
    console.log(
      `Already present (unchanged): ${existing.join(", ") || "none"}`,
    );
  } finally {
    await disconnectDatabase();
  }
}

seed().catch((err: unknown): void => {
  console.error("Seeding failed:", err);
  process.exitCode = 1;
});
