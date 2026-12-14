/**
 * Lab 10 security regression tests: authentication (401), ownership-based
 * authorization (403), structural sanitization and strict validation (400),
 * and public endpoints. Every rejected request is also checked to leave the
 * database unchanged.
 */
import { randomBytes } from "node:crypto";

import type { Express } from "express";
import { Types } from "mongoose";
import request from "supertest";

import { ReservationModel } from "../../models/Reservation.model.js";
import type { IReservation } from "../../models/Reservation.model.js";
import { ResourceModel } from "../../models/Resource.model.js";
import { createFunctionalTestApp } from "../../test/app.js";
import { base64UrlJson, bearerFor, customToken } from "../../test/auth.js";
import { futureSlot } from "../../test/times.js";

const RESERVATIONS_PATH = "/api/v1/reservations";
const OWNER_ID = "student-001";
const OTHER_ID = "student-002";
const UNAUTHENTICATED = {
  code: "UNAUTHENTICATED",
  message: "Authentication required",
};
const SLOT = futureSlot(3, 9);

interface StoredState {
  count: number;
  statuses: string[];
}

async function seedResource(): Promise<string> {
  const resource = await ResourceModel.create({
    name: "Study Room 101",
    type: "ROOM",
    location: "Library",
    isAvailable: true,
  });
  return resource._id.toString();
}

async function seedReservation(
  resourceId: string,
  userId: string,
): Promise<string> {
  const reservation = await ReservationModel.create({
    resourceId: new Types.ObjectId(resourceId),
    userId,
    startTime: new Date(SLOT.startTime),
    endTime: new Date(SLOT.endTime),
    status: "PENDING",
  });
  return reservation._id.toString();
}

async function storedState(): Promise<StoredState> {
  const docs = await ReservationModel.find()
    .sort({ _id: 1 })
    .lean<IReservation[]>()
    .exec();
  return { count: docs.length, statuses: docs.map((d) => d.status) };
}

describe("security", (): void => {
  const app: Express = createFunctionalTestApp();
  let resourceId: string;
  let ownerAuth: string;
  let otherAuth: string;

  beforeAll(async (): Promise<void> => {
    ownerAuth = await bearerFor(OWNER_ID);
    otherAuth = await bearerFor(OTHER_ID);
  });

  beforeEach(async (): Promise<void> => {
    resourceId = await seedResource();
  });

  describe("authentication (401)", (): void => {
    let reservationId: string;

    beforeEach(async (): Promise<void> => {
      reservationId = await seedReservation(resourceId, OWNER_ID);
    });

    /** Send `authorization` (or none) to every protected route. */
    async function expectRejectedEverywhere(
      authorization: string | undefined,
    ): Promise<void> {
      const before = await storedState();
      const withAuth = (req: request.Test): request.Test =>
        authorization === undefined
          ? req
          : req.set("Authorization", authorization);

      const responses = [
        await withAuth(request(app).post(RESERVATIONS_PATH)).send({
          resourceId,
          ...SLOT,
        }),
        await withAuth(
          request(app).get(`${RESERVATIONS_PATH}/user/${OWNER_ID}`),
        ),
        await withAuth(
          request(app).patch(`${RESERVATIONS_PATH}/${reservationId}/cancel`),
        ),
      ];

      for (const response of responses) {
        expect(response.status).toBe(401);
        expect(response.body).toEqual(UNAUTHENTICATED);
        expect(response.headers["www-authenticate"]).toBe(
          'Bearer realm="campushub"',
        );
      }
      await expect(storedState()).resolves.toEqual(before);
    }

    it("rejects a missing Authorization header", async (): Promise<void> => {
      await expectRejectedEverywhere(undefined);
    });

    it.each([
      ["an empty header", ""],
      ["the Basic scheme", "Basic c3R1ZGVudDpwYXNz"],
      ["a scheme without a token", "Bearer"],
      ["a token that is not a JWT", "Bearer not-a-jwt"],
      ["two tokens", "Bearer a.b.c d.e.f"],
      ["an over-long header", `Bearer ${"a".repeat(5000)}.b.c`],
    ])(
      "rejects a malformed header: %s",
      async (_label: string, header: string): Promise<void> => {
        await expectRejectedEverywhere(header);
      },
    );

    it("rejects an unsigned identity header in place of a token", async (): Promise<void> => {
      const before = await storedState();

      const response = await request(app)
        .get(`${RESERVATIONS_PATH}/user/${OWNER_ID}`)
        .set("X-User-Id", OWNER_ID);

      expect(response.status).toBe(401);
      await expect(storedState()).resolves.toEqual(before);
    });

    it("rejects a token signed with a different secret", async (): Promise<void> => {
      const token = await customToken(OWNER_ID, {
        secret: new Uint8Array(randomBytes(48)),
      });
      await expectRejectedEverywhere(`Bearer ${token}`);
    });

    it("rejects a tampered token (payload changed, signature kept)", async (): Promise<void> => {
      const token = await customToken(OTHER_ID);
      const [header, , signature] = token.split(".");
      const forgedPayload = base64UrlJson({
        sub: OWNER_ID,
        role: "student",
        iss: "campushub-auth",
        aud: "campushub-api",
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 600,
      });
      await expectRejectedEverywhere(
        `Bearer ${header ?? ""}.${forgedPayload}.${signature ?? ""}`,
      );
    });

    it("rejects an expired token", async (): Promise<void> => {
      const now = Math.floor(Date.now() / 1000);
      const token = await customToken(OWNER_ID, {
        claims: { iat: now - 120, exp: now - 60 },
      });
      await expectRejectedEverywhere(`Bearer ${token}`);
    });

    it("rejects a token issued more than 12 hours ago, even if unexpired", async (): Promise<void> => {
      const now = Math.floor(Date.now() / 1000);
      const token = await customToken(OWNER_ID, {
        claims: { iat: now - 13 * 3600, exp: now + 3600 },
      });
      await expectRejectedEverywhere(`Bearer ${token}`);
    });

    it.each<[string, Record<string, unknown>]>([
      ["a wrong issuer", { iss: "someone-else" }],
      ["a wrong audience", { aud: "another-api" }],
      ["an unsupported role", { role: "admin" }],
      ["a missing role", { role: undefined }],
      ["a missing subject", { sub: undefined }],
      ["a missing expiry", { exp: undefined }],
      ["a missing issued-at", { iat: undefined }],
      ["an empty subject", { sub: "" }],
      ["a subject with unsafe characters", { sub: "<script>" }],
      ["a subject longer than 64 characters", { sub: "s".repeat(65) }],
      ["a non-string subject", { sub: { $ne: null } }],
    ])(
      "rejects a token with %s",
      async (
        _label: string,
        claims: Record<string, unknown>,
      ): Promise<void> => {
        const token = await customToken(OWNER_ID, { claims });
        await expectRejectedEverywhere(`Bearer ${token}`);
      },
    );

    it("rejects a token signed with an algorithm other than HS256", async (): Promise<void> => {
      const token = await customToken(OWNER_ID, { alg: "HS512" });
      await expectRejectedEverywhere(`Bearer ${token}`);
    });

    it('rejects an unsigned token (alg "none")', async (): Promise<void> => {
      const now = Math.floor(Date.now() / 1000);
      const header = base64UrlJson({ alg: "none", typ: "JWT" });
      const payload = base64UrlJson({
        sub: OWNER_ID,
        role: "student",
        iss: "campushub-auth",
        aud: "campushub-api",
        iat: now,
        exp: now + 600,
      });
      // The pattern needs a non-empty third segment; "none" tokens have none.
      await expectRejectedEverywhere(`Bearer ${header}.${payload}.`);
      await expectRejectedEverywhere(`Bearer ${header}.${payload}.x`);
    });

    it("accepts a valid token with a lowercase scheme name", async (): Promise<void> => {
      const token = ownerAuth.slice("Bearer ".length);

      const response = await request(app)
        .get(`${RESERVATIONS_PATH}/user/${OWNER_ID}`)
        .set("Authorization", `bearer ${token}`);

      expect(response.status).toBe(200);
    });
  });

  describe("ownership and the owner's own workflow", (): void => {
    it("lets the owner create, read, and cancel their reservation", async (): Promise<void> => {
      const created = await request(app)
        .post(RESERVATIONS_PATH)
        .set("Authorization", ownerAuth)
        .send({ resourceId, ...SLOT });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({
        userId: OWNER_ID,
        status: "PENDING",
      });
      const id: unknown = created.body.id;
      expect(typeof id).toBe("string");

      const listed = await request(app)
        .get(`${RESERVATIONS_PATH}/user/${OWNER_ID}`)
        .set("Authorization", ownerAuth);
      expect(listed.status).toBe(200);
      expect(listed.body).toEqual([created.body]);

      const cancelled = await request(app)
        .patch(`${RESERVATIONS_PATH}/${String(id)}/cancel`)
        .set("Authorization", ownerAuth);
      expect(cancelled.status).toBe(200);
      expect(cancelled.body).toMatchObject({ id, status: "CANCELLED" });
    });

    it.each([
      ["another user's id", OTHER_ID],
      ["the caller's own id", OWNER_ID],
    ])(
      "rejects a create request that names %s as userId",
      async (_label: string, userId: string): Promise<void> => {
        const response = await request(app)
          .post(RESERVATIONS_PATH)
          .set("Authorization", ownerAuth)
          .send({ resourceId, userId, ...SLOT });

        expect(response.status).toBe(400);
        expect(response.body).toEqual({
          code: "INVALID_BODY",
          message:
            "userId is not accepted; reservations belong to the authenticated user",
        });
        await expect(ReservationModel.countDocuments()).resolves.toBe(0);
      },
    );

    it("rejects a create request with CONFIRMED status", async (): Promise<void> => {
      const response = await request(app)
        .post(RESERVATIONS_PATH)
        .set("Authorization", ownerAuth)
        .send({ resourceId, status: "CONFIRMED", ...SLOT });

      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        code: "INVALID_BODY",
        message: "status is not accepted; new reservations are always PENDING",
      });
      await expect(ReservationModel.countDocuments()).resolves.toBe(0);
    });

    it("rejects any field outside the allowlist", async (): Promise<void> => {
      const response = await request(app)
        .post(RESERVATIONS_PATH)
        .set("Authorization", ownerAuth)
        .send({ resourceId, ...SLOT, _id: "000000000000000000000001" });

      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        code: "INVALID_BODY",
        message: "Only resourceId, startTime, and endTime are accepted",
      });
      await expect(ReservationModel.countDocuments()).resolves.toBe(0);
    });

    it("forbids reading another user's reservations", async (): Promise<void> => {
      await seedReservation(resourceId, OWNER_ID);

      const response = await request(app)
        .get(`${RESERVATIONS_PATH}/user/${OWNER_ID}`)
        .set("Authorization", otherAuth);

      expect(response.status).toBe(403);
      expect(response.body).toEqual({
        code: "FORBIDDEN",
        message: "You can only view your own reservations",
      });
    });

    it("forbids cancelling another user's reservation and leaves it unchanged", async (): Promise<void> => {
      const id = await seedReservation(resourceId, OWNER_ID);
      const before = await storedState();

      const response = await request(app)
        .patch(`${RESERVATIONS_PATH}/${id}/cancel`)
        .set("Authorization", otherAuth);

      expect(response.status).toBe(403);
      expect(response.body).toEqual({
        code: "FORBIDDEN",
        message: "You can only cancel your own reservations",
      });
      await expect(storedState()).resolves.toEqual(before);
    });

    it("checks the path before ownership: a malformed user id is 400, not 403", async (): Promise<void> => {
      for (const userId of ["%24ne", "student%20001", "s".repeat(65)]) {
        const response = await request(app)
          .get(`${RESERVATIONS_PATH}/user/${userId}`)
          .set("Authorization", ownerAuth);

        expect(response.status).toBe(400);
        expect(response.body).toMatchObject({ code: "INVALID_USER_ID" });
      }
    });
  });

  describe("sanitization (400)", (): void => {
    it.each<[string, Record<string, unknown>]>([
      ["an operator object in resourceId", { resourceId: { $gt: "" } }],
      ["an operator object in startTime", { startTime: { $gte: "" } }],
      ["an operator object in endTime", { endTime: { $ne: null } }],
      ["an operator object in userId", { userId: { $ne: null } }],
      ["an operator object in status", { status: { $ne: "PENDING" } }],
      ["an array value", { startTime: [SLOT.startTime] }],
    ])(
      "rejects %s without persisting",
      async (
        _label: string,
        overrides: Record<string, unknown>,
      ): Promise<void> => {
        const response = await request(app)
          .post(RESERVATIONS_PATH)
          .set("Authorization", ownerAuth)
          .send({ resourceId, ...SLOT, ...overrides });

        expect(response.status).toBe(400);
        expect(response.body).toEqual({
          code: "INVALID_BODY",
          message:
            "Request body values must be strings, numbers, booleans, or null",
        });
        await expect(ReservationModel.countDocuments()).resolves.toBe(0);
      },
    );

    it.each([
      ["a $where operator key", '{"$where":"1"}'],
      ["a dotted key", '{"resourceId.x":"1"}'],
      ["a __proto__ key", '{"__proto__":{"status":"CONFIRMED"}}'],
      ["a constructor key", '{"constructor":{"prototype":{}}}'],
    ])(
      "rejects a body with %s",
      async (_label: string, extra: string): Promise<void> => {
        const body = `{"resourceId":"${resourceId}","startTime":"${SLOT.startTime}","endTime":"${SLOT.endTime}",${extra.slice(1)}`;

        const response = await request(app)
          .post(RESERVATIONS_PATH)
          .set("Authorization", ownerAuth)
          .set("Content-Type", "application/json")
          .send(body);

        expect(response.status).toBe(400);
        expect(response.body).toEqual({
          code: "INVALID_BODY",
          message: "Request body contains a disallowed field name",
        });
        expect(({} as Record<string, unknown>)["status"]).toBeUndefined();
        await expect(ReservationModel.countDocuments()).resolves.toBe(0);
      },
    );

    it("rejects a JSON array body", async (): Promise<void> => {
      const response = await request(app)
        .post(RESERVATIONS_PATH)
        .set("Authorization", ownerAuth)
        .send([{ resourceId, ...SLOT }]);

      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        code: "INVALID_BODY",
        message: "Request body must be a JSON object",
      });
      await expect(ReservationModel.countDocuments()).resolves.toBe(0);
    });

    it.each([
      ["an operator in brackets", "type[$ne]=ROOM"],
      ["a prototype key", "__proto__=x"],
      ["a dotted name", "type.x=ROOM"],
    ])(
      "rejects a query string with %s",
      async (_label: string, query: string): Promise<void> => {
        const response = await request(app).get(`/api/v1/resources?${query}`);

        expect(response.status).toBe(400);
        expect(response.body).toEqual({
          code: "INVALID_QUERY",
          message: "Query parameter names must be simple identifiers",
        });
      },
    );

    it("treats a path value that looks like an operator as a malformed id", async (): Promise<void> => {
      const response = await request(app)
        .patch(
          `${RESERVATIONS_PATH}/${encodeURIComponent('{"$ne":null}')}/cancel`,
        )
        .set("Authorization", ownerAuth);

      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        code: "INVALID_RESERVATION_ID",
        message: "id must be a valid ObjectId",
      });
    });
  });

  describe("timestamp validation over HTTP", (): void => {
    it.each<[string, { startTime: string; endTime: string }, string]>([
      [
        "a start in the past",
        futureSlot(-1, 10),
        "startTime must not be in the past",
      ],
      [
        "a booking longer than 8 hours",
        futureSlot(3, 8, 9 * 60),
        "A reservation may last at most 480 minutes",
      ],
      [
        "a start more than 90 days ahead",
        futureSlot(92, 10),
        "startTime must be within 90 days from now",
      ],
      [
        "a time without a time zone",
        { startTime: "2030-01-15T10:00:00", endTime: SLOT.endTime },
        "startTime must be a valid ISO-8601 date-time",
      ],
    ])(
      "rejects %s without persisting",
      async (
        _label: string,
        times: { startTime: string; endTime: string },
        message: string,
      ): Promise<void> => {
        const response = await request(app)
          .post(RESERVATIONS_PATH)
          .set("Authorization", ownerAuth)
          .send({ resourceId, ...times });

        expect(response.status).toBe(400);
        expect(response.body).toEqual({ code: "INVALID_RESERVATION", message });
        await expect(ReservationModel.countDocuments()).resolves.toBe(0);
      },
    );
  });

  describe("public endpoints", (): void => {
    it.each([
      ["without credentials", undefined],
      ["with an invalid token", "Bearer not.a.token"],
    ])(
      "serves /health and /resources %s",
      async (
        _label: string,
        authorization: string | undefined,
      ): Promise<void> => {
        for (const path of ["/api/v1/health", "/api/v1/resources"]) {
          const req = request(app).get(path);
          const response =
            authorization === undefined
              ? await req
              : await req.set("Authorization", authorization);
          expect(response.status).toBe(200);
        }
      },
    );
  });
});
