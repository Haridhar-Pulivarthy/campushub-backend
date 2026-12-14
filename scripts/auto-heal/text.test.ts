/** Unit tests for the auto-heal text helpers (run: npm run test:scripts). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { escapeCommandData, logUntrusted, stripAnsi } from "./text.ts";

describe("logUntrusted (CH-17)", (): void => {
  const hostile =
    "Fixed it.\n::error title=Fake::injected\n::add-mask::hide-this\n::set-output name=applied::true";

  it("wraps untrusted text in a stop-commands block with a random token", (): void => {
    const lines: string[] = [];
    logUntrusted("Diagnosis", hostile, (line: string): void => {
      lines.push(line);
    });

    assert.equal(lines.length, 3);
    const match = /^::stop-commands::([0-9a-f]{32})$/.exec(lines[0] ?? "");
    assert.ok(match, "first line pauses workflow commands");
    const token = match[1] ?? "";
    assert.equal(lines[1], `Diagnosis: ${hostile}`);
    assert.equal(
      lines[2],
      `::${token}::`,
      "last line resumes with the same token",
    );
    assert.ok(!hostile.includes(token));
  });

  it("uses a different token every call", (): void => {
    const tokens = new Set<string>();
    for (let i = 0; i < 20; i += 1) {
      logUntrusted("x", "y", (line: string): void => {
        if (line.startsWith("::stop-commands::")) {
          tokens.add(line);
        }
      });
    }
    assert.equal(tokens.size, 20);
  });
});

describe("escapeCommandData", (): void => {
  it("escapes %, CR, and LF so a value stays on one command line", (): void => {
    assert.equal(
      escapeCommandData('"src/a\n::error::x"%0A\r'),
      '"src/a%0A::error::x"%250A%0D',
    );
  });
});

describe("stripAnsi", (): void => {
  it("removes color codes", (): void => {
    assert.equal(
      stripAnsi(
        `${String.fromCharCode(27)}[31mred${String.fromCharCode(27)}[39m`,
      ),
      "red",
    );
  });
});
