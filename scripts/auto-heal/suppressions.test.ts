/**
 * Every ESLint suppression in the repository must be a next-line
 * suppression that names the exact rules it disables and gives a written
 * reason after " -- " (Lab 10, Step 4). Blanket suppressions (no rule, a
 * whole-file `eslint-disable`, or `eslint-disable-line`) are not allowed.
 * Run: npm run test:scripts.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

import { git, splitNul } from "./git.ts";

const SOURCE_PATTERN = /\.(ts|tsx|js|cjs|mjs)$/;
const NEXT_LINE = "eslint-disable-next-line ";
const RULE_NAME = /^[@\w/-]+$/;
const MIN_REASON_LENGTH = 10;

async function repositorySourceFiles(): Promise<string[]> {
  const files = splitNul(
    await git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"]),
  );
  return files.filter(
    (file: string): boolean =>
      SOURCE_PATTERN.test(file) && !file.includes("node_modules/"),
  );
}

/** True when `index` falls inside a string literal opened earlier on the line. */
function insideString(line: string, index: number): boolean {
  const before = line.slice(0, index);
  return ['"', "'", "`"].some(
    (quote: string): boolean => (before.split(quote).length - 1) % 2 === 1,
  );
}

/** Index of an ESLint directive comment on the line, or -1. */
function directiveIndex(line: string): number {
  const match = /(\/\/|\/\*)\s*eslint-(disable|enable)/.exec(line);
  if (match === null || insideString(line, match.index)) {
    return -1;
  }
  return match.index;
}

/** True for `// eslint-disable-next-line rule[, rule] -- reason`. */
function isJustified(line: string, index: number): boolean {
  const text = line.slice(index).replace(/^\/\/\s*/, "");
  if (!text.startsWith(NEXT_LINE)) {
    return false;
  }
  const separator = text.indexOf(" -- ");
  if (separator < 0) {
    return false;
  }
  const rules = text.slice(NEXT_LINE.length, separator).split(",");
  const reason = text.slice(separator + 4).trim();
  return (
    rules.every((rule: string): boolean => RULE_NAME.test(rule.trim())) &&
    reason.length >= MIN_REASON_LENGTH
  );
}

describe("ESLint suppressions", (): void => {
  it("are next-line only, name their rules, and explain why", async (): Promise<void> => {
    const problems: string[] = [];
    let count = 0;
    for (const file of await repositorySourceFiles()) {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- paths come from git ls-files: files in this repository only
      const text = await readFile(file, "utf8").catch((): string => "");
      text.split(/\r?\n/).forEach((line: string, lineIndex: number): void => {
        const index = directiveIndex(line);
        if (index < 0) {
          return;
        }
        count += 1;
        if (!isJustified(line, index)) {
          problems.push(`${file}:${lineIndex + 1}: ${line.trim()}`);
        }
      });
    }
    assert.deepEqual(problems, []);
    assert.ok(count > 0, "the scan found the repository's suppressions");
  });

  it("recognizes justified and unjustified directives", (): void => {
    const check = (line: string): boolean =>
      isJustified(line, directiveIndex(line));
    assert.equal(
      check(
        "  // eslint-disable-next-line security/detect-object-injection -- fixed keys only",
      ),
      true,
    );
    assert.equal(check("// eslint-disable-next-line"), false);
    assert.equal(check("// eslint-disable-next-line no-console"), false);
    assert.equal(check("// eslint-disable-next-line no-console -- ok"), false);
    assert.equal(check("/* eslint-disable */"), false);
    assert.equal(
      check("foo(); // eslint-disable-line no-console -- whatever reason"),
      false,
    );
    assert.equal(
      directiveIndex('const s = "// eslint-disable-next-line";'),
      -1,
    );
  });
});
