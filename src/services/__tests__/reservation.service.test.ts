import type { CreateReservationRequest } from "../../../shared/api.js";
import type { ReservationPolicy } from "../../config/env.js";
import { ReservationModel } from "../../models/Reservation.model.js";
import type { IReservation } from "../../models/Reservation.model.js";
import { ResourceModel } from "../../models/Resource.model.js";
import { ConflictError, NotFoundError, ValidationError } from "../errors.js";
import type { DomainError, ErrorCode } from "../errors.js";
import {
  cancelReservation,
  createReservation,
  getReservationOwner,
} from "../reservation.service.js";
import type { CreateReservationOptions } from "../reservation.service.js";

const USER_ID = "student-001";
const OTHER_USER_ID = "student-002";

const SLOT_START = "2030-01-15T10:00:00.000Z";
const SLOT_END = "2030-01-15T11:00:00.000Z";
const ONE_MS_BEFORE_SLOT_END = "2030-01-15T10:59:59.999Z";
const ONE_MS_AFTER_SLOT_START = "2030-01-15T10:00:00.001Z";
const AFTER_SLOT_END = "2030-01-15T12:00:00.000Z";
const BEFORE_SLOT_START = "2030-01-15T09:00:00.000Z";

const NONEXISTENT_RESOURCE_ID = "507f1f77bcf86cd799439011";

/**
 * A fixed clock and explicit policy keep every case deterministic: the
 * fixed 2030 slots above are one day after NOW, well inside the limits.
 */
const NOW = new Date("2030-01-14T10:00:00.000Z");
const POLICY: ReservationPolicy = {
  maxDurationMinutes: 480,
  maxAdvanceDays: 90,
};
const AT_NOW: CreateReservationOptions = { now: NOW, policy: POLICY };

type DomainErrorClass = new (code: ErrorCode, message: string) => DomainError;

/** Resource model fixture: the resource service has no creation method. */
async function seedResource(): Promise<string> {
  const resource = await ResourceModel.create({
    name: "Study Room 101",
    type: "ROOM",
    location: "Library",
    isAvailable: true,
  });
  return resource._id.toString();
}

function findPersisted(id: string): Promise<IReservation> {
  return ReservationModel.findById(id).orFail().lean<IReservation>().exec();
}

async function expectDomainError(
  action: Promise<unknown>,
  errorClass: DomainErrorClass,
  code: ErrorCode,
  message?: string,
): Promise<void> {
  const outcome: unknown = await action.then(
    (): string => "resolved",
    (reason: unknown): unknown => reason,
  );
  expect(outcome).toBeInstanceOf(errorClass);
  expect(outcome).toMatchObject(
    message === undefined ? { code } : { code, message },
  );
}

describe("reservation service", (): void => {
  let resourceId: string;

  function slot(
    overrides: Partial<CreateReservationRequest> = {},
  ): CreateReservationRequest {
    return {
      resourceId,
      startTime: SLOT_START,
      endTime: SLOT_END,
      ...overrides,
    };
  }

  beforeEach(async (): Promise<void> => {
    resourceId = await seedResource();
  });

  describe("creating a reservation", (): void => {
    it("persists the resource, owner, times, and PENDING status", async (): Promise<void> => {
      const created = await createReservation(slot(), USER_ID, AT_NOW);

      const persisted = await findPersisted(created.id);
      expect(persisted.resourceId.toString()).toBe(resourceId);
      expect(persisted.userId).toBe(USER_ID);
      expect(persisted.startTime.toISOString()).toBe(SLOT_START);
      expect(persisted.endTime.toISOString()).toBe(SLOT_END);
      expect(persisted.status).toBe("PENDING");
    });
  });

  describe("cancelling a reservation", (): void => {
    it("persists CANCELLED status", async (): Promise<void> => {
      const created = await createReservation(slot(), USER_ID, AT_NOW);

      await cancelReservation(created.id, USER_ID);

      const persisted = await findPersisted(created.id);
      expect(persisted.status).toBe("CANCELLED");
    });

    it("frees the slot for a new booking", async (): Promise<void> => {
      const created = await createReservation(slot(), USER_ID, AT_NOW);
      await cancelReservation(created.id, USER_ID);

      const rebooked = await createReservation(slot(), OTHER_USER_ID, AT_NOW);

      const persisted = await findPersisted(rebooked.id);
      expect(persisted.userId).toBe(OTHER_USER_ID);
      expect(persisted.status).toBe("PENDING");
      await expect(ReservationModel.countDocuments()).resolves.toBe(2);
    });

    it("never modifies another user's reservation (owner is in the filter)", async (): Promise<void> => {
      const created = await createReservation(slot(), USER_ID, AT_NOW);

      await expectDomainError(
        cancelReservation(created.id, OTHER_USER_ID),
        NotFoundError,
        "RESERVATION_NOT_FOUND",
      );

      const persisted = await findPersisted(created.id);
      expect(persisted.status).toBe("PENDING");
    });
  });

  describe("reservation owner lookup", (): void => {
    it("returns the stored owner", async (): Promise<void> => {
      const created = await createReservation(slot(), USER_ID, AT_NOW);

      await expect(getReservationOwner(created.id)).resolves.toBe(USER_ID);
    });

    it("rejects a malformed id and an unknown id", async (): Promise<void> => {
      await expectDomainError(
        getReservationOwner("not-an-object-id"),
        ValidationError,
        "INVALID_RESERVATION_ID",
      );
      await expectDomainError(
        getReservationOwner(NONEXISTENT_RESOURCE_ID),
        NotFoundError,
        "RESERVATION_NOT_FOUND",
      );
    });
  });

  describe("overlap boundary", (): void => {
    beforeEach(async (): Promise<void> => {
      await createReservation(slot(), USER_ID, AT_NOW);
    });

    it("rejects an exact duplicate", async (): Promise<void> => {
      await expectDomainError(
        createReservation(slot(), OTHER_USER_ID, AT_NOW),
        ConflictError,
        "RESERVATION_CONFLICT",
      );
      await expect(ReservationModel.countDocuments()).resolves.toBe(1);
    });

    it("rejects a booking overlapping the end by 1 ms", async (): Promise<void> => {
      await expectDomainError(
        createReservation(
          slot({
            startTime: ONE_MS_BEFORE_SLOT_END,
            endTime: AFTER_SLOT_END,
          }),
          USER_ID,
          AT_NOW,
        ),
        ConflictError,
        "RESERVATION_CONFLICT",
      );
      await expect(ReservationModel.countDocuments()).resolves.toBe(1);
    });

    it("rejects a booking overlapping the start by 1 ms", async (): Promise<void> => {
      await expectDomainError(
        createReservation(
          slot({
            startTime: BEFORE_SLOT_START,
            endTime: ONE_MS_AFTER_SLOT_START,
          }),
          USER_ID,
          AT_NOW,
        ),
        ConflictError,
        "RESERVATION_CONFLICT",
      );
      await expect(ReservationModel.countDocuments()).resolves.toBe(1);
    });

    it("accepts a booking starting exactly when the previous one ends", async (): Promise<void> => {
      const adjacent = await createReservation(
        slot({ startTime: SLOT_END, endTime: AFTER_SLOT_END }),
        USER_ID,
        AT_NOW,
      );

      const persisted = await findPersisted(adjacent.id);
      expect(persisted.startTime.toISOString()).toBe(SLOT_END);
      await expect(ReservationModel.countDocuments()).resolves.toBe(2);
    });
  });

  describe("invalid requests", (): void => {
    it("rejects an end time before the start time", async (): Promise<void> => {
      await expectDomainError(
        createReservation(
          slot({ startTime: SLOT_END, endTime: SLOT_START }),
          USER_ID,
          AT_NOW,
        ),
        ValidationError,
        "INVALID_RESERVATION",
      );
      await expect(ReservationModel.countDocuments()).resolves.toBe(0);
    });

    it("rejects a zero-length reservation", async (): Promise<void> => {
      await expectDomainError(
        createReservation(
          slot({ startTime: SLOT_START, endTime: SLOT_START }),
          USER_ID,
          AT_NOW,
        ),
        ValidationError,
        "INVALID_RESERVATION",
      );
      await expect(ReservationModel.countDocuments()).resolves.toBe(0);
    });

    it("rejects a valid ObjectId for a nonexistent resource", async (): Promise<void> => {
      await expectDomainError(
        createReservation(
          slot({ resourceId: NONEXISTENT_RESOURCE_ID }),
          USER_ID,
          AT_NOW,
        ),
        ValidationError,
        "INVALID_RESERVATION",
      );
      await expect(ReservationModel.countDocuments()).resolves.toBe(0);
    });
  });

  describe("date-time format", (): void => {
    it.each([
      ["a date without a time", "2030-01-15"],
      ["a local time without a time zone", "2030-01-15T10:00:00"],
      ["a number-like string Date.parse accepts", "1"],
      ["a human-readable date", "January 15, 2030 10:00 UTC"],
      ["a day that does not exist", "2030-02-30T10:00:00Z"],
      ["an hour out of range", "2030-01-15T24:00:00Z"],
      ["an offset out of range", "2030-01-15T10:00:00+24:00"],
      ["trailing text", "2030-01-15T10:00:00Z extra"],
      ["milliseconds without seconds", "2030-01-15T10:00.500Z"],
      ["milliseconds with fewer than three digits", "2030-01-15T10:00:00.5Z"],
    ])(
      "rejects %s",
      async (_label: string, startTime: string): Promise<void> => {
        await expectDomainError(
          createReservation(slot({ startTime }), USER_ID, AT_NOW),
          ValidationError,
          "INVALID_RESERVATION",
          "startTime must be a valid ISO-8601 date-time",
        );
        await expect(ReservationModel.countDocuments()).resolves.toBe(0);
      },
    );

    it("accepts an explicit offset and stores the UTC instant", async (): Promise<void> => {
      const created = await createReservation(
        slot({
          startTime: "2030-01-15T12:00+02:00",
          endTime: "2030-01-15T13:00:00.000+02:00",
        }),
        USER_ID,
        AT_NOW,
      );

      expect(created.startTime).toBe(SLOT_START);
      expect(created.endTime).toBe(SLOT_END);
    });
  });

  describe("reservation policy", (): void => {
    function at(offsetMs: number): string {
      return new Date(NOW.getTime() + offsetMs).toISOString();
    }
    const HOUR = 3_600_000;
    const DAY = 24 * HOUR;

    it("accepts a booking that starts exactly now", async (): Promise<void> => {
      await expect(
        createReservation(
          slot({ startTime: at(0), endTime: at(HOUR) }),
          USER_ID,
          AT_NOW,
        ),
      ).resolves.toMatchObject({ status: "PENDING" });
    });

    it("rejects a booking that starts 1 ms in the past", async (): Promise<void> => {
      await expectDomainError(
        createReservation(
          slot({ startTime: at(-1), endTime: at(HOUR) }),
          USER_ID,
          AT_NOW,
        ),
        ValidationError,
        "INVALID_RESERVATION",
        "startTime must not be in the past",
      );
      await expect(ReservationModel.countDocuments()).resolves.toBe(0);
    });

    it("accepts exactly the maximum duration", async (): Promise<void> => {
      await expect(
        createReservation(
          slot({ startTime: at(DAY), endTime: at(DAY + 8 * HOUR) }),
          USER_ID,
          AT_NOW,
        ),
      ).resolves.toMatchObject({ status: "PENDING" });
    });

    it("rejects a booking 1 ms longer than the maximum duration", async (): Promise<void> => {
      await expectDomainError(
        createReservation(
          slot({ startTime: at(DAY), endTime: at(DAY + 8 * HOUR + 1) }),
          USER_ID,
          AT_NOW,
        ),
        ValidationError,
        "INVALID_RESERVATION",
        "A reservation may last at most 480 minutes",
      );
      await expect(ReservationModel.countDocuments()).resolves.toBe(0);
    });

    it("accepts a start exactly at the scheduling horizon", async (): Promise<void> => {
      await expect(
        createReservation(
          slot({ startTime: at(90 * DAY), endTime: at(90 * DAY + HOUR) }),
          USER_ID,
          AT_NOW,
        ),
      ).resolves.toMatchObject({ status: "PENDING" });
    });

    it("rejects a start 1 ms beyond the scheduling horizon", async (): Promise<void> => {
      await expectDomainError(
        createReservation(
          slot({ startTime: at(90 * DAY + 1), endTime: at(90 * DAY + HOUR) }),
          USER_ID,
          AT_NOW,
        ),
        ValidationError,
        "INVALID_RESERVATION",
        "startTime must be within 90 days from now",
      );
      await expect(ReservationModel.countDocuments()).resolves.toBe(0);
    });

    it("applies a configured policy", async (): Promise<void> => {
      await expectDomainError(
        createReservation(slot(), USER_ID, {
          now: NOW,
          policy: { maxDurationMinutes: 30, maxAdvanceDays: 90 },
        }),
        ValidationError,
        "INVALID_RESERVATION",
        "A reservation may last at most 30 minutes",
      );
    });
  });
});
