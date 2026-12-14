import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import security from "eslint-plugin-security";
import tseslint from "typescript-eslint";

// Backend only: client/ has its own eslint.config.js and is linted from there.
export default defineConfig([
  globalIgnores([
    "dist",
    "coverage",
    "client",
    ".heal-tools",
    // Playwright output
    "test-results",
    "playwright-report",
    "blob-report",
    "playwright/.cache",
  ]),
  {
    // A suppression that no longer suppresses anything is an error, so
    // stale eslint-disable comments cannot accumulate (Lab 10).
    linterOptions: { reportUnusedDisableDirectives: "error" },
  },
  {
    files: ["**/*.ts"],
    // Lab 10: eslint-plugin-security's recommended rules (all "warn") run on
    // every backend .ts file. `npm run lint:security` fails on any warning.
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      security.configs.recommended,
    ],
    languageOptions: {
      ecmaVersion: 2023,
    },
    rules: {
      // CLAUDE.md §3: `any` and @ts-ignore are disallowed.
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/ban-ts-comment": "error",
    },
  },
]);
