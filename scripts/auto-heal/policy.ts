/**
 * Edit policy for the auto-heal repair (Lab 8, tightened in Lab 10).
 *
 * The repair may change only existing application source under src/:
 * controllers, services, and models. Off limits:
 *   - tests, test setup, and type declarations;
 *   - security controls (CH-16): src/middleware/ (authentication,
 *     authorization, sanitization, rate limiting, headers, body parsing,
 *     error handling), src/routes/ (which middleware guards which route),
 *     src/app.ts (middleware order), src/server.ts (startup config checks),
 *     src/seed.ts (writes to a real database from the command line),
 *     src/config/ (JWT and policy settings), and src/services/resourceLock.ts
 *     (the booking mutex);
 *   - every file outside src/ (configuration, dependencies, workflows, docs,
 *     scripts).
 * Protected names are compared case-insensitively.
 *
 * Content (CH-14): a repair may not add, change, or duplicate any lint or
 * type-check suppression, including inline ESLint configuration comments
 * such as `/* eslint some-rule: "off" *\/`. Directive lines that already
 * exist (developer-approved, justified suppressions) may be kept.
 */
import path from "node:path";

export type PolicyResult = { ok: true } | { ok: false; reason: string };

const OK: PolicyResult = { ok: true };
const MAX_PATH_LENGTH = 200;
/** Larger than any current source file; blocks runaway output. */
export const MAX_FILE_BYTES = 100_000;

/** Second-level directories under src/ that a repair may never touch. */
const PROTECTED_DIRECTORIES: ReadonlySet<string> = new Set([
  "test",
  "config",
  "middleware",
  "routes",
  "types",
]);

/** Individual security-critical files (lower case). */
const PROTECTED_FILES: ReadonlySet<string> = new Set([
  "src/app.ts",
  "src/server.ts",
  "src/seed.ts",
  "src/services/resourcelock.ts",
]);

/**
 * A line containing any of these is a suppression or inline-configuration
 * directive: ESLint `eslint-disable*`, `eslint-enable`, rule configuration
 * (`/* eslint rule: … *\/`), `eslint-env`, `global(s)`, `exported`, and the
 * TypeScript `@ts-ignore`, `@ts-nocheck`, and `@ts-expect-error` comments.
 * Matching is case-insensitive and deliberately broad.
 */
const DIRECTIVE_PATTERN =
  /eslint-disable|eslint-enable|eslint-env|\/\*\s*eslint\s|\/\*\s*globals?\s|\/\*\s*exported\s|@ts-ignore|@ts-nocheck|@ts-expect-error/i;

function reject(reason: string): PolicyResult {
  return { ok: false, reason };
}

/** Decides whether a repository-relative path may be edited by the repair. */
export function checkRepairPath(filePath: string): PolicyResult {
  if (filePath.length === 0 || filePath.length > MAX_PATH_LENGTH) {
    return reject("path is empty or too long");
  }
  if (filePath.includes("\\") || filePath.includes("\0")) {
    return reject("path must use forward slashes only");
  }
  if (path.posix.isAbsolute(filePath)) {
    return reject("path must be relative to the repository root");
  }
  const segments = filePath.split("/");
  if (
    path.posix.normalize(filePath) !== filePath ||
    segments.some((s) => s === "" || s === "." || s === "..")
  ) {
    return reject("path must be normalized (no '.', '..', or empty segments)");
  }
  if (segments[0] !== "src" || segments.length < 2) {
    return reject("only application source under src/ may change");
  }
  if (!filePath.endsWith(".ts") || filePath.toLowerCase().endsWith(".d.ts")) {
    return reject("only .ts application source files may change");
  }
  const lower = filePath.toLowerCase();
  const lowerSegments = lower.split("/");
  if (
    lowerSegments[1] === "test" ||
    lowerSegments.includes("__tests__") ||
    /\.(test|spec)\.ts$/.test(lower)
  ) {
    return reject("tests and test setup may not change");
  }
  const area = lowerSegments[1];
  if (
    (area !== undefined &&
      lowerSegments.length > 2 &&
      PROTECTED_DIRECTORIES.has(area)) ||
    PROTECTED_FILES.has(lower)
  ) {
    return reject(
      "security controls and runtime configuration (src/middleware/, src/routes/, src/config/, src/app.ts, src/server.ts, src/seed.ts, src/services/resourceLock.ts) may not change",
    );
  }
  return OK;
}

/** Trimmed lines that contain a suppression or inline-config directive. */
export function directiveLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .filter((line: string): boolean => DIRECTIVE_PATTERN.test(line))
    .map((line: string): string => line.trim());
}

/** True when every line in `updated` also occurs in `original`, as often. */
function isSubMultiset(
  updated: readonly string[],
  original: readonly string[],
): boolean {
  const remaining = new Map<string, number>();
  for (const line of original) {
    remaining.set(line, (remaining.get(line) ?? 0) + 1);
  }
  for (const line of updated) {
    const count = remaining.get(line) ?? 0;
    if (count === 0) {
      return false;
    }
    remaining.set(line, count - 1);
  }
  return true;
}

/** Decides whether replacing `original` with `updated` is an acceptable edit. */
export function checkRepairContent(
  original: string,
  updated: string,
): PolicyResult {
  if (updated.trim().length === 0) {
    return reject("new content is empty");
  }
  if (Buffer.byteLength(updated, "utf8") > MAX_FILE_BYTES) {
    return reject(`new content exceeds ${MAX_FILE_BYTES} bytes`);
  }
  if (updated.includes("\0")) {
    return reject("new content contains a NUL byte");
  }
  if (!isSubMultiset(directiveLines(updated), directiveLines(original))) {
    return reject(
      "new content adds or changes a lint or type-check suppression directive",
    );
  }
  return OK;
}
