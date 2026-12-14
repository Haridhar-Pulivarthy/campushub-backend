/**
 * CH-06 regression tests: concurrent POST /reservations against the real
 * app and the in-memory MongoDB. Before the per-resource lock, 10
 * simultaneous requests for one slot created 7-9 overlapping reservations
 * (docs/security-audit.md, CH-06). These tests repeat that scenario many
 * times and require exactly one winner every time.
 */
import type { Express } from "express";
import request from "supertest";
import type { Response } from "supertest";

import { ReservationModel } from "../../models/Reservation.model.js";
import { ResourceModel } from "../../models/Resource.model.js";
import { activeLockCount } from "../../services/resourceLock.js";
import { createFunctionalTestApp } from "../../test/app.js";
import { bearerFor } from "../../test/auth.js";
import { futureSlot } from "../../test/times.js";

const RESERVATIONS_PATH = "/api/v1/reservations";
const CONCURRENT_REQUESTS = 10;
const ROUNDS = 25;
/**
 * Time budget for the 250-request test only. It takes 3-5 s here, so Jest's
 * default 5 s made it fail on a busy machine (and the leftover requests then
 * failed the tests after it). Every assertion still applies to every round.
 */
const STRESS_TEST_TIMEOUT_MS = 60_000;

async function seedResource(name: string): Promise<string> {
  const resource = await ResourceModel.create({
    name,
    type: "ROOM",
    location: "Library",
    isAvailable: true,
  });
  return resource._id.toString();
}

function statuses(responses: readonly Response[]): number[] {
  return responses.map((r: Response): number => r.status).sort();
}

describe("concurrent reservation creation (CH-06)", (): void => {
  const app: Express = createFunctionalTestApp();
  const tokens: string[] = [];

  beforeAll(async (): Promise<void> => {
    for (let i = 0; i < CONCURRENT_REQUESTS; i += 1) {
      tokens.push(await bearerFor(`racer-${i}`));
    }
  });

  afterEach((): void => {
    expect(activeLockCount()).toBe(0);
  });

  function book(
    token: string,
    resourceId: string,
    slot: { startTime: string; endTime: string },
  ): Promise<Response> {
    return request(app)
      .post(RESERVATIONS_PATH)
      .set("Authorization", token)
      .send({ resourceId, ...slot });
  }

  it(
    `gives exactly one of ${CONCURRENT_REQUESTS} simultaneous requests for a slot the booking (${ROUNDS} rounds)`,
    async (): Promise<void> => {
      const resourceId = await seedResource("Contested Room");

      for (let round = 0; round < ROUNDS; round += 1) {
        // A different day per round, so rounds never overlap each other.
        const slot = futureSlot(2 + round, 10);
        const responses = await Promise.all(
          tokens.map((token: string, i: number): Promise<Response> =>
            // Half the requests use upper-case hex: same resource, same lock.
            book(
              token,
              i % 2 === 0 ? resourceId : resourceId.toUpperCase(),
              slot,
            ),
          ),
        );

        expect(statuses(responses)).toEqual([
          201,
          ...Array<number>(CONCURRENT_REQUESTS - 1).fill(409),
        ]);
        for (const response of responses.filter((r) => r.status === 409)) {
          expect(response.body).toEqual({
            code: "RESERVATION_CONFLICT",
            message: expect.stringContaining("is already reserved"),
          });
        }
        await expect(
          ReservationModel.countDocuments({
            startTime: new Date(slot.startTime),
            status: { $in: ["PENDING", "CONFIRMED"] },
          }),
        ).resolves.toBe(1);
      }

      await expect(ReservationModel.countDocuments()).resolves.toBe(ROUNDS);
    },
    STRESS_TEST_TIMEOUT_MS,
  );

  it("still accepts simultaneous non-overlapping bookings of one resource", async (): Promise<void> => {
    const resourceId = await seedResource("Busy Room");

    // Back-to-back one-hour slots, 08:00-14:00, all requested at once.
    const responses = await Promise.all(
      tokens
        .slice(0, 6)
        .map((token: string, i: number): Promise<Response> =>
          book(token, resourceId, futureSlot(3, 8 + i)),
        ),
    );

    expect(statuses(responses)).toEqual([201, 201, 201, 201, 201, 201]);
    await expect(ReservationModel.countDocuments()).resolves.toBe(6);
  });

  it("does not make bookings for different resources wait on or block each other", async (): Promise<void> => {
    const resourceIds: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      resourceIds.push(await seedResource(`Room ${i}`));
    }
    const slot = futureSlot(4, 9);

    const responses = await Promise.all(
      resourceIds.map(async (resourceId: string): Promise<Response> =>
        book(await bearerFor(`owner-${resourceId}`), resourceId, slot),
      ),
    );

    expect(statuses(responses)).toEqual([201, 201, 201, 201, 201]);
  });

  it("returns a sanitized 500 when the operation fails inside the lock, then releases it", async (): Promise<void> => {
    const resourceId = await seedResource("Flaky Room");
    const slot = futureSlot(5, 9);
    const failure = jest
      .spyOn(ReservationModel, "exists")
      .mockImplementationOnce((): never => {
        throw new Error("simulated database failure at mongodb://secret-host");
      });
    const logged = jest.spyOn(console, "error").mockImplementation((): void => {
      // The error handler logs unexpected errors; keep test output clean.
    });

    try {
      const failed = await book(tokens[0] ?? "", resourceId, slot);
      expect(failed.status).toBe(500);
      expect(failed.body).toEqual({
        code: "INTERNAL_ERROR",
        message: "Internal Server Error",
      });
      expect(JSON.stringify(failed.body)).not.toContain("secret-host");
      expect(logged).toHaveBeenCalled();
      expect(activeLockCount()).toBe(0);

      // The same resource is immediately bookable again.
      const retried = await book(tokens[1] ?? "", resourceId, slot);
      expect(retried.status).toBe(201);
    } finally {
      failure.mockRestore();
      logged.mockRestore();
    }
  });

  it("releases the lock after a rejected booking (409 and unavailable resource)", async (): Promise<void> => {
    const resourceId = await seedResource("Room A");
    const slot = futureSlot(6, 9);

    expect((await book(tokens[0] ?? "", resourceId, slot)).status).toBe(201);
    expect((await book(tokens[1] ?? "", resourceId, slot)).status).toBe(409);
    expect(activeLockCount()).toBe(0);

    await ResourceModel.updateOne({ _id: resourceId }, { isAvailable: false });
    expect(
      (await book(tokens[2] ?? "", resourceId, futureSlot(7, 9))).status,
    ).toBe(400);
    expect(activeLockCount()).toBe(0);

    await ResourceModel.updateOne({ _id: resourceId }, { isAvailable: true });
    expect(
      (await book(tokens[3] ?? "", resourceId, futureSlot(7, 9))).status,
    ).toBe(201);
  });
});
