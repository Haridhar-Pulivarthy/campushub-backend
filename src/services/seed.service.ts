/**
 * Seed service — the starter catalogue of bookable campus resources.
 *
 * Run from the command line only (src/seed.ts); no HTTP endpoint exposes it.
 * Only resources are seeded: CampusHub stores no user accounts (a user is the
 * subject of a signed token), and reservations are made by users.
 */
import type { IResource } from "../models/Resource.model.js";
import { ResourceModel } from "../models/Resource.model.js";

export const STARTER_RESOURCES: readonly Readonly<IResource>[] = [
  {
    name: "Study Room 101",
    type: "ROOM",
    location: "Library - First Floor",
    isAvailable: true,
  },
  {
    name: "Study Room 202",
    type: "ROOM",
    location: "Library - Second Floor",
    isAvailable: true,
  },
  {
    name: "Projector 201",
    type: "EQUIPMENT",
    location: "Media Services",
    isAvailable: true,
  },
  {
    name: "Computer Lab A",
    type: "LAB",
    location: "Engineering Building",
    isAvailable: true,
  },
];

export interface SeedResult {
  /** Names of the resources this run added. */
  created: string[];
  /** Names that already existed and were left exactly as they were. */
  existing: string[];
}

/**
 * Add each starter resource whose name is not in the database yet. Safe to
 * rerun: existing resources are never modified ($setOnInsert only), nothing
 * is deleted, and reservations are not touched.
 */
export async function seedStarterResources(): Promise<SeedResult> {
  const result: SeedResult = { created: [], existing: [] };
  for (const resource of STARTER_RESOURCES) {
    const { upsertedCount } = await ResourceModel.updateOne(
      { name: resource.name },
      // A copy: Mongoose adds __v to the object it is given.
      { $setOnInsert: { ...resource } },
      { upsert: true },
    ).exec();
    (upsertedCount === 1 ? result.created : result.existing).push(
      resource.name,
    );
  }
  return result;
}
