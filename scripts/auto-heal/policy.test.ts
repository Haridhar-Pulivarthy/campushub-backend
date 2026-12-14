/** Unit tests for the auto-heal edit policy (run: npm run test:scripts). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  checkRepairContent,
  checkRepairPath,
  directiveLines,
} from "./policy.ts";

describe("checkRepairPath", (): void => {
  it("accepts application source: controllers, services, and models", (): void => {
    for (const p of [
      "src/services/reservation.service.ts",
      "src/services/resource.service.ts",
      "src/controllers/reservation.controller.ts",
      "src/models/Reservation.model.ts",
    ]) {
      assert.deepEqual(checkRepairPath(p), { ok: true }, p);
    }
  });

  it("rejects tests, test setup, and runtime config", (): void => {
    for (const p of [
      "src/services/__tests__/reservation.service.test.ts",
      "src/routes/__tests__/health.routes.test.ts",
      "src/test/setup.ts",
      "src/foo.spec.ts",
      "src/foo.test.ts",
      "src/config/env.ts",
      "src/config/auth.ts",
    ]) {
      assert.equal(checkRepairPath(p).ok, false, p);
    }
  });

  // Lab 10 (CH-16): these were editable in Lab 8. Middleware, route wiring,
  // app wiring, startup checks, and the booking mutex are security controls.
  it("rejects security controls and their wiring", (): void => {
    for (const p of [
      "src/middleware/auth.ts",
      "src/middleware/sanitize.ts",
      "src/middleware/rateLimit.ts",
      "src/middleware/securityHeaders.ts",
      "src/middleware/bodyParsing.ts",
      "src/middleware/errorHandler.ts",
      "src/middleware/new-file.ts",
      "src/routes/reservation.routes.ts",
      "src/routes/index.ts",
      "src/app.ts",
      "src/server.ts",
      "src/seed.ts",
      "src/services/resourceLock.ts",
    ]) {
      const result = checkRepairPath(p);
      assert.equal(result.ok, false, p);
    }
  });

  it("compares protected names case-insensitively", (): void => {
    for (const p of [
      "src/Middleware/auth.ts",
      "src/ROUTES/index.ts",
      "src/Config/env.ts",
      "src/Test/setup.ts",
      "src/App.ts",
      "src/services/ResourceLock.ts",
      "src/services/__TESTS__/x.ts",
      "src/services/x.Test.ts",
      "src/types.D.TS",
    ]) {
      assert.equal(checkRepairPath(p).ok, false, p);
    }
  });

  it("rejects files outside src/ and non-source files", (): void => {
    for (const p of [
      "package.json",
      "package-lock.json",
      "jest.config.ts",
      "eslint.config.js",
      ".github/workflows/ci.yml",
      "scripts/auto-heal/policy.ts",
      "shared/api.d.ts",
      "client/src/App.tsx",
      "src/types.d.ts",
      "src/types/express.d.ts",
      "src/data.json",
      "src",
    ]) {
      assert.equal(checkRepairPath(p).ok, false, p);
    }
  });

  it("rejects traversal, absolute, and non-normalized paths", (): void => {
    for (const p of [
      "",
      "src/../package.json",
      "./src/app.ts",
      "src//app.ts",
      "/src/app.ts",
      "src\\app.ts",
      "C:/repo/src/app.ts",
      "src/./app.ts",
      "src/services/../middleware/auth.ts",
      `src/${"a".repeat(300)}.ts`,
    ]) {
      assert.equal(checkRepairPath(p).ok, false, JSON.stringify(p));
    }
  });
});

describe("checkRepairContent", (): void => {
  const original = "export const x = 1;\n";

  it("accepts an ordinary edit", (): void => {
    assert.deepEqual(checkRepairContent(original, "export const x = 2;\n"), {
      ok: true,
    });
  });

  it("rejects empty content and NUL bytes", (): void => {
    assert.equal(checkRepairContent(original, "  \n").ok, false);
    assert.equal(checkRepairContent(original, "a\0b").ok, false);
  });

  it("rejects newly added suppression directives", (): void => {
    for (const directive of [
      "// eslint-disable-next-line",
      "// eslint-disable-next-line security/detect-object-injection -- looks justified",
      "/* eslint-disable */",
      "// @ts-ignore",
      "// @ts-nocheck",
      "// @ts-expect-error",
      "export const y = 1; // eslint-disable-line",
    ]) {
      const updated = `${directive}\nexport const x = 2;\n`;
      assert.equal(checkRepairContent(original, updated).ok, false, directive);
    }
  });

  // CH-14: these change or switch off rules without the word "disable".
  it("rejects inline ESLint configuration comments", (): void => {
    for (const directive of [
      '/* eslint @typescript-eslint/no-explicit-any: "off" */',
      "/* eslint security/detect-object-injection: 0 */",
      "/*eslint no-undef: off*/",
      "/* eslint-env node */",
      "/* global someGlobal */",
      "/* globals a, b */",
      "/* exported helper */",
      "/* eslint-enable */",
      "/* ESLINT-DISABLE */",
    ]) {
      const updated = `${directive}\nexport const x = 2;\n`;
      assert.equal(checkRepairContent(original, updated).ok, false, directive);
    }
  });

  it("allows suppressions that were already present", (): void => {
    const withDirective =
      "// eslint-disable-next-line security/detect-object-injection -- fixed keys\nexport const x = 1;\n";
    assert.deepEqual(
      checkRepairContent(withDirective, withDirective.replace("1", "2")),
      { ok: true },
    );
    assert.deepEqual(
      checkRepairContent(withDirective, "export const x = 2;\n"),
      { ok: true },
      "removing a suppression is allowed",
    );
  });

  it("rejects changing, duplicating, or swapping an existing suppression", (): void => {
    const withDirective =
      "// eslint-disable-next-line security/detect-object-injection -- fixed keys\nexport const x = 1;\n";
    for (const updated of [
      // Same count, different rule.
      "// eslint-disable-next-line @typescript-eslint/no-explicit-any -- fixed keys\nexport const x: any = 1;\n",
      // Widened to every rule.
      "// eslint-disable-next-line\nexport const x = 1;\n",
      // Duplicated.
      `${withDirective}${withDirective}`,
    ]) {
      assert.equal(
        checkRepairContent(withDirective, updated).ok,
        false,
        JSON.stringify(updated),
      );
    }
  });

  it("rejects oversized content", (): void => {
    assert.equal(checkRepairContent(original, "x".repeat(100_001)).ok, false);
  });
});

describe("directiveLines", (): void => {
  it("finds directives anywhere on a line and ignores ordinary code", (): void => {
    assert.deepEqual(
      directiveLines(
        "const a = 1;\n  foo(); // eslint-disable-line no-console\nconst eslint = 2;\n",
      ),
      ["foo(); // eslint-disable-line no-console"],
    );
  });
});
