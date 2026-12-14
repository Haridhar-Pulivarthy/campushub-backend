/**
 * Single-origin production serving: the compiled client at `/`, the API under
 * /api, and the exact-hop reverse proxy trust used behind a hosting platform.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { Express } from "express";
import request from "supertest";

import { createApp } from "../../app.js";
import { FUNCTIONAL_TEST_RATE_LIMITS } from "../../test/app.js";

const PAGE = "<!doctype html><title>CampusHub</title>";
/** The compiled client's layout: page, public file, and hashed asset. */
const FILES: Readonly<Record<string, string>> = {
  "index.html": PAGE,
  "favicon.svg": "<svg/>",
  "assets/index-abc123.js": "1;",
};
const API_CSP =
  "default-src 'none';base-uri 'none';form-action 'none';frame-ancestors 'none'";
const FRONTEND_CSP =
  "default-src 'none';script-src 'self';style-src 'self';img-src 'self';connect-src 'self';base-uri 'none';form-action 'none';frame-ancestors 'none'";

describe("production frontend", (): void => {
  let directory = "";
  let app: Express;

  beforeAll(async (): Promise<void> => {
    directory = await mkdtemp(path.join(os.tmpdir(), "campushub-client-"));
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- test-only; a fixed name inside the directory mkdtemp just created
    await mkdir(path.join(directory, "assets"));
    for (const [file, content] of Object.entries(FILES)) {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- test-only; names are the FILES constants inside the mkdtemp directory
      await writeFile(path.join(directory, file), content);
    }
    app = createApp({
      rateLimits: { ...FUNCTIONAL_TEST_RATE_LIMITS },
      frontendDirectory: directory,
    });
  });

  afterAll(async (): Promise<void> => {
    await rm(directory, { recursive: true, force: true });
  });

  it.each(["/", "/bookings", "/some/nested/page?x=1"])(
    "serves the page at %s with a same-origin-only CSP, revalidated",
    async (url: string): Promise<void> => {
      const response = await request(app).get(url);

      expect(response.status).toBe(200);
      expect(response.headers["content-type"]).toMatch(/^text\/html/);
      expect(response.text).toBe(PAGE);
      expect(response.headers["content-security-policy"]).toBe(FRONTEND_CSP);
      expect(response.headers["cache-control"]).toBe("public, max-age=0");
      expect(response.headers["x-content-type-options"]).toBe("nosniff");
      expect(response.headers["x-powered-by"]).toBeUndefined();
    },
  );

  it("serves hashed assets as immutable and other files revalidated", async (): Promise<void> => {
    const asset = await request(app).get("/assets/index-abc123.js");
    const icon = await request(app).get("/favicon.svg");

    expect(asset.status).toBe(200);
    expect(asset.headers["content-type"]).toMatch(/javascript/);
    expect(asset.headers["cache-control"]).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(icon.status).toBe(200);
    expect(icon.headers["cache-control"]).toBe("public, max-age=0");
  });

  it.each([
    ["GET", "/assets/missing.js"],
    ["GET", "/.env"],
    ["GET", "/..%2f..%2fpackage.json"],
    ["POST", "/"],
    ["GET", "/api"],
    ["GET", "/api/v1/unknown"],
    ["GET", "/API/v2/anything"],
  ])(
    "answers %s %s with the JSON 404, never the page",
    async (method: string, url: string): Promise<void> => {
      const response =
        method === "POST"
          ? await request(app).post(url)
          : await request(app).get(url);

      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: "Not Found" });
    },
  );

  it("leaves the API unchanged: same CSP, auth, and health", async (): Promise<void> => {
    const health = await request(app).get("/api/v1/health");
    const mine = await request(app).get(
      "/api/v1/reservations/user/student-001",
    );

    expect(health.status).toBe(200);
    expect(health.headers["content-security-policy"]).toBe(API_CSP);
    expect(mine.status).toBe(401);
    expect(mine.headers["cache-control"]).toBe("no-store");
  });

  it("serves no frontend unless a directory is configured", async (): Promise<void> => {
    const apiOnly = createApp({
      rateLimits: { ...FUNCTIONAL_TEST_RATE_LIMITS },
    });

    const response = await request(apiOnly).get("/");

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "Not Found" });
  });
});

describe("reverse proxy trust", (): void => {
  /** Statuses for one request per X-Forwarded-For value, with a limit of 2. */
  async function statusesFor(
    trustedProxyHops: number,
    forwardedFor: readonly string[],
  ): Promise<number[]> {
    const app = createApp({
      trustedProxyHops,
      rateLimits: {
        windowMs: 60_000,
        apiRequestsPerWindow: 2,
        reservationWritesPerWindow: 2,
      },
    });
    const statuses: number[] = [];
    for (const value of forwardedFor) {
      const response = await request(app)
        .get("/api/v1/health")
        .set("X-Forwarded-For", value);
      statuses.push(response.status);
    }
    return statuses;
  }

  it("limits by the address the trusted proxy appended, so spoofed entries do not help", async (): Promise<void> => {
    await expect(
      statusesFor(1, [
        "203.0.113.1, 198.51.100.7",
        "203.0.113.2, 198.51.100.7",
        "203.0.113.3, 198.51.100.7",
      ]),
    ).resolves.toEqual([200, 200, 429]);
  });

  it("gives clients behind the trusted proxy separate budgets", async (): Promise<void> => {
    await expect(
      statusesFor(1, ["198.51.100.1", "198.51.100.2", "198.51.100.3"]),
    ).resolves.toEqual([200, 200, 200]);
  });
});
