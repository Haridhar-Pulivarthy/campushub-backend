/**
 * Lab 10 HTTP hardening regression tests: rate limiting (CH-11), security
 * headers (CH-12), and request body parsing (CH-07 / CH-13). Each test
 * builds its own app, so limiter counters are never shared between tests.
 */
import { gzipSync, deflateSync } from "node:zlib";

import type { Express } from "express";
import request from "supertest";

import { createApp } from "../../app.js";
import { ReservationModel } from "../../models/Reservation.model.js";
import { ResourceModel } from "../../models/Resource.model.js";
import { createFunctionalTestApp } from "../../test/app.js";
import { bearerFor } from "../../test/auth.js";
import { futureSlot } from "../../test/times.js";

const HEALTH_PATH = "/api/v1/health";
const RESERVATIONS_PATH = "/api/v1/reservations";
const RATE_LIMITED = {
  code: "RATE_LIMITED",
  message: "Too many requests; try again later",
};

function appWithLimits(api: number, writes: number): Express {
  return createApp({
    rateLimits: {
      windowMs: 60_000,
      apiRequestsPerWindow: api,
      reservationWritesPerWindow: writes,
    },
  });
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

describe("HTTP hardening", (): void => {
  describe("API rate limit (per client IP)", (): void => {
    it("answers 429 RATE_LIMITED with rate-limit headers once the limit is reached", async (): Promise<void> => {
      const app = appWithLimits(3, 100);

      for (let i = 0; i < 3; i += 1) {
        const ok = await request(app).get(HEALTH_PATH);
        expect(ok.status).toBe(200);
        expect(ok.headers["ratelimit-policy"]).toMatch(/^"api"; q=3; w=60\b/);
        const remaining = /^"api"; r=(\d+); t=\d+/.exec(
          String(ok.headers["ratelimit"]),
        )?.[1];
        expect(Number(remaining)).toBe(2 - i);
      }

      const limited = await request(app).get("/api/v1/resources");
      expect(limited.status).toBe(429);
      expect(limited.body).toEqual(RATE_LIMITED);
      expect(limited.headers["ratelimit"]).toMatch(/^"api"; r=0; t=\d+/);
      expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
    });

    it("ignores client-supplied X-Forwarded-For when identifying the client", async (): Promise<void> => {
      const app = appWithLimits(2, 100);
      // express-rate-limit warns once that it saw X-Forwarded-For while
      // `trust proxy` is off: that is the configuration under test.
      const warned = jest
        .spyOn(console, "error")
        .mockImplementation((): void => undefined);

      try {
        const responses = [];
        for (let i = 0; i < 4; i += 1) {
          responses.push(
            await request(app)
              .get(HEALTH_PATH)
              .set("X-Forwarded-For", `203.0.113.${i}`),
          );
        }
        expect(responses.map((r) => r.status)).toEqual([200, 200, 429, 429]);
      } finally {
        warned.mockRestore();
      }
    });

    it("keeps separate counters per app instance (no shared test state)", async (): Promise<void> => {
      const first = appWithLimits(1, 100);
      const second = appWithLimits(1, 100);

      expect((await request(first).get(HEALTH_PATH)).status).toBe(200);
      expect((await request(first).get(HEALTH_PATH)).status).toBe(429);
      expect((await request(second).get(HEALTH_PATH)).status).toBe(200);
    });
  });

  describe("reservation write limit (per authenticated user)", (): void => {
    it("limits each user's creates and cancels without affecting other users", async (): Promise<void> => {
      const app = appWithLimits(1_000, 2);
      const resourceId = await seedResource();
      const alice = await bearerFor("alice");
      const bob = await bearerFor("bob");
      const create = (auth: string, day: number): request.Test =>
        request(app)
          .post(RESERVATIONS_PATH)
          .set("Authorization", auth)
          .send({ resourceId, ...futureSlot(day, 10) });

      const first = await create(alice, 2);
      expect(first.status).toBe(201);
      const firstId: unknown = first.body.id;
      expect(
        (
          await request(app)
            .patch(`${RESERVATIONS_PATH}/${String(firstId)}/cancel`)
            .set("Authorization", alice)
        ).status,
      ).toBe(200);

      const limited = await create(alice, 3);
      expect(limited.status).toBe(429);
      expect(limited.body).toEqual(RATE_LIMITED);
      expect(limited.headers["ratelimit-policy"]).toMatch(
        /"reservation-writes"; q=2; w=60\b/,
      );

      // Reads are not writes, and other users have their own budget.
      expect(
        (
          await request(app)
            .get(`${RESERVATIONS_PATH}/user/alice`)
            .set("Authorization", alice)
        ).status,
      ).toBe(200);
      expect((await create(bob, 4)).status).toBe(201);

      // The rejected request created nothing.
      await expect(
        ReservationModel.countDocuments({ userId: "alice" }),
      ).resolves.toBe(1);
    });

    it("rejects unauthenticated writes with 401 before they count", async (): Promise<void> => {
      const app = appWithLimits(1_000, 1);
      const resourceId = await seedResource();

      for (let i = 0; i < 3; i += 1) {
        const anonymous = await request(app)
          .post(RESERVATIONS_PATH)
          .send({ resourceId, ...futureSlot(2, 10) });
        expect(anonymous.status).toBe(401);
      }
      const owner = await bearerFor("student-001");
      expect(
        (
          await request(app)
            .post(RESERVATIONS_PATH)
            .set("Authorization", owner)
            .send({ resourceId, ...futureSlot(2, 10) })
        ).status,
      ).toBe(201);
    });
  });

  describe("security headers", (): void => {
    it("sends helmet's headers and a deny-all CSP, without X-Powered-By or CORS", async (): Promise<void> => {
      const response = await request(createFunctionalTestApp())
        .get(HEALTH_PATH)
        .set("Origin", "https://evil.example");

      expect(response.status).toBe(200);
      expect(response.headers["x-powered-by"]).toBeUndefined();
      expect(response.headers["content-security-policy"]).toBe(
        "default-src 'none';base-uri 'none';form-action 'none';frame-ancestors 'none'",
      );
      expect(response.headers["x-content-type-options"]).toBe("nosniff");
      expect(response.headers["strict-transport-security"]).toMatch(
        /max-age=\d+/,
      );
      expect(response.headers["referrer-policy"]).toBe("no-referrer");
      expect(response.headers["cross-origin-resource-policy"]).toBe(
        "same-origin",
      );
      expect(response.headers["x-frame-options"]).toBe("SAMEORIGIN");
      expect(response.headers["access-control-allow-origin"]).toBeUndefined();
    });

    it("marks per-user reservation responses as not cacheable", async (): Promise<void> => {
      const app = createFunctionalTestApp();
      const auth = await bearerFor("student-001");

      const mine = await request(app)
        .get(`${RESERVATIONS_PATH}/user/student-001`)
        .set("Authorization", auth);
      const denied = await request(app).get(
        `${RESERVATIONS_PATH}/user/student-001`,
      );

      expect(mine.headers["cache-control"]).toBe("no-store");
      expect(denied.headers["cache-control"]).toBe("no-store");
    });

    it("answers a cross-origin preflight without any CORS grant", async (): Promise<void> => {
      const response = await request(createFunctionalTestApp())
        .options(RESERVATIONS_PATH)
        .set("Origin", "https://evil.example")
        .set("Access-Control-Request-Method", "POST");

      expect(response.headers["access-control-allow-origin"]).toBeUndefined();
      expect(response.headers["access-control-allow-methods"]).toBeUndefined();
    });
  });

  describe("request body parsing", (): void => {
    const body = JSON.stringify({ resourceId: "x" });

    it.each([
      ["gzip", gzipSync(body)],
      ["deflate", deflateSync(body)],
      [
        "gzip with trailing bytes (CH-13)",
        Buffer.concat([gzipSync(body), Buffer.from("TRAILING")]),
      ],
    ])(
      "rejects a %s-compressed body with 415 before decompressing it",
      async (_label: string, payload: Buffer): Promise<void> => {
        const app = createFunctionalTestApp();
        const encoding = _label.startsWith("deflate") ? "deflate" : "gzip";

        const response = await request(app)
          .post(RESERVATIONS_PATH)
          .set("Content-Type", "application/json")
          .set("Content-Encoding", encoding)
          .send(payload);

        expect(response.status).toBe(415);
        expect(response.body).toEqual({
          code: "UNSUPPORTED_ENCODING",
          message: "Compressed request bodies are not supported",
        });
        expect((await request(app).get(HEALTH_PATH)).status).toBe(200);
      },
    );

    it("rejects a body over 100 kB with 413", async (): Promise<void> => {
      const response = await request(createFunctionalTestApp())
        .post(RESERVATIONS_PATH)
        .set("Content-Type", "application/json")
        .send(JSON.stringify({ padding: "x".repeat(110 * 1024) }));

      expect(response.status).toBe(413);
      expect(response.body).toEqual({
        code: "PAYLOAD_TOO_LARGE",
        message: "Request body must be at most 100 kB",
      });
    });

    it("rejects a non-UTF-8 charset with 415", async (): Promise<void> => {
      const response = await request(createFunctionalTestApp())
        .post(RESERVATIONS_PATH)
        .set("Content-Type", "application/json; charset=latin1")
        .send(body);

      expect(response.status).toBe(415);
      expect(response.body).toEqual({
        code: "UNSUPPORTED_ENCODING",
        message: "Request body must be UTF-8 encoded JSON",
      });
    });

    it("still rejects malformed JSON with 400 INVALID_BODY", async (): Promise<void> => {
      const response = await request(createFunctionalTestApp())
        .post(RESERVATIONS_PATH)
        .set("Content-Type", "application/json")
        .send("{not json");

      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        code: "INVALID_BODY",
        message: "Request body must be valid JSON",
      });
    });

    it("accepts an uncompressed body with Content-Encoding: identity", async (): Promise<void> => {
      const app = createFunctionalTestApp();
      const resourceId = await seedResource();

      const response = await request(app)
        .post(RESERVATIONS_PATH)
        .set("Authorization", await bearerFor("student-001"))
        .set("Content-Type", "application/json")
        .set("Content-Encoding", "identity")
        .send(JSON.stringify({ resourceId, ...futureSlot(2, 10) }));

      expect(response.status).toBe(201);
    });
  });
});
