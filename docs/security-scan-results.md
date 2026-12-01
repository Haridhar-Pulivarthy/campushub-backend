# Security Scan Results (Lab 10)

Automated vulnerability scanning for CampusHub. Part 1 records the **baseline**
(before any remediation). Part 3 appends post-remediation results in the
placeholder sections at the end, using the same commands.

Conventions used below:

- **Tool severity** is exactly what the tool reported. `npm audit` reports a
  severity (and sometimes a CVSS score) per advisory. `eslint-plugin-security`
  reports **no severity**; every rule in its recommended config is ESLint level
  `warn`, which is not a risk rating.
- **Assessment** is our own triage, not tool output:
  - _Confirmed_: the vulnerable code or version is present and reachable.
  - _Potential_: a risky pattern on a real data flow, but mitigated or not
    proven exploitable.
  - _Likely false positive_: the flagged value is not attacker-controlled.

## Part 1: Baseline (2026-11-30)

### Environment

| Item                       | Value                                                                           |
| -------------------------- | ------------------------------------------------------------------------------- |
| Branch / commit            | `lab9-playwright-e2e` at `84c0cb1` (clean working tree before Lab 10 changes)   |
| Node / npm                 | v24.19.0 / 12.0.2                                                               |
| Scanner                    | `eslint-plugin-security` 4.2.1 (`security.configs.recommended`), ESLint 10.11.0 |
| Installed packages audited | Backend: 560 (87 prod, 474 dev). Client: 185 (4 prod, 182 dev).                 |

### Commands

```sh
# Dependency audit, backend (repo root)
npm audit
npm audit --omit=dev          # production dependencies only
npm audit --json              # source for the direct/transitive and CVSS columns

# Dependency audit, client (separate package.json + package-lock.json)
cd client
npm audit
npm audit --omit=dev

# Static analysis, backend TypeScript (repo root)
npm run lint:security         # eslint . --max-warnings 0
```

### 1. Dependency audit: backend (root)

**Summary:** 23 vulnerabilities: **1 critical, 2 high, 20 moderate**, 0 low.
Production only (`--omit=dev`): **2 high** (body-parser, mongoose).

Advisories (one row per vulnerable package that carries an advisory directly):

| Package (installed)       | Prod / dev | Direct?                                                                  | Advisory                                                                                                                                                                 | Tool severity (CVSS)  | Fix reported by npm                                                                          |
| ------------------------- | ---------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------- | -------------------------------------------------------------------------------------------- |
| `body-parser` 2.3.0       | **prod**   | No (via `express` 5.2.1)                                                 | [GHSA-27r3-jxmh-p828](https://github.com/advisories/GHSA-27r3-jxmh-p828): DoS via trailing bytes after a compressed request body (CWE-248)                               | high (7.5)            | `npm audit fix` (≥ 2.4.0, non-breaking)                                                      |
| `mongoose` 9.10.1         | **prod**   | **Yes**                                                                  | [GHSA-gg4r-jv3p-qx3c](https://github.com/advisories/GHSA-gg4r-jv3p-qx3c): connection-level `sanitizeFilter` not applied (CWE-943)                                        | high (7.5)            | `npm audit fix` (≥ 9.11.4, non-breaking)                                                     |
|                           |            |                                                                          | [GHSA-8332-j7wj-wjw4](https://github.com/advisories/GHSA-8332-j7wj-wjw4): walks inherited properties when hydrating/setting/merging (DoS, shared schema state; CWE-1321) | high (8.2)            | same                                                                                         |
|                           |            |                                                                          | [GHSA-wr5m-5jph-8m96](https://github.com/advisories/GHSA-wr5m-5jph-8m96): discriminator key values like `__t: 'constructor'` bypass casting (CWE-843)                    | moderate (4.8)        | same                                                                                         |
|                           |            |                                                                          | [GHSA-6972-9mcm-vhwj](https://github.com/advisories/GHSA-6972-9mcm-vhwj): prototype pollution via `Schema.prototype.virtual()` (CWE-1321)                                | moderate (6.5)        | same                                                                                         |
| `cross-spawn` 7.0.6       | dev        | No (via `eslint`, `jest` → `execa`, `test-exclude` → `foreground-child`) | [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m): command injection on Windows when spawning batch files (CWE-78)                                | critical (not scored) | `npm audit fix` (≥ 7.1.0)                                                                    |
| `glob` 13.0.7, 10.5.0     | dev        | No (via `jest`, `test-exclude`)                                          | [GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4): AbortSignal cancellation bypass (CWE-400)                                                      | moderate (not scored) | `npm audit fix --force` → installs `jest@30.4.2` (flagged breaking; a downgrade from 30.5.2) |
|                           |            |                                                                          | [GHSA-qxr8-q827-836c](https://github.com/advisories/GHSA-qxr8-q827-836c): `ignore` patterns lack the `braceExpandMax` limit (CWE-400/405/770)                            | moderate (not scored) | same                                                                                         |
| `minimatch` 10.2.6, 9.0.9 | dev        | No (via `eslint`, `glob`, `test-exclude`)                                | [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249): DoS via globparts amplification (CWE-405)                                                      | moderate (not scored) | `npm audit fix --force` → `jest@30.4.2` (breaking)                                           |

Packages flagged only because they depend on the above (all **dev**, all
moderate): `eslint` 10.11.0 (**direct**), `@eslint/config-array`, `jest`
30.5.2 (**direct**), `jest-cli`, `@jest/core`, `@jest/reporters`,
`@jest/transform`, `@jest/expect`, `@jest/globals`, `babel-jest`,
`babel-plugin-istanbul`, `test-exclude`, `jest-config`, `jest-runtime`,
`jest-circus`, `jest-runner`, `jest-snapshot`, `jest-resolve-dependencies`.

Assessment (ours):

| Package                                | Assessment                                                            | Reasoning                                                                                                                                                                                                                                         |
| -------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `body-parser`                          | **Confirmed** (vulnerable version in the request path)                | `src/app.ts:20` registers `express.json()` with default options, so every JSON endpoint (e.g. `POST /api/v1/reservations`) parses request bodies with the affected version; compressed bodies are inflated by default. Exploitability not tested. |
| `mongoose`                             | **Confirmed** vulnerable version; individual advisories **potential** | The production ODM is in the affected range. A code search found no use of `sanitizeFilter`, discriminators, or custom `virtual()` in `src/`, so reachability of each advisory needs review during threat modeling.                               |
| `cross-spawn`                          | Potential, dev-only                                                   | Critical in the tool, but used only by dev tooling (ESLint, Jest) on developer machines and CI, with no user input. The development environment is Windows, which is the platform the advisory targets.                                           |
| `glob`, `minimatch`, jest/eslint chain | Potential, dev-only                                                   | DoS on pathological glob patterns; patterns come from repository config, not users.                                                                                                                                                               |

### 2. Dependency audit: client (`client/`)

**Summary:** 10 vulnerabilities: **1 critical, 9 moderate**. Production only
(`--omit=dev`): **0 vulnerabilities** (`react`, `react-dom` are clean).

| Package (installed) | Prod / dev | Direct?                                | Advisory                        | Tool severity         | Fix reported by npm |
| ------------------- | ---------- | -------------------------------------- | ------------------------------- | --------------------- | ------------------- |
| `cross-spawn` 7.0.6 | dev        | No (via `eslint`)                      | GHSA-ghv9-86vm-4v8m (see above) | critical (not scored) | `npm audit fix`     |
| `minimatch` 10.2.6  | dev        | No (via `eslint`, `typescript-eslint`) | GHSA-g3hv-75wg-m249 (see above) | moderate (not scored) | `npm audit fix`     |

Flagged through dependency (dev, moderate): `eslint` 10.13.0 (**direct**),
`typescript-eslint` 8.72.1 (**direct**), `@eslint/config-array`,
`@typescript-eslint/{eslint-plugin,parser,type-utils,typescript-estree,utils}`.
All client fixes are non-breaking per npm. Assessment: potential, dev-only
(nothing ships in the Vite bundle).

### 3. Static analysis: `eslint-plugin-security`

**Configuration.** `security.configs.recommended` is added to the existing
backend block in `eslint.config.js` (`files: ["**/*.ts"]`), alongside
`js.configs.recommended` and `tseslint.configs.recommended`. It enables all 15
plugin rules at `warn`; none are disabled. The scan covers the 40 files the
backend lint covers: `src/` (app, config, controllers, middleware, models,
routes, services, tests), `scripts/auto-heal/`, `e2e/`, and root TS configs.
`client/` keeps its own config and is not scanned by this plugin.

Coverage was checked with a probe file linted as `src/controllers/__probe.ts`
via `--stdin` (not written to disk): it produced
`security/detect-object-injection` and `security/detect-non-literal-regexp`, so
the rules do run on the controller, route, service, and middleware layers.

**Summary:** 27 warnings, 0 errors (`npm run lint:security` exits 1 because of
`--max-warnings 0`).

| Area                                                                                       | Findings | Assessment                                            |
| ------------------------------------------------------------------------------------------ | -------- | ----------------------------------------------------- |
| `src/controllers`, `src/routes` (non-test), `src/services`, `src/middleware`, `src/models` | **0**    | n/a                                                   |
| `src/config`                                                                               | 1        | Likely false positive                                 |
| `src/routes/__tests__`                                                                     | 1        | Likely false positive                                 |
| `e2e/`                                                                                     | 6        | Likely false positive                                 |
| `scripts/auto-heal/`                                                                       | 19       | 3 potential (one data flow), 16 likely false positive |
| **Total**                                                                                  | **27**   | 0 confirmed, 3 potential, 24 likely false positive    |

Tool severity for every row: **none reported** (ESLint level `warn`).

| #   | File:line                                             | Rule                             | Risk the rule looks for                          | Assessment (ours)                                                                                                                                                                                                                                                                                                                                         |
| --- | ----------------------------------------------------- | -------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `src/config/env.ts:21`                                | `detect-object-injection`        | Bracket access with a variable key               | Likely FP: `process.env[name]`; `name` is an internal constant (`"MONGODB_URI"`).                                                                                                                                                                                                                                                                         |
| 2   | `src/routes/__tests__/reservation.routes.test.ts:131` | `detect-object-injection`        | Same                                             | Likely FP: test code; `field` comes from a fixed `it.each` list.                                                                                                                                                                                                                                                                                          |
| 3   | `e2e/reservation.spec.ts:136`                         | `detect-non-literal-regexp`      | Regex built from data (ReDoS or regex injection) | Likely FP: test code; built from constants and `flexibleSpaces()`, which escapes regex metacharacters.                                                                                                                                                                                                                                                    |
| 4   | `e2e/reservation.spec.ts:152`                         | `detect-non-literal-regexp`      | Same                                             | Likely FP (as #3).                                                                                                                                                                                                                                                                                                                                        |
| 5   | `e2e/reservation.spec.ts:155`                         | `detect-non-literal-regexp`      | Same                                             | Likely FP (as #3).                                                                                                                                                                                                                                                                                                                                        |
| 6   | `e2e/reservation.spec.ts:159`                         | `detect-non-literal-regexp`      | Same                                             | Likely FP (as #3).                                                                                                                                                                                                                                                                                                                                        |
| 7   | `e2e/support/fixtures.ts:81`                          | `detect-non-literal-fs-filename` | File path from data (path traversal)             | Likely FP: test infra, canonicalizes the mongod `dbPath` reported by the local E2E server.                                                                                                                                                                                                                                                                |
| 8   | `e2e/support/start-api.ts:102`                        | `detect-non-literal-fs-filename` | Same                                             | Likely FP: `E2E_DB_PATH` is a constant.                                                                                                                                                                                                                                                                                                                   |
| 9   | `scripts/auto-heal/check-changes.ts:22`               | `detect-object-injection`        | Variable key                                     | Likely FP: numeric array index in a `for` loop.                                                                                                                                                                                                                                                                                                           |
| 10  | `scripts/auto-heal/pr-body.ts:17`                     | `detect-object-injection`        | Variable key                                     | Likely FP: `process.env[name]` with internal names.                                                                                                                                                                                                                                                                                                       |
| 11  | `scripts/auto-heal/pr-body.ts:41`                     | `detect-non-literal-fs-filename` | Path from data                                   | Likely FP: `VERIFY_LOG` set by the CI workflow.                                                                                                                                                                                                                                                                                                           |
| 12  | `scripts/auto-heal/pr-body.ts:107`                    | `detect-non-literal-fs-filename` | Same                                             | Likely FP: `OUT_DIR` (workflow) + literal filename.                                                                                                                                                                                                                                                                                                       |
| 13  | `scripts/auto-heal/pr-body.ts:108`                    | `detect-non-literal-fs-filename` | Same                                             | Likely FP (as #12).                                                                                                                                                                                                                                                                                                                                       |
| 14  | `scripts/auto-heal/pr-body.ts:111`                    | `detect-non-literal-fs-filename` | Same                                             | Likely FP: `GITHUB_STEP_SUMMARY` provided by the Actions runner.                                                                                                                                                                                                                                                                                          |
| 15  | `scripts/auto-heal/record.ts:45`                      | `detect-non-literal-fs-filename` | Same                                             | Likely FP: caller passes a workflow-controlled path.                                                                                                                                                                                                                                                                                                      |
| 16  | `scripts/auto-heal/repair.ts:124`                     | `detect-object-injection`        | Variable key                                     | Likely FP: `process.env[name]` with internal names.                                                                                                                                                                                                                                                                                                       |
| 17  | `scripts/auto-heal/repair.ts:162`                     | `detect-non-literal-fs-filename` | Path from data                                   | Likely FP: `TEST_LOG` set by the workflow.                                                                                                                                                                                                                                                                                                                |
| 18  | `scripts/auto-heal/repair.ts:176`                     | `detect-non-literal-fs-filename` | Same                                             | Likely FP: paths come from `git ls-files` over fixed `CONTEXT_PATHS`.                                                                                                                                                                                                                                                                                     |
| 19  | `scripts/auto-heal/repair.ts:305`                     | `detect-non-literal-fs-filename` | Same                                             | **Potential (mitigated)**: `lstat(edit.path)`, where `edit.path` is **model-generated** (untrusted). It runs after `checkRepairPath` (`policy.ts` allowlist) and a tracked-file check.                                                                                                                                                                    |
| 20  | `scripts/auto-heal/repair.ts:310`                     | `detect-non-literal-fs-filename` | Same                                             | **Potential (mitigated)**: `readFile(edit.path)`, same flow as #19 (also rejects symlinks and non-files).                                                                                                                                                                                                                                                 |
| 21  | `scripts/auto-heal/repair.ts:327`                     | `detect-non-literal-fs-filename` | Same                                             | Likely FP: `GITHUB_OUTPUT` provided by the runner.                                                                                                                                                                                                                                                                                                        |
| 22  | `scripts/auto-heal/repair.ts:346`                     | `detect-non-literal-fs-filename` | Same                                             | Likely FP: `OUT_DIR` from the workflow.                                                                                                                                                                                                                                                                                                                   |
| 23  | `scripts/auto-heal/repair.ts:348`                     | `detect-non-literal-fs-filename` | Same                                             | Likely FP: `OUT_DIR` + literal filename.                                                                                                                                                                                                                                                                                                                  |
| 24  | `scripts/auto-heal/repair.ts:355`                     | `detect-non-literal-fs-filename` | Same                                             | Likely FP: `AUTO_HEAL_DRY_RUN_RESPONSE`, a local/test-only env var.                                                                                                                                                                                                                                                                                       |
| 25  | `scripts/auto-heal/repair.ts:383`                     | `detect-non-literal-fs-filename` | Same                                             | **Potential (mitigated)**: `writeFile(edit.path, edit.content)` writes model-generated content to a model-chosen path. Gated by `validateEdits` (path policy, tracked file, regular non-symlink file, `checkRepairContent`), so it is only as safe as `policy.ts`. This is the most security-relevant static finding and a candidate for threat modeling. |
| 26  | `scripts/auto-heal/repair.ts:390`                     | `detect-non-literal-fs-filename` | Same                                             | Likely FP: `OUT_DIR` + literal filename.                                                                                                                                                                                                                                                                                                                  |
| 27  | `scripts/auto-heal/text.ts:3`                         | `detect-non-literal-regexp`      | Regex from data                                  | Likely FP: built from a constant (`ESC` char); no input, no ReDoS shape.                                                                                                                                                                                                                                                                                  |

**Scanner limitations.** `eslint-plugin-security` matches syntax patterns
only. It does not trace data flow, so it reports many false positives. It also
cannot find NoSQL operator injection, missing authentication or authorization,
missing rate limiting, missing security headers, or verbose errors. **Zero
findings in the controller, service, route, and middleware layers does not mean
those layers are secure.** Those issues belong to threat modeling (Part 2).

### 4. Baseline verification

| Check                                | Result                                                                |
| ------------------------------------ | --------------------------------------------------------------------- |
| `npm run lint` (backend, used by CI) | Exit 0. The 27 security warnings are printed but do not fail the run. |
| `npm run lint:security`              | Exit 1 (27 warnings > max 0): baseline gate, expected.                |
| `npm run typecheck`                  | Exit 0                                                                |
| `npm run build`                      | Exit 0                                                                |
| `npx tsc -p tsconfig.test.json`      | Exit 0                                                                |
| `npm run test:scripts`               | 9/9 pass                                                              |
| `npm test -- --ci`                   | 4 suites, 43/43 pass                                                  |
| `cd client && npm run lint`          | Exit 0 (unchanged; client config not modified)                        |

## Part 3: Post-remediation results

Part 3 is split into two stages. **3A**: dependency
remediation, authentication, authorization, input sanitization, contract and
frontend changes. **3B**: the concurrent-booking fix, rate limiting, security
headers, request-parsing hardening, auto-heal policy and CI isolation, the
justified ESLint suppressions, and CI security scanning.

### Part 3A (2026-11-30)

#### Environment

| Item                | Value                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Branch / commit     | `lab9-playwright-e2e` at `84c0cb1` plus uncommitted Lab 10 changes                                                 |
| Node / npm          | v24.19.0 / 12.0.2                                                                                                  |
| Dependency commands | `npm audit fix` (no `--force`) at the root and in `client/`; then `npm install jose@^6.2.19` (approved dependency) |

#### Dependency changes

`npm audit fix` changed only the lockfiles; no `package.json` range changed.
Resolved versions (from `npm ls`; the lockfiles themselves were not opened, per
`.claude/settings.json`):

| Package                    | Before | After  | Advisories resolved                                      |
| -------------------------- | ------ | ------ | -------------------------------------------------------- |
| `body-parser` (prod)       | 2.3.0  | 2.4.0  | GHSA-27r3-jxmh-p828 (high)                               |
| `mongoose` (prod, direct)  | 9.10.1 | 9.13.1 | GHSA-gg4r, GHSA-8332 (high); GHSA-wr5m, GHSA-6972 (mod.) |
| `cross-spawn` (dev)        | 7.0.6  | 7.1.2  | GHSA-ghv9-86vm-4v8m (critical), root and client          |
| `eslint` (dev, direct)     | 10.11  | 10.16  | via `minimatch` GHSA-g3hv (root `eslint` path)           |
| client `eslint`            | 10.13  | 10.16  | via `minimatch`                                          |
| client `typescript-eslint` | 8.72.1 | 8.74.0 | via `minimatch`                                          |
| `jose` (prod, new)         | n/a    | 6.2.19 | n/a (approved for JWT; no advisories)                    |

#### Dependency audit: backend

| Severity                       | Baseline | After 3A |
| ------------------------------ | -------- | -------- |
| Critical                       | 1        | **0**    |
| High                           | 2        | **0**    |
| Moderate                       | 20       | 18       |
| Low                            | 0        | 0        |
| Production-only (`--omit=dev`) | 2 high   | **0**    |

Remaining (all **dev-only**, moderate, transitive through Jest 30.5.x):

| Package                                               | Advisory                                 | Why unresolved                                                                                                                     |
| ----------------------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `glob` 13.0.7 / 10.5.0                                | GHSA-3g3m-2fjr-6pw4, GHSA-qxr8-q827-836c | npm's only fix is `npm audit fix --force`, which installs `jest@30.4.2` (a downgrade npm flags as breaking). Deferred by decision. |
| `minimatch` (under `test-exclude`'s `glob`)           | GHSA-g3hv-75wg-m249                      | Same Jest chain and same forced fix.                                                                                               |
| 16 Jest packages (`jest`, `@jest/*`, `babel-jest`, …) | (depend on the above)                    | Same.                                                                                                                              |

Exposure is unchanged from Part 1 (CH-19): globs come from repository
configuration, not users.

#### Dependency audit: client

| Severity        | Baseline | After 3A |
| --------------- | -------- | -------- |
| Critical        | 1        | **0**    |
| Moderate        | 9        | **0**    |
| Production-only | 0        | 0        |

#### Static analysis (`npm run lint:security`)

Still exits 1: **36 warnings, 0 errors** (baseline 27). No finding in the new
authentication or sanitization code is a confirmed vulnerability; the
justified suppressions are Part 3B work.

| Area                                                           | Baseline | After 3A | Notes                                                                                                                                                                                                                 |
| -------------------------------------------------------------- | -------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/` application code                                        | 1        | 4        | `config/env.ts:32, 75` (`process.env[name]`, internal names: FP); `middleware/auth.ts:55` `detect-possible-timing-attacks` on `token === undefined` (not a secret comparison; signatures are verified by `jose`: FP). |
| `src/` tests and test helpers                                  | 1        | 5        | `env.test.ts` ×3, `reservation.routes.test.ts`, `test/auth.ts` (fixed keys: FP).                                                                                                                                      |
| `e2e/`                                                         | 6        | 6        | Unchanged (Part 1 #3-8).                                                                                                                                                                                              |
| `scripts/auto-heal/`                                           | 19       | 19       | Unchanged; CH-14/16/17 hardening is Part 3B.                                                                                                                                                                          |
| E2E/test secret plumbing (`e2e-env.ts`, `e2e/support/auth.ts`) | 0        | 2        | `process.env[E2E_JWT_SECRET_ENV]` (constant name: FP).                                                                                                                                                                |
| **Total**                                                      | **27**   | **36**   |                                                                                                                                                                                                                       |

One new warning was fixed rather than accepted: `security/detect-unsafe-regex`
on the first version of the strict ISO-8601 pattern in
`reservation.service.ts`. The pattern now has no nested quantifiers.

#### Verification (3A)

| Check                                               | Result                     |
| --------------------------------------------------- | -------------------------- |
| `npm audit` / `npm audit --omit=dev` (root)         | 18 moderate (dev) / 0      |
| `npm audit` / `npm audit --omit=dev` (client)       | 0 / 0                      |
| `npm run lint` (backend, CI)                        | Exit 0 (36 warnings)       |
| `npm run typecheck` (backend, shared, scripts, e2e) | Exit 0                     |
| `npm run build`                                     | Exit 0                     |
| `npx tsc -p tsconfig.test.json`                     | Exit 0                     |
| `npm test -- --ci`                                  | 6 suites, 131 tests passed |
| `npm run test:scripts`                              | 9/9 passed                 |
| `client`: `npm run typecheck`, `lint`, `build`      | Exit 0 / 0 / 0             |
| `npm run test:e2e` (Chromium, Firefox, WebKit)      | 18/18 passed               |

### Part 3B: Final results (2026-11-30)

All results below were produced **locally** (Windows 11, Node v24.19.0, npm
12.0.2). The new CI `security` job runs the same commands but **has not yet
run on GitHub-hosted runners**.

#### Dependency changes (3B)

`npm install express-rate-limit@^8.7.5 helmet@^8.3.0` (approved production
dependencies). Both packages, all their dependencies, and every other
production dependency have no advisories.

#### Dependency audits (final)

| Command                                         | Result                                                    | Exit |
| ----------------------------------------------- | --------------------------------------------------------- | ---- |
| `npm audit` (root)                              | 18 moderate, 0 high, 0 critical (all dev-only, see below) | 1    |
| `npm audit --omit=dev` (root)                   | 0 vulnerabilities                                         | 0    |
| `npm run audit:ci` (root, `--audit-level=high`) | passes                                                    | 0    |
| `npm audit` (client)                            | 0 vulnerabilities                                         | 0    |
| `npm audit --omit=dev` (client)                 | 0 vulnerabilities                                         | 0    |
| `npm run audit:ci` (client)                     | passes                                                    | 0    |

The 18 remaining moderate advisories are the Jest chain from Part 3A
(`glob` GHSA-3g3m-2fjr-6pw4 / GHSA-qxr8-q827-836c, `minimatch`
GHSA-g3hv-75wg-m249, and 16 Jest packages that depend on them). The only fix
offered is `npm audit fix --force`, which downgrades Jest. **Deferred by
decision** (CH-19); the CI threshold is `high`, so they do not fail the build.

Clean installs: `npm ci` succeeded in both packages from the updated
lockfiles (root: 18 moderate reported; client: 0). npm 12 blocked the same
two install scripts as before (`@parcel/watcher`, `mongodb-memory-server`),
left unchanged by decision. Jest still downloads or reuses the mongod binary
at first use.

#### Static analysis (final)

`npm run lint:security` (`eslint . --max-warnings 0`): **exit 0, 0 errors,
0 warnings**. `security.configs.recommended` stays enabled for every backend
`.ts` file; no rule is disabled globally and no file or directory is
excluded. ESLint now reports unused disable directives as errors.

Every suppression is a next-line suppression naming one rule, with a written
reason after `--` (enforced by `scripts/auto-heal/suppressions.test.ts`):
**32 in total**, 31 for `security/*` rules plus one pre-existing
`no-empty-pattern` (Playwright fixture) that gained a reason. Application
code (`src/`) has **3**.

**Disposition of each Part 1 baseline finding** (numbers from Part 1, § 3):

| #     | Baseline location                                     | Rule                           | Final disposition                                                                                                                                                                                                               |
| ----- | ----------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | `src/config/env.ts:21` (`process.env[name]`)          | detect-object-injection        | **False positive, suppressed** (now `env.ts:32`): callers pass literal variable names                                                                                                                                           |
| 2     | `src/routes/__tests__/reservation.routes.test.ts:131` | detect-object-injection        | **Fixed by refactor**: the missing-field body is built with `Object.fromEntries(...filter)`                                                                                                                                     |
| 3-6   | `e2e/reservation.spec.ts:136, 152, 155, 159`          | detect-non-literal-regexp      | **Fixed by refactor + one suppression**: all four use `anchoredPattern()` in `e2e/support/dates.ts` (the single justified `new RegExp`); the room name, previously interpolated unescaped, is now escaped with `flexibleSpaces` |
| 7     | `e2e/support/fixtures.ts:81`                          | detect-non-literal-fs-filename | **False positive, suppressed**: test-only, the data directory reported by the local E2E mongod                                                                                                                                  |
| 8     | `e2e/support/start-api.ts:102`                        | detect-non-literal-fs-filename | **False positive, suppressed**: constant `E2E_DB_PATH`                                                                                                                                                                          |
| 9     | `scripts/auto-heal/check-changes.ts:22`               | detect-object-injection        | **False positive, suppressed**: bounded numeric array index                                                                                                                                                                     |
| 10    | `scripts/auto-heal/pr-body.ts:17`                     | detect-object-injection        | **False positive, suppressed**: fixed env names                                                                                                                                                                                 |
| 11    | `scripts/auto-heal/pr-body.ts:41`                     | detect-non-literal-fs-filename | **False positive, suppressed**: `VERIFY_LOG` is set by the workflow                                                                                                                                                             |
| 12-13 | `scripts/auto-heal/pr-body.ts:107, 108`               | detect-non-literal-fs-filename | **False positive, suppressed**: `OUT_DIR` (workflow) + literal names                                                                                                                                                            |
| 14    | `scripts/auto-heal/pr-body.ts:111`                    | detect-non-literal-fs-filename | **False positive, suppressed**: `GITHUB_STEP_SUMMARY` (runner)                                                                                                                                                                  |
| 15    | `scripts/auto-heal/record.ts:45`                      | detect-non-literal-fs-filename | **False positive, suppressed**: workflow-controlled path                                                                                                                                                                        |
| 16    | `scripts/auto-heal/repair.ts:124`                     | detect-object-injection        | **False positive, suppressed**: fixed env names                                                                                                                                                                                 |
| 17    | `scripts/auto-heal/repair.ts:162`                     | detect-non-literal-fs-filename | **False positive, suppressed**: `TEST_LOG` (workflow)                                                                                                                                                                           |
| 18    | `scripts/auto-heal/repair.ts:176`                     | detect-non-literal-fs-filename | **False positive, suppressed**: `git ls-files` over fixed paths                                                                                                                                                                 |
| 19-20 | `scripts/auto-heal/repair.ts:305, 310`                | detect-non-literal-fs-filename | **Potential, mitigated; suppressed with justification**: model-chosen path, read only after `checkRepairPath`, the tracked-file check, and the symlink check. Hardened by CH-14/CH-16 and the publish-stage content check       |
| 21    | `scripts/auto-heal/repair.ts:327`                     | detect-non-literal-fs-filename | **False positive, suppressed**: `GITHUB_OUTPUT` (runner)                                                                                                                                                                        |
| 22-23 | `scripts/auto-heal/repair.ts:346, 348`                | detect-non-literal-fs-filename | **False positive, suppressed**: `OUT_DIR` (workflow)                                                                                                                                                                            |
| 24    | `scripts/auto-heal/repair.ts:355`                     | detect-non-literal-fs-filename | **False positive, suppressed**: local dry-run path, never set by the workflow                                                                                                                                                   |
| 25    | `scripts/auto-heal/repair.ts:383`                     | detect-non-literal-fs-filename | **Potential, mitigated; suppressed with justification**: written only after `validateEdits` accepts every edit; the patch is then re-checked (path and content) in the verify and publish jobs and SHA-256-pinned               |
| 26    | `scripts/auto-heal/repair.ts:390`                     | detect-non-literal-fs-filename | **False positive, suppressed**: `OUT_DIR` + literal name                                                                                                                                                                        |
| 27    | `scripts/auto-heal/text.ts:3`                         | detect-non-literal-regexp      | **False positive, suppressed**: constant pattern from a fixed character code                                                                                                                                                    |

**Findings introduced during Lab 10** (36 at the end of 3A, including the
27 above):

| Location                                                          | Rule                           | Disposition                                                                                           |
| ----------------------------------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `src/services/reservation.service.ts` (ISO pattern, 3A)           | detect-unsafe-regex            | **Fixed**: no nested quantifiers                                                                      |
| `src/config/env.ts:76` (`readPositiveInt`)                        | detect-object-injection        | **False positive, suppressed**: literal `RESERVATION_*` / `RATE_LIMIT_*` names                        |
| `src/middleware/auth.ts:52` (`token === undefined`)               | detect-possible-timing-attacks | **False positive, suppressed**: compares a regex capture with `undefined`; `jose` verifies signatures |
| `src/config/__tests__/env.test.ts` (×3)                           | detect-object-injection        | **Fixed by refactor**: tests work on a copy of `process.env`                                          |
| `src/test/auth.ts`                                                | detect-object-injection        | **Fixed by refactor**: `Object.fromEntries(...filter)`                                                |
| `src/routes/__tests__/concurrency.routes.test.ts` (3B)            | detect-object-injection        | **Fixed by refactor**: one token per resource, no indexed lookup                                      |
| `src/routes/__tests__/http-hardening.routes.test.ts` (3B)         | detect-non-literal-regexp      | **Fixed by refactor**: header parsed with a literal regex                                             |
| `e2e/support/e2e-env.ts` (×2), `e2e/support/auth.ts`              | detect-object-injection        | **False positive, suppressed**: constant variable name                                                |
| `scripts/auto-heal/check-changes.ts` (content check, 3B)          | detect-non-literal-fs-filename | **False positive, suppressed**: path already accepted by policy and git status                        |
| `scripts/auto-heal/workflow.test.ts`, `suppressions.test.ts` (3B) | detect-non-literal-fs-filename | **False positive, suppressed**: repository files only                                                 |

New 3B code (`resourceLock.ts`, `rateLimit.ts`, `securityHeaders.ts`,
`bodyParsing.ts`) produced no findings.

#### CI security scanning (approved optional objective)

New `security` job in `.github/workflows/ci.yml` (on pushes and PRs to
`main`):

1. `npm ci --ignore-scripts`, then `npm run audit:ci` (`npm audit --audit-level=high`)
2. `npm run lint:security`
3. `client`: `npm ci --ignore-scripts`, then `npm run audit:ci`

It fails on any new high or critical advisory (root or client) and on any
security lint warning. The documented moderate dev-only advisories do not
fail it. It is independent of the `backend` job, so a failed audit or scan
never starts auto-heal. The auto-heal verify job also runs
`npm run lint:security`, and publishing requires it to pass. Jest in CI
needs no secret (`src/test/setup.ts` generates a random `JWT_SECRET` per test
file), and `npm test -- --ci` works unchanged with the
`--experimental-vm-modules` test script (verified locally).
`scripts/auto-heal/workflow.test.ts` checks this job's structure.

#### Regression test counts (final)

| Suite                                                         | Tests                                           |
| ------------------------------------------------------------- | ----------------------------------------------- |
| `src/routes/__tests__/security.routes.test.ts`                | 55                                              |
| `src/services/__tests__/reservation.service.test.ts`          | 31                                              |
| `src/routes/__tests__/reservation.routes.test.ts`             | 30                                              |
| `src/routes/__tests__/http-hardening.routes.test.ts`          | 15                                              |
| `src/config/__tests__/env.test.ts`                            | 14                                              |
| `src/services/__tests__/resourceLock.test.ts`                 | 6                                               |
| `src/routes/__tests__/concurrency.routes.test.ts`             | 5 (one runs 25 rounds × 10 concurrent requests) |
| `src/test/smoke.test.ts`                                      | 2                                               |
| `src/routes/__tests__/health.routes.test.ts`                  | 1                                               |
| **Jest total**                                                | **159 in 9 suites** (baseline 43 in 4)          |
| `npm run test:scripts` (policy, text, workflow, suppressions) | **29** (baseline 9)                             |
| Playwright (Chromium, Firefox, WebKit)                        | **18** (6 per browser)                          |

#### Verification (final)

| Check                                                        | Result                      |
| ------------------------------------------------------------ | --------------------------- |
| Backend and client audits (above)                            | 0 high/critical; prod 0     |
| `npm run lint:security`                                      | Exit 0, 0 warnings          |
| `npm run lint` / `typecheck` / `build`                       | Exit 0 / 0 / 0              |
| `npx tsc -p tsconfig.test.json`                              | Exit 0                      |
| `npm test -- --ci`                                           | 159/159                     |
| `npm run test:scripts`                                       | 29/29                       |
| `client`: `lint` / `typecheck` / `build`                     | Exit 0 / 0 / 0              |
| `npm run test:e2e`                                           | 18/18 (default rate limits) |
| `git diff --check` (+ trailing-whitespace scan of new files) | Clean                       |
| `npm ci` (root and client)                                   | Exit 0 / 0                  |
| Hosted GitHub Actions run                                    | **Not run** (no push)       |

### Remediation log

| Finding               | Stage | Action                                                                                   | Verification                                                         |
| --------------------- | ----- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| CH-07 / CH-08 / CH-18 | 3A    | `npm audit fix` (root and client)                                                        | `npm ls`; audits                                                     |
| CH-01 to CH-05        | 3A    | JWT authentication, ownership checks, PENDING-only create (`docs/security-audit.md` § 8) | `security.routes.test.ts`, route/service tests, E2E                  |
| CH-09 / CH-10         | 3A    | Strict ISO 8601 with time zone, past/duration/horizon policy, bounded user ids           | Service policy tests, HTTP timestamp tests, token subject tests      |
| CH-06                 | 3B    | Per-resource async mutex (`src/services/resourceLock.ts`)                                | `concurrency.routes.test.ts`, `resourceLock.test.ts`, mutation check |
| CH-07 / CH-13         | 3B    | `inflate: false`; 413 / 415 / 400 mapping                                                | `http-hardening.routes.test.ts`                                      |
| CH-11 / CH-12         | 3B    | `express-rate-limit` (IP + per user), `helmet`, no-store, `X-Powered-By` off             | `http-hardening.routes.test.ts`, E2E                                 |
| CH-14 / CH-16 / CH-17 | 3B    | Policy: directive multiset, protected security paths; content re-check; safe logging     | `policy.test.ts`, `text.test.ts`, local simulation                   |
| CH-15                 | 3B    | Four-job auto-heal; secret job runs no PR code; SHA-256-pinned patch                     | `workflow.test.ts`, local simulation; **hosted run pending**         |
| Static scan           | 3B    | Refactors + 32 justified next-line suppressions; unused directives are errors            | `lint:security` exit 0; `suppressions.test.ts`                       |
| CI scanning           | 3B    | `security` job (audit `--audit-level=high` ×2, `lint:security`)                          | `workflow.test.ts`; commands run locally                             |
| CH-19                 | n/a   | Deferred (needs `--force` Jest downgrade)                                                | `npm audit`: 18 moderate dev-only                                    |
