import { randomBytes } from "node:crypto";
import path from "node:path";

import { InvalidJwtSecretError } from "../auth.js";
import {
  DEFAULT_RATE_LIMITS,
  DEFAULT_RESERVATION_POLICY,
  InvalidEnvError,
  MissingEnvError,
  getFrontendDirectory,
  getJwtSecret,
  getRateLimitConfig,
  getReservationPolicy,
  getTrustedProxyHops,
} from "../env.js";

describe("environment configuration", (): void => {
  // Each test works on a copy of the environment, restored afterwards.
  let savedEnv: NodeJS.ProcessEnv = process.env;

  beforeEach((): void => {
    savedEnv = process.env;
    process.env = { ...savedEnv };
  });

  afterEach((): void => {
    process.env = savedEnv;
  });

  describe("JWT_SECRET", (): void => {
    it.each([
      ["missing", undefined],
      ["blank", "   "],
    ])(
      "fails clearly when %s",
      (_label: string, value: string | undefined): void => {
        if (value === undefined) {
          delete process.env["JWT_SECRET"];
        } else {
          process.env["JWT_SECRET"] = value;
        }

        expect(() => getJwtSecret()).toThrow(MissingEnvError);
        expect(() => getJwtSecret()).toThrow(/JWT_SECRET/);
      },
    );

    it.each([
      ["shorter than 32 bytes", "Ab1!".repeat(7)],
      ["32 bytes of one repeated character", "a".repeat(32)],
    ])(
      "rejects a secret %s without echoing it",
      (_label: string, secret: string): void => {
        process.env["JWT_SECRET"] = secret;

        expect(() => getJwtSecret()).toThrow(InvalidJwtSecretError);
        let message = "";
        try {
          getJwtSecret();
        } catch (err: unknown) {
          message = err instanceof Error ? err.message : "";
        }
        expect(message).not.toContain(secret);
      },
    );

    it("returns the key bytes of a strong secret", (): void => {
      const secret = randomBytes(48).toString("base64url");
      process.env["JWT_SECRET"] = secret;

      expect(Buffer.from(getJwtSecret()).toString()).toBe(secret);
    });
  });

  describe("reservation policy", (): void => {
    it("uses the documented defaults when unset", (): void => {
      delete process.env["RESERVATION_MAX_DURATION_MINUTES"];
      delete process.env["RESERVATION_MAX_ADVANCE_DAYS"];

      expect(getReservationPolicy()).toEqual({
        maxDurationMinutes: 480,
        maxAdvanceDays: 90,
      });
      expect(getReservationPolicy()).toEqual(DEFAULT_RESERVATION_POLICY);
    });

    it("accepts valid overrides", (): void => {
      process.env["RESERVATION_MAX_DURATION_MINUTES"] = "120";
      process.env["RESERVATION_MAX_ADVANCE_DAYS"] = "30";

      expect(getReservationPolicy()).toEqual({
        maxDurationMinutes: 120,
        maxAdvanceDays: 30,
      });
    });

    it.each(["0", "-5", "1.5", "abc", "100000"])(
      "rejects an invalid duration override %p",
      (value: string): void => {
        process.env["RESERVATION_MAX_DURATION_MINUTES"] = value;

        expect(() => getReservationPolicy()).toThrow(InvalidEnvError);
      },
    );
  });

  describe("rate limits", (): void => {
    it("uses the documented defaults when unset", (): void => {
      delete process.env["RATE_LIMIT_API_PER_MINUTE"];
      delete process.env["RATE_LIMIT_RESERVATION_WRITES_PER_MINUTE"];

      expect(getRateLimitConfig()).toEqual({
        windowMs: 60_000,
        apiRequestsPerWindow: 300,
        reservationWritesPerWindow: 30,
      });
      expect(getRateLimitConfig()).toEqual(DEFAULT_RATE_LIMITS);
    });

    it("accepts overrides and rejects invalid values", (): void => {
      process.env["RATE_LIMIT_API_PER_MINUTE"] = "600";
      process.env["RATE_LIMIT_RESERVATION_WRITES_PER_MINUTE"] = "10";
      expect(getRateLimitConfig()).toMatchObject({
        apiRequestsPerWindow: 600,
        reservationWritesPerWindow: 10,
      });

      process.env["RATE_LIMIT_API_PER_MINUTE"] = "0";
      expect(() => getRateLimitConfig()).toThrow(InvalidEnvError);
    });
  });

  describe("production hosting", (): void => {
    it("trusts no proxy and serves no frontend by default", (): void => {
      delete process.env["TRUST_PROXY_HOPS"];
      delete process.env["FRONTEND_DIR"];

      expect(getTrustedProxyHops()).toBe(0);
      expect(getFrontendDirectory()).toBeUndefined();
    });

    it("accepts an exact hop count and resolves the frontend directory", (): void => {
      process.env["TRUST_PROXY_HOPS"] = "2";
      process.env["FRONTEND_DIR"] = "client/dist";

      expect(getTrustedProxyHops()).toBe(2);
      expect(getFrontendDirectory()).toBe(path.resolve("client/dist"));
    });

    it.each(["true", "-1", "1.5", "99"])(
      "rejects TRUST_PROXY_HOPS=%s",
      (value: string): void => {
        process.env["TRUST_PROXY_HOPS"] = value;

        expect(() => getTrustedProxyHops()).toThrow(InvalidEnvError);
      },
    );
  });
});
