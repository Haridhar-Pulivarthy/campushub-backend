# CampusHub Security Audit (Lab 10, Part 2)

Threat model and manual security audit of the CampusHub backend, client
integration, and Lab 8 auto-heal pipeline. Sections 1-7 are the Part 2
audit as written before any fix; section 8 records Part 3A, and section 9
is the final status of all 19 findings after Part 3B. Part 3 implements the remediation plan in section 5, and its
results go in `docs/security-scan-results.md`.

- **Date:** 2026-11-30
- **Baseline:** branch `lab9-playwright-e2e` at `84c0cb1`, plus the Part 1
  scanner configuration (uncommitted)
- **Automated baseline:** `docs/security-scan-results.md` (Part 1)

## 1. Scope and methodology

**In scope:** every backend source file under `src/`, the client's identity
and API code (`client/src/config/currentUser.ts`,
`client/src/api/campushubApi.ts`, `client/vite.config.ts`), the contract
(`docs/openapi.yaml`, `shared/api.d.ts`), configuration and secrets handling,
the dependency advisories from Part 1, and the auto-heal pipeline
(`scripts/auto-heal/*.ts`, `.github/workflows/ci.yml`).

**Out of scope:** hosting and network configuration (there is no deployment),
MongoDB server hardening, the client's rendering code beyond identity and HTTP
handling, and GitHub repository settings.

**Method:**

1. Manual code review of every route, controller, service, model, and
   middleware file, tracing each input from the client through each layer to
   the Mongoose query.
2. Advisory review: each GitHub advisory reported by `npm audit` for a
   production dependency was read (`gh api advisories/<GHSA>`), and the
   affected Mongoose and body-parser features were compared with how
   CampusHub uses them.
3. **Local, isolated verification.** Ad-hoc probe scripts, kept outside the
   repository, ran the compiled app (`npm run build` → `dist/`) on
   `127.0.0.1`, on an ephemeral port, against a throwaway
   `mongodb-memory-server` instance. No persistent database, `.env`, or
   external system was touched. The body-parser probes ran each attack in a
   separate child server process.
4. Policy verification: `scripts/auto-heal/policy.ts` was imported directly and
   run against adversarial paths and contents. ESLint was run on stdin to
   check whether a suppression the policy allows actually takes effect.

Evidence IDs (A1, N3, C1, …) refer to the probe results recorded with each
finding.

**Severity.** Tool-reported severity (npm audit / GitHub advisory) is kept
separate from our own rating. Our rating is qualitative: **Critical / High /
Medium / Low / Info**, based on impact, how easy the exploit is, and its
preconditions. It is justified for each finding. No CVSS scores were
calculated.

**Status:**

- **Confirmed:** demonstrated locally, or the vulnerable code is present and
  reachable by construction.
- **Potential:** a plausible weakness that was not demonstrated, or that needs
  preconditions outside the app.
- **Not exploitable:** a vulnerable component is present, but the affected
  functionality is not used.

## 2. Architecture, assets, attack surface, trust boundaries

### 2.1 Architecture

```
Browser (React/Vite, :5173)
   │  fetch /api/v1/*  (Vite dev proxy → :3000; same origin, no CORS)
   ▼
Express 5 app (src/app.ts)
   express.json()  →  /api/v1 router  →  404 handler  →  errorHandler
   routes → controllers (shape checks) → services (rules + Mongoose) → models
   ▼
MongoDB (MONGODB_URI)

GitHub Actions: backend / client / auto-heal (Claude API) / auto-heal-publish
```

Middleware order (`src/app.ts`): `express.json()` (defaults: 100 kB limit,
`strict`, `inflate: true`) → `apiRouter` → 404 handler → `errorHandler`. There
is no authentication, rate-limiting, CORS, or security-header middleware.

### 2.2 Assets

| Asset                                       | Why it matters                                                                                                             |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Reservation records (who booked what, when) | Integrity: the core business invariant is one active booking per slot. Confidentiality: student schedules and whereabouts. |
| Resource availability                       | Availability of rooms, labs, and equipment to all students.                                                                |
| Backend process availability                | A single Node process with no supervisor in this repo.                                                                     |
| `MONGODB_URI`                               | Database credentials, in production.                                                                                       |
| `ANTHROPIC_API_KEY` (Actions secret)        | Paid API access.                                                                                                           |
| Repository integrity (`main`, PR branches)  | The auto-heal pipeline writes code and opens PRs.                                                                          |

### 2.3 Attack surface (all unauthenticated)

| Method + path                           | Handler                        | Untrusted inputs                                              | Database operation                                                                                                |
| --------------------------------------- | ------------------------------ | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/health`                    | `health.controller.ts:12`      | none                                                          | none                                                                                                              |
| `GET /api/v1/resources`                 | `resource.controller.ts:20`    | query `type`, `isAvailable`                                   | `ResourceModel.find(filter)` (`resource.service.ts:59`)                                                           |
| `POST /api/v1/reservations`             | `reservation.controller.ts:21` | body `resourceId`, `userId`, `startTime`, `endTime`, `status` | `ResourceModel.findById`, `ReservationModel.exists`, `ReservationModel.create` (`reservation.service.ts:110-147`) |
| `GET /api/v1/reservations/user/:userId` | `reservation.controller.ts:71` | path `userId`                                                 | `ReservationModel.find({ userId, status: {$ne} })` (`:202`)                                                       |
| `PATCH /api/v1/reservations/:id/cancel` | `reservation.controller.ts:59` | path `id`                                                     | `findOneAndUpdate`, `findById` (`:168-182`)                                                                       |
| Any request with a body                 | `express.json()`               | `Content-Type`, `Content-Encoding`, raw body                  | none (parsing runs before routing)                                                                                |

### 2.4 How identity works today

**CampusHub has no authentication.** Identity is an arbitrary string the
client asserts:

1. `client/src/config/currentUser.ts:9-19` reads the build-time variable
   `VITE_CAMPUSHUB_USER_ID` and falls back to `"student-001"`.
2. `client/src/api/campushubApi.ts` sends it as `userId` in the
   `POST /reservations` body (`:203-215`) and in the
   `GET /reservations/user/{userId}` path (`:218-226`). The cancel call
   (`:232-240`) sends no identity at all.
3. The backend accepts any non-blank string (`reservation.controller.ts:37`,
   `reservation.service.ts:95`) and stores it verbatim. No header, cookie,
   session, or token is read anywhere in `src/`. `docs/openapi.yaml:12`
   declares `security: []`.

Any HTTP client can therefore act as any user by typing their ID.

### 2.5 Trust boundaries

| #   | Boundary                                 | Crossing data                                                   | Current enforcement                                                                                        |
| --- | ---------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| TB1 | Browser / any HTTP client → API          | Bodies, paths, queries, headers                                 | Shape and type checks only. No identity.                                                                   |
| TB2 | API → MongoDB                            | Query filters and documents                                     | Filters are built from validated primitives (section 3).                                                   |
| TB3 | Developer or CI environment → API config | `MONGODB_URI`, `PORT`                                           | Required, with no default URI (`src/config/env.ts`).                                                       |
| TB4 | PR author → CI (`pull_request`)          | PR code runs in Jest; PR diff and logs go into the model prompt | Same-repo PRs only for auto-heal. Read-only token.                                                         |
| TB5 | Claude API response → repository         | Model-chosen file paths and contents                            | `policy.ts` and `validateEdits`, verify steps, a separate publish job, human review.                       |
| TB6 | Auto-heal job → publish job              | Patch artifact, PR title and body                               | Scope re-checked by base-branch tools. Values passed as files and env vars, not interpolated into scripts. |

## 3. Existing security controls (effective, keep them)

| Control                                                                                                                                                                                                                                                                                   | Where                                                                              | Evidence                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime type checks on every body field: non-strings are rejected before any query, so operator objects never reach Mongoose                                                                                                                                                              | `reservation.controller.ts:26-45`                                                  | N1, N2, N4: `{ "$ne": null }`, `{ "$gt": "" }`, arrays → 400                                                                                                                                         |
| `status` narrowed to the enum at runtime                                                                                                                                                                                                                                                  | `reservation.service.ts:38-49`                                                     | N3 → 400                                                                                                                                                                                             |
| ObjectId format check (`/^[0-9a-fA-F]{24}$/`) before `new Types.ObjectId`, so no CastError 500s and no operator input                                                                                                                                                                     | `reservation.service.ts:89, 158`                                                   | N7 → 400                                                                                                                                                                                             |
| Query filters built from literal keys and validated values only. No `req.body`/`req.query` is spread into a query.                                                                                                                                                                        | `reservation.service.ts:128-133, 168-171, 202-205`; `resource.controller.ts:51-56` | N5, N6 (string `"{\"$ne\":null}"` matches literally)                                                                                                                                                 |
| Express 5's default "simple" query parser does not build nested objects, so `?type[$ne]=x` is an unknown key, not an operator                                                                                                                                                             | Express default                                                                    | N8, N9 (filter ignored, no injection)                                                                                                                                                                |
| Repeated query parameters (arrays) rejected                                                                                                                                                                                                                                               | `resource.controller.ts:27, 40`                                                    | P1, P2 → 400                                                                                                                                                                                         |
| Explicit field picking on create, plus Mongoose `strict` schemas, so `_id`, `id`, and unknown fields are dropped                                                                                                                                                                          | `reservation.controller.ts:34, 48-54`                                              | A5: `_id` not honored                                                                                                                                                                                |
| `__proto__` / `constructor` JSON keys do not pollute prototypes                                                                                                                                                                                                                           | `JSON.parse` + destructuring                                                       | N10                                                                                                                                                                                                  |
| Atomic, idempotent cancel (`findOneAndUpdate` with a status precondition; only `status` is written)                                                                                                                                                                                       | `reservation.service.ts:168-174`                                                   | Code review                                                                                                                                                                                          |
| All reads use `.lean()` and writes pass fixed-key objects, which also avoids the hydration paths in GHSA-8332                                                                                                                                                                             | services                                                                           | Code review                                                                                                                                                                                          |
| Centralized errors: Express 5 forwards async rejections; generic 500 with no stack or internals; malformed or oversized JSON → 400                                                                                                                                                        | `errorHandler.ts`, `app.ts:31`                                                     | E1, E2, B1 (generic 500 body)                                                                                                                                                                        |
| Request body limit (body-parser default, 100 kB)                                                                                                                                                                                                                                          | `app.ts:20`                                                                        | E2 → 400                                                                                                                                                                                             |
| No CORS headers, so browsers block cross-origin reads. No cookies or ambient credentials, so CSRF does not apply. `text/plain` bodies are not parsed.                                                                                                                                     | `app.ts`; `vite.config.ts` proxy                                                   | E5 (no `Access-Control-Allow-Origin`), E6 → 400                                                                                                                                                      |
| No hard-coded secrets; `MONGODB_URI` required, with no fallback; `.env` git-ignored (and empty); no credential patterns found in git history                                                                                                                                              | `src/config/env.ts`; `.gitignore:11`                                               | `git log --all -p` pattern scan: no hits                                                                                                                                                             |
| Tests never reach a real DB (`MONGODB_URI` deleted; in-memory server)                                                                                                                                                                                                                     | `src/test/setup.ts:20-27`                                                          | Code review                                                                                                                                                                                          |
| Client validates every response as `unknown` with type guards, and React escapes rendered text                                                                                                                                                                                            | `campushubApi.ts:94-131`                                                           | Code review                                                                                                                                                                                          |
| **Auto-heal path policy** rejects traversal, absolute paths, backslashes, NUL, non-normalized and empty segments, `.d.ts`, tests, `src/config/`, and anything outside `src/`                                                                                                              | `policy.ts:31-65`                                                                  | Policy probe: `src/../package.json`, `./src/app.ts`, `src//app.ts`, `/src/app.ts`, `C:/src/app.ts`, `src/app.ts/`, trailing space or dot, `%2e%2e`, `::$DATA`, `.github/…`, `scripts/…` all rejected |
| Auto-heal edits must be existing tracked files (exact case from `git ls-files`) that are regular files, not symlinks; at most 3                                                                                                                                                           | `repair.ts:281-317`                                                                | Code review. Also blocks the case-variant paths the policy alone allows (see CH-16 note).                                                                                                            |
| Model output is never executed. `git` runs with a fixed argv and no shell.                                                                                                                                                                                                                | `git.ts:9-15`                                                                      | Code review                                                                                                                                                                                          |
| Secret isolation: API key only in the repair step; tools come from the base branch; `persist-credentials: false`; verify steps get no secret and a read-only token; the publish job runs no project code and re-checks scope with fresh base-branch tools; it aborts if the PR head moved | `ci.yml:109-369`                                                                   | Code review                                                                                                                                                                                          |

## 4. Prioritized vulnerability inventory

Summary (our rating):

| ID    | Title                                                                  | Severity     | Status                                                     | Lab-mandatory          |
| ----- | ---------------------------------------------------------------------- | ------------ | ---------------------------------------------------------- | ---------------------- |
| CH-01 | No authentication; identity is a client-asserted `userId`              | **Critical** | Confirmed                                                  | Yes                    |
| CH-02 | IDOR: anyone can cancel any reservation                                | **High**     | Confirmed                                                  | Yes                    |
| CH-03 | Reservations can be created under any user's identity                  | **High**     | Confirmed                                                  | Yes                    |
| CH-04 | Anyone can read any user's reservations                                | **Medium**   | Confirmed                                                  | Yes                    |
| CH-05 | Client sets protected `status` on create (self-approval)               | **Medium**   | Confirmed                                                  | Yes (RBAC)             |
| CH-06 | Concurrent double booking (check-then-insert race)                     | **High**     | Confirmed                                                  | Yes                    |
| CH-07 | `body-parser` 2.3.0: GHSA-27r3 single-request crash                    | **High**     | Potential (version and path present; crash not reproduced) | Yes (A06)              |
| CH-08 | `mongoose` 9.10.1: four advisories                                     | **Low**      | Not exploitable in current code                            | Yes (A06)              |
| CH-09 | Unbounded, past, and loosely parsed reservation times                  | **Medium**   | Confirmed                                                  | No (recommended)       |
| CH-10 | No length or format limits on `userId`                                 | **Low**      | Confirmed                                                  | No                     |
| CH-11 | No rate limiting or abuse protection                                   | **Medium**   | Confirmed                                                  | No (recommended)       |
| CH-12 | Framework fingerprinting and missing security headers                  | **Low**      | Confirmed                                                  | No                     |
| CH-13 | Corrupt gzip body returns 500 instead of 400                           | **Info**     | Confirmed                                                  | No                     |
| CH-14 | Auto-heal content policy misses inline ESLint rule-config comments     | **Low**      | Confirmed                                                  | Yes (Part 1 follow-up) |
| CH-15 | Auto-heal secret step runs after PR code ran in the same job           | **Low**      | Potential                                                  | Yes (Part 1 follow-up) |
| CH-16 | Auto-heal may edit security-critical source                            | **Low**      | Potential                                                  | Yes (Part 1 follow-up) |
| CH-17 | Model text printed raw to the Actions log (workflow-command injection) | **Info**     | Potential                                                  | No                     |
| CH-18 | Dev dependency `cross-spawn` 7.0.6 (GHSA-ghv9)                         | **Low**      | Not exploitable as used                                    | No                     |
| CH-19 | Dev dependencies `glob` / `minimatch` DoS advisories                   | **Info**     | Not exploitable as used                                    | No (deferred)          |

Part 1 static findings at `scripts/auto-heal/repair.ts:305, 310, 383`
(`detect-non-literal-fs-filename` on the model-chosen `edit.path`) are
**adequately protected** for path escape: see section 3 and CH-14 to CH-17.
The other 24 Part 1 warnings remain likely false positives.

---

### CH-01: No authentication; identity is a client-asserted `userId`

- **Classification:** OWASP A07:2021 Identification and Authentication
  Failures; A01 Broken Access Control (root cause of CH-02 to CH-05).
- **Severity:** Critical. Every reservation operation can be performed as any
  user, with no credentials, by anyone who can reach the API. It is trivial
  (no tooling needed), and user IDs are predictable (`student-001`).
- **Status:** Confirmed.
- **Affected:** all `/reservations*` routes (`src/routes/reservation.routes.ts:25-27`);
  `reservation.controller.ts:34, 63, 75`;
  `client/src/config/currentUser.ts:9-19`; `docs/openapi.yaml:12`
  (`security: []`).
- **Preconditions:** network access to the API.
- **Evidence:** section 2.4; A1 to A3 below.
- **Impact:** total loss of reservation confidentiality and integrity per user.
- **Remediation:** JWT bearer authentication in `src/middleware/auth.ts`
  (design in section 5.2). Derive identity only from a verified token.
- **Verification:** requests without, or with invalid, expired, wrong-issuer,
  or `alg: none` tokens → 401 `UNAUTHENTICATED` (tests T-AUTH-1 to T-AUTH-6).

### CH-02: IDOR: anyone can cancel any reservation

- **Classification:** A01 Broken Access Control (IDOR, CWE-639).
- **Severity:** High. It destroys another user's booking and frees the slot
  for the attacker. The only precondition is knowing the reservation ID, and
  IDs appear in every API response and in `GET /reservations/user/:userId`
  (CH-04).
- **Status:** Confirmed.
- **Affected:** `PATCH /api/v1/reservations/:id/cancel`;
  `reservation.controller.ts:59-68`; `reservation.service.ts:157-190` (filter
  `:169` has no owner condition).
- **Evidence:** A3: with no credentials, cancelling `victim-007`'s reservation
  returned **200** `"status":"CANCELLED"`.
- **Impact:** denial of service against individual students; slot theft when
  combined with CH-03.
- **Remediation:** authenticate (CH-01). Then enforce ownership twice:
  (1) the lab-required `requireReservationOwner` middleware in
  `src/middleware/auth.ts` calls a service lookup and returns 403 when the
  caller is not the owner; (2) the service's atomic filter adds
  `userId: actorId`, so ownership cannot change between the check and the
  update.
- **Verification:** T-AUTHZ-3 (another user's token → 403, DB status
  unchanged); owner → 200; unknown ID → 404.

### CH-03: Reservations can be created under any user's identity

- **Classification:** A01 Broken Access Control; A07.
- **Severity:** High. An attacker can book on someone else's behalf (blame,
  hitting their quota once quotas exist) or flood slots under many fake
  identities.
- **Status:** Confirmed.
- **Affected:** `POST /api/v1/reservations`;
  `reservation.controller.ts:34, 37`; `reservation.service.ts:95-97, 141-147`.
- **Evidence:** A1: `userId: "victim-007"`, no credentials → **201**. P3: a
  body with duplicate keys (`"userId":"a","userId":"victim-007"`) → 201 as
  `victim-007` (last key wins, as in standard `JSON.parse`; only a problem
  because of this finding).
- **Remediation:** identity from the token. Recommended contract option A:
  keep `userId` in the body, but it must equal the token's `sub`, otherwise
  403 `FORBIDDEN`.
- **Verification:** T-AUTHZ-1: mismatched `userId` → 403 and nothing
  persisted; matching → 201.

### CH-04: Anyone can read any user's reservations

- **Classification:** A01 Broken Access Control (IDOR); information
  disclosure (CWE-200).
- **Severity:** Medium. It exposes student schedules and locations (rooms,
  times) and leaks the reservation IDs that enable CH-02. Data is limited to
  bookings, with no other personal information.
- **Status:** Confirmed.
- **Affected:** `GET /api/v1/reservations/user/:userId`;
  `reservation.controller.ts:71-80`; `reservation.service.ts:196-209`.
- **Evidence:** A2 → 200 with `victim-007`'s reservations, no credentials.
- **Remediation:** path `userId` must equal the token's `sub`, otherwise 403.
  An optional `admin` role may read any user.
- **Verification:** T-AUTHZ-2.

### CH-05: Client sets protected `status` on create (self-approval)

- **Classification:** A01 Broken Access Control (privilege escalation via
  mass assignment of a protected field, CWE-915); A04 Insecure Design.
- **Severity:** Medium. A student can create a booking already `CONFIRMED`,
  skipping any approval step that `PENDING` implies. The contract currently
  _allows_ this (`CreateReservationRequest.status` is optional,
  `openapi.yaml:92`), and a route test asserts it (`reservation.routes.test.ts:219`).
- **Status:** Confirmed.
- **Affected:** `reservation.controller.ts:47`; `reservation.service.ts:146`.
- **Evidence:** A4: `status: "CONFIRMED"`, no credentials → 201 `CONFIRMED`.
- **Remediation (contract change, needs approval):** students may only create
  `PENDING`. Either reject any `status` other than `PENDING` with 400
  `INVALID_RESERVATION` (recommended, explicit), or remove `status` from the
  create request entirely. Confirmation becomes an admin-only capability for
  the future; no endpoint exists for it today.
- **Verification:** T-AUTHZ-4: a student token with `status: CONFIRMED` → 400,
  nothing persisted. Update the existing "persists an explicitly requested
  status" test accordingly.

### CH-06: Concurrent double booking (check-then-insert race)

- **Classification:** A04 Insecure Design: business-logic integrity
  (CWE-362 race condition / TOCTOU).
- **Severity:** High. It breaks the system's core invariant without any
  special skill (two clicks at once are enough) and is reproducible every
  time.
- **Status:** Confirmed (previously reported in `docs/lab7-testing.md`:
  23/25 trials with 2 requests; reconfirmed here).
- **Affected:** `POST /api/v1/reservations`; `reservation.service.ts:128-147`.
  `exists()` and `create()` are separate operations, with no unique index or
  transaction between them.
- **Evidence:** C1 to C5: 10 concurrent requests for one slot (different
  users) → **8, 8, 8, 9, 7** reservations created and stored as overlapping
  active bookings (expected: 1).
- **Impact:** two students hold the same room; conflict detection (the 409
  path) is unreliable under load.
- **Remediation options (decision needed):**
  1. **Recommended: MongoDB transaction plus a per-resource write lock.**
     Inside `session.withTransaction`, first update the Resource document
     (e.g. `$inc: { bookingSeq: 1 }`) to force a write conflict between
     concurrent bookings of the same resource, then run `exists` and
     `create` in the same session. Requires a replica set: tests switch to
     `MongoMemoryReplSet`, E2E `start-api.ts` likewise, and a dev or
     production `MONGODB_URI` must point at a replica set (Atlas is one; a
     local standalone `mongod` is not).
  2. **No replica set:** insert-then-verify. Insert, re-query overlapping
     active reservations, and if any other overlapping one has a smaller
     `_id`, delete our own insert and return 409. This is safe (never two
     winners), but can occasionally give a spurious 409 in chains of three
     or more overlapping requests, and the losing document is briefly
     visible.
- **Verification:** T-RACE-1: 10 parallel identical-slot requests → exactly
  one 201, nine 409, and one active document. Repeat 20 times in a loop; it
  must never exceed one.

### CH-07: `body-parser` 2.3.0: GHSA-27r3-jxmh-p828 (single-request crash)

- **Classification:** A06 Vulnerable and Outdated Components; DoS (CWE-248).
- **Tool severity:** high (CVSS 7.5, GitHub advisory).
- **Our severity:** High. If triggered, one unauthenticated request kills the
  only backend process (parsing runs before routing, so no route or auth
  helps). The repo has no supervisor or restart.
- **Status:** Potential. The vulnerable version is installed (via `express`
  5.2.1) and the affected feature is enabled (`express.json()` with the
  default `inflate: true`, `app.ts:20`). **The crash was not reproduced
  locally:** 5 variants (gzip, deflate, and br, with trailing bytes in the
  same chunk or 300 ms later) left the server running (`/health` 200
  afterwards). The advisory's exact trigger may differ from our payloads.
- **Evidence:** `npm ls`: `express@5.2.1 → body-parser@2.3.0`;
  `bodyparser.mjs` results (process survived; see CH-13 for the gzip 500).
- **Remediation (essential):** `npm audit fix` (non-breaking; body-parser
  ≥ 2.4.0). Defense in depth: `express.json({ inflate: false, limit: "10kb" })`.
  The client never sends compressed bodies, so this removes the
  decompression path entirely (encoded requests then get 415, which
  `errorHandler` maps to 400 `INVALID_BODY`).
- **Verification:** `npm ls body-parser` ≥ 2.4.0; `npm audit --omit=dev`
  clean; T-DOS-1 (a compressed body with trailing bytes → 4xx and `/health`
  still 200).

### CH-08: `mongoose` 9.10.1: four advisories

- **Classification:** A06 Vulnerable and Outdated Components.
- **Tool severity:** high (GHSA-gg4r 7.5, GHSA-8332 8.2); moderate
  (GHSA-wr5m 4.8, GHSA-6972 6.5).
- **Our severity:** Low. None of the affected functionality is used.
- **Status:** Not exploitable in the current code (verified by code review):

  | Advisory                                                            | Affected functionality                                                                                                           | CampusHub usage                                                                                                             |
  | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
  | GHSA-gg4r (connection-level `sanitizeFilter` ignored)               | Apps relying on `connect(uri, { sanitizeFilter: true })`                                                                         | `sanitizeFilter` not used anywhere (`database.ts:21`); injection is prevented by type checks instead (section 3).           |
  | GHSA-8332 (inherited-property walk: `init`, `$__set`, `mergeClone`) | Hydrating non-lean docs with attacker keys; dotted `set()` on Mixed or `strict:false` paths; `findOneAndReplace` / `Query.merge` | All reads are `.lean()`; strict schemas with no Mixed paths; `create()` gets a fixed-key object; no replace or merge calls. |
  | GHSA-wr5m (discriminator key `__t: 'constructor'`)                  | Models with discriminators                                                                                                       | No discriminators; `__t` never reaches a document or filter.                                                                |
  | GHSA-6972 (prototype pollution via `Schema.virtual()`)              | Attacker-influenced virtual names                                                                                                | Schemas are static; no `virtual()` calls.                                                                                   |

- **Remediation (essential, cheap):** `npm audit fix` → mongoose ≥ 9.11.4
  (in the `^9.10.1` range). Optional defense in depth: `mongoose.set("sanitizeFilter", true)`
  globally, which is not affected by the advisory.
- **Verification:** `npm ls mongoose` ≥ 9.11.4; full Jest and E2E suites pass.

### CH-09: Unbounded, past, and loosely parsed reservation times

- **Classification:** A04 Insecure Design (business logic / resource
  exhaustion); input validation (CWE-20).
- **Severity:** Medium. One request can block a resource for every user
  indefinitely. Today it needs no credentials (CH-01); after auth, one
  student can still do it.
- **Status:** Confirmed.
- **Affected:** `reservation.service.ts:52-61` (`Date.parse` accepts non-ISO
  strings), `:99-106` (only `start < end` is checked).
- **Evidence:**
  - V1: `0001-01-01` → `9999-12-31` → 201, and V1b: every later booking on
    that resource → 409.
  - V2: `startTime: "1"`, `endTime: "2"` → 201, stored as 2001-01-01 / 2001-02-01.
  - V3: a booking in 2001 → 201.
- **Remediation:** enforce a strict ISO-8601 format with an explicit offset
  (`Z` or `±hh:mm`), start in the future (with small clock-skew tolerance),
  and a maximum duration (e.g. 8 h; confirm the business value). Return 400
  `INVALID_RESERVATION` with existing-style messages; the contract needs
  updating.
- **Verification:** T-VAL-1 to T-VAL-3.

### CH-10: No length or format limits on `userId`

- **Classification:** input validation (CWE-20); A04.
- **Severity:** Low. Stored-data bloat (about 90 kB per document) and
  untrusted markup or control characters in stored IDs. No XSS today: React
  escapes text, and the API returns JSON.
- **Status:** Confirmed.
- **Evidence:** V4: a 90,000-character `userId` → 201 and stored in full. V5:
  `"<script>alert(1)</script>\n"` → 201 and stored.
- **Remediation:** with JWT, `userId` comes from the verified `sub`; validate
  `sub` in `auth.ts` against `^[A-Za-z0-9._-]{1,64}$`. Request `userId` must
  equal it (CH-03), so the body can no longer carry arbitrary strings.
- **Verification:** T-AUTH-7: a token whose `sub` is invalid or too long → 401.

### CH-11: No rate limiting or abuse protection

- **Classification:** A04 Insecure Design; OWASP API4:2023 Unrestricted
  Resource Consumption.
- **Severity:** Medium. Unlimited creates let one client fill every slot of
  every resource (combined with CH-01, CH-03, and CH-09), and unlimited
  requests amplify DB load.
- **Status:** Confirmed.
- **Evidence:** R1: 300 back-to-back requests → 300 × 200, no 429. Every
  create attempt in the probes succeeded or failed only on business rules.
- **Remediation (optional, but recommended):** a per-identity limit on
  `POST /reservations` (e.g. 10/min per user, 100/min per IP) and an optional
  cap on active reservations per user. Either use `express-rate-limit`
  (**new dependency, needs approval**) or a small in-house fixed-window
  middleware in `src/middleware/rateLimit.ts` (in-memory; acceptable for a
  single process; document that it does not scale horizontally). A 429 needs
  a contract update.
- **Verification:** T-RATE-1: the (N+1)th request in the window → 429
  `RATE_LIMITED`.

### CH-12: Framework fingerprinting and missing security headers

- **Classification:** A05 Security Misconfiguration.
- **Severity:** Low. The API returns JSON only, so most browser headers are
  defense in depth; `X-Powered-By` helps attackers pick exploits (e.g.
  CH-07).
- **Status:** Confirmed.
- **Evidence:** E4: `X-Powered-By: Express`; no `X-Content-Type-Options`,
  `Content-Security-Policy`, `Referrer-Policy`, or `Cache-Control: no-store`
  on per-user responses.
- **Remediation (optional):** `app.disable("x-powered-by")`, plus a small
  headers middleware (`nosniff`, `default-src 'none'; frame-ancestors 'none'`
  CSP for the API, `no-store` on `/reservations*`). Or use `helmet`
  (**dependency approval**).
- **Verification:** T-HDR-1.

### CH-13: Corrupt gzip body returns 500 instead of 400

- **Classification:** A10:2021 is not applicable; this is error-handling
  robustness (A05).
- **Severity:** Info. The response is still the generic 500 (no leakage); the
  full error is logged server-side.
- **Status:** Confirmed.
- **Evidence:** B1: gzip frame plus trailing bytes →
  `500 {"code":"INTERNAL_ERROR",…}`; stderr `Error: incorrect header check`.
  The zlib error has no HTTP `status`, so `isBodyParserClientError` does not
  match.
- **Remediation:** resolved by CH-07's `inflate: false` (→ 415 → 400).
  Otherwise, treat zlib errors from body parsing as 400 `INVALID_BODY`.
- **Verification:** T-DOS-1 expects 4xx.

### CH-14: Auto-heal content policy misses inline ESLint rule-config comments

- **Classification:** A08 Software and Data Integrity Failures (CI/CD policy
  bypass).
- **Severity:** Low. A model-written repair can silently turn off any lint
  rule (including `@typescript-eslint/no-explicit-any` and the new `security/*`
  rules) in an edited file. `tsc`, Jest, and mandatory human review still
  apply.
- **Status:** Confirmed.
- **Affected:** `scripts/auto-heal/policy.ts:19-24` blocks only `eslint-disable`,
  `@ts-ignore`, `@ts-nocheck`, and `@ts-expect-error`.
- **Evidence:**
  `checkRepairContent("export const x = 1;", '/* eslint @typescript-eslint/no-explicit-any: "off" */ export const x: any = 1;')`
  → `{ ok: true }`. ESLint on that content: exit 0, whereas without the
  comment it reports `no-explicit-any`.
- **Remediation:** add a pattern for inline config comments, e.g.
  `/\/\*\s*eslint(?:\s|-env\b)/g` (also covers `eslint-env`), and add tests
  to `policy.test.ts`. This _tightens_ the policy, consistent with CLAUDE.md
  ("don't loosen it"). Do not use `linterOptions.noInlineConfig`: it would
  also disable the justified `eslint-disable-next-line` suppressions planned
  for Part 3.
- **Verification:** new `policy.test.ts` cases reject the content above;
  `npm run test:scripts` passes.

### CH-15: Auto-heal secret step runs after PR code ran in the same job

- **Classification:** A08 / CI secret exposure (GitHub Actions environment-file
  injection).
- **Severity:** Low (incremental). If code under attacker control runs during
  the "Reproduce failure" step (`ci.yml:169-180`, which runs the PR's Jest
  suite), it can append to `$GITHUB_ENV` (e.g. `NODE_OPTIONS=--import …`) or
  `$GITHUB_PATH`. The next step, the only one with `ANTHROPIC_API_KEY`
  (`ci.yml:182-191`), then loads attacker code via `node`. Preconditions
  limit the risk: auto-heal runs only for same-repository PRs, whose authors
  already have write access and, under `pull_request`, can already edit the
  workflow file itself. The realistic incremental path is a compromised
  dependency executing in Jest.
- **Status:** Potential (not tested; needs a real GitHub runner).
- **Note:** the workflow comment "a PR cannot change the code that holds the
  API key" (`ci.yml:129-130`) holds for `scripts/auto-heal/`, but not for the
  workflow file or the job's environment.
- **Remediation (optional hardening):** move the repair request into its own
  job that never executes PR code. It checks out the PR head (no `npm ci`, no
  Jest), downloads the reproduce log as an artifact, installs only
  `.heal-tools`, calls the API, and uploads the edits for the verify job.
  Optionally also protect the secret with a GitHub Environment that requires
  approval.
- **Verification:** workflow review. The secret-bearing job contains no step
  that runs `npm test` or `npm ci` on the PR tree.

### CH-16: Auto-heal may edit security-critical source

- **Classification:** A08; AI-specific: indirect prompt injection (OWASP LLM01).
- **Severity:** Low. The PR diff and Jest log are attacker-influenced prompt
  input, and the policy permits edits to `src/middleware/*` and `src/app.ts`.
  Once `src/middleware/auth.ts` exists, a steered model could weaken
  authentication in a "fix". Mitigations: same-repo PRs only, lint, tsc, and
  Jest (including the new auth tests), and a mandatory human-review checklist
  on the repair PR.
- **Status:** Potential.
- **Related observation (not exploitable):** `checkRepairPath` accepts
  case variants such as `src/Config/env.ts` and `src/Test/setup.ts`. On a
  case-insensitive filesystem these would alias protected paths, but
  `validateEdits` requires an exact-case match with `git ls-files`
  (`repair.ts:301-303`) and the runner is Linux, so they are rejected.
- **Remediation (recommended once auth exists):** add
  `src/middleware/auth.ts` (and optionally `src/middleware/errorHandler.ts`)
  to the policy's deny list, and compare protected segments
  case-insensitively. This tightens the policy.
- **Verification:** `policy.test.ts` cases for the new deny entries and case
  variants.

### CH-17: Model text printed raw to the Actions log

- **Classification:** A08 (workflow-command injection); A09 log integrity.
- **Severity:** Info. `repair.ts:402` prints the model's `diagnosis`
  verbatim. A line starting with `::error`, `::warning`, or `::add-mask::`
  would be interpreted by the runner (fake annotations, masked log text).
  `set-env`/`add-path` stdout commands are disabled by GitHub, and the step's
  outputs come from `$GITHUB_OUTPUT` with fixed values, so control flow is not
  affected.
- **Status:** Potential.
- **Remediation (optional):** wrap model text in
  `::stop-commands::<random token>` … `::<token>::`, or print it
  `JSON.stringify`-escaped.
- **Verification:** unit-test the print helper with a diagnosis containing
  `\n::error::x`.

### CH-18: `cross-spawn` 7.0.6 (GHSA-ghv9-86vm-4v8m), dev only

- **Tool severity:** critical (not scored). **Our severity:** Low. It only
  matters when untrusted arguments are passed to a Windows batch file. Here
  it is used by ESLint and Jest tooling with developer-controlled arguments.
  The development machine is Windows, which is why it is not Info.
- **Status:** Not exploitable as used.
- **Remediation:** `npm audit fix` (non-breaking; root and `client/`) →
  ≥ 7.1.0.
- **Verification:** `npm audit` no longer lists cross-spawn.

### CH-19: `glob` / `minimatch` DoS advisories, dev only

- **Tool severity:** moderate. **Our severity:** Info. Patterns come from
  repository configuration, not users.
- **Status:** Not exploitable as used.
- **Remediation:** deferred by decision. npm's only fix is
  `npm audit fix --force` → `jest@30.4.2` (a downgrade). Revisit when Jest
  publishes a fixed release. Client-side `minimatch` and `typescript-eslint`
  have a non-breaking fix via `npm audit fix` in `client/`.

## 5. Recommended remediation plan

### 5.1 Implementation order for Part 3

**Essential (lab-mandatory and confirmed High+):**

1. **Dependencies (CH-07, CH-08, CH-18):** `npm audit fix` without `--force`,
   at the root and in `client/`. Re-run `npm audit`, Jest, and E2E. Its own
   commit.
2. **Error types:** add `UnauthorizedError` (401, `UNAUTHENTICATED`) and
   `ForbiddenError` (403, `FORBIDDEN`) to `src/services/errors.ts` and
   `ErrorCode`; map them in `errorHandler.ts`.
3. **Config:** `getJwtConfig()` in `src/config/env.ts`. `JWT_SECRET` is
   required, at least 32 bytes, with no default, and the server fails fast
   at startup like `MONGODB_URI`.
4. **`src/middleware/auth.ts` (CH-01):**
   - `authenticate`: parses `Authorization: Bearer <jwt>`. It verifies the
     signature with the algorithm pinned (HS256), `exp`, `iss`, and `aud`.
     It validates `sub` (`^[A-Za-z0-9._-]{1,64}$`) and `role`
     (`student` | `admin`, default `student`), and puts
     `{ userId, role }` on `res.locals.auth`. Missing or invalid token →
     `UnauthorizedError`.
   - `requireReservationOwner` (the lab requirement): validates `:id`, calls
     a new service function `getReservationOwner(id)`, and throws
     `ForbiddenError` unless `owner === auth.userId` (or role `admin`).
     `NotFoundError` passes through.
5. **Routes:** `authenticate` on all `/reservations*` routes;
   `requireReservationOwner` before `cancelReservation`. `/health` and
   `/resources` stay public (the resource catalog is not sensitive). Confirm
   in the decisions section.
6. **Controllers and services (CH-02 to CH-05):** create requires
   `body.userId === auth.userId` (403 otherwise) and only `PENDING`; GET user
   requires `:userId === auth.userId` (or admin); the cancel service takes the
   actor and adds `userId` to its atomic filter (defense in depth against
   TOCTOU).
7. **Race (CH-06):** transaction with a resource write lock (or the
   compensating alternative).
8. **Auto-heal (CH-14, CH-16):** tighten `policy.ts` and add tests.
9. **Contract and types:** `openapi.yaml` (`bearerAuth` security scheme;
   401/403 on reservation routes; `status` restriction), `shared/api.d.ts`
   (if the `status` field changes), and the client guards. All updated
   together, per CLAUDE.md §4.
10. **Part 1 false positives:** individually justified
    `eslint-disable-next-line security/<rule> -- <reason>` comments, then
    `npm run lint:security` should exit 0. Record the after-fix results in
    `docs/security-scan-results.md`.

**Recommended hardening (optional, in order of value):** CH-09 (time
bounds) → CH-11 (rate limiting) → CH-07 defense in depth
(`inflate: false`, `limit: "10kb"`) → CH-12 (headers, `x-powered-by`) →
`mongoose.set("sanitizeFilter", true)` → CH-15 (separate secret job) →
CH-17.

### 5.2 Proposed authentication and authorization architecture

**Model: the CampusHub API is an OAuth-style resource server.** It
_verifies_ JWTs but does not run a public login endpoint that hands out
tokens for arbitrary user IDs.

| Concern              | Design                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Token                | JWT, HS256 with algorithm pinned (reject `none` and any other `alg`). Claims: `sub` (user ID), `role` (`student`/`admin`), `iss` = `campushub-auth`, `aud` = `campushub-api`, `iat`, `exp` (≤ 1 h for normal use; ≤ 8 h for dev tokens).                                                                                                                                                                                                                                                                                         |
| Transport            | `Authorization: Bearer` header only. No cookies, so CSRF stays not applicable and no CORS change is needed.                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Secret               | `JWT_SECRET` from the environment only, ≥ 32 random bytes (`openssl rand -base64 48`), never committed, with no default. Each environment generates its own. Tests and E2E generate a random secret per run.                                                                                                                                                                                                                                                                                                                     |
| Issuance             | **Out-of-band, never an HTTP endpoint that accepts an arbitrary user ID.** Production: an institutional identity provider (OIDC/SSO). The verifier is written so switching to RS256 + JWKS is a configuration change. Development: `scripts/dev-token.ts` (TypeScript, Node type stripping, type-checked by `tsc -p scripts`) signs a token for a given user. It works only for someone who already holds `JWT_SECRET`, i.e. the developer's own environment. Tests: a helper in `src/test/` signs with the per-run test secret. |
| Library              | **Recommended: `jose`** (well maintained, zero dependencies, supports JWKS for the production path). **Needs approval** (CLAUDE.md §1). Fallback with no new dependency: a narrowly scoped HS256 verifier on `node:crypto` (`createHmac` + `timingSafeEqual`, strict header and claim checks). Hand-rolled JWT code is riskier, so it would need its own negative tests.                                                                                                                                                         |
| Authentication point | `authenticate` middleware (`src/middleware/auth.ts`). An HTTP concern, so it belongs in middleware, per CLAUDE.md §2.                                                                                                                                                                                                                                                                                                                                                                                                            |
| Authorization        | Ownership for cancel in `requireReservationOwner` (lab requirement) **and** in the service's atomic filter. Self-only create and read checks in the controllers (request-shape vs. identity) and services. `admin` role bypasses the ownership checks. Only `PENDING` may be created by students.                                                                                                                                                                                                                                |
| Layering             | Middleware → service function (`getReservationOwner`) → model. Imports still flow downward; middleware never touches models; `errorHandler` stays the only place errors become responses.                                                                                                                                                                                                                                                                                                                                        |
| Failure codes        | 401 `UNAUTHENTICATED` "Authentication required" (no detail on _why_ a token failed); 403 `FORBIDDEN` "Not allowed to access this reservation". 403 rather than 404 for other users' reservations: clearer for the lab requirement. The ID-enumeration trade-off is noted in section 7.                                                                                                                                                                                                                                           |

**What this explicitly avoids:** a token endpoint that accepts arbitrary user
IDs; trusting an unsigned `X-User-Id` header; a hard-coded or shared secret;
any flag that disables authorization during normal execution. Tests get
tokens by signing them, not by bypassing the middleware.

### 5.3 Expected frontend, test, and configuration changes

**Client (`client/`):**

- `config/currentUser.ts` → also reads `VITE_CAMPUSHUB_DEV_TOKEN` (a dev
  stand-in for the token an IdP login would provide; production login UI is
  out of scope). The displayed user and the sent `userId` come from the
  token's `sub` (decoded for display only; the server verifies), or from
  `VITE_CAMPUSHUB_USER_ID` with a consistency check.
- `api/campushubApi.ts` → adds `Authorization: Bearer …` to every
  `/reservations*` request; adds `isUnauthorizedError` / `isForbiddenError`
  helpers.
- Hooks and components → existing error states show distinct messages for
  401 ("Sign-in required or session expired") and 403. No new state
  libraries.
- CLAUDE.md §5 currently says "No auth: send `CURRENT_USER_ID`…". This
  course rule must be updated with your approval.

**Backend tests (Jest):**

- `src/test/setup.ts` → sets a random `JWT_SECRET` per test file. If option 1
  of CH-06 is chosen, it uses `MongoMemoryReplSet` instead of
  `MongoMemoryServer`.
- New helper `src/test/auth.ts` → `bearer(userId, role?)` signs test tokens.
- `reservation.routes.test.ts` → every reservation request sends a token. The
  "persists an explicitly requested status" test changes to the CH-05 rule.
  New negative tests (section 6).
- `reservation.service.test.ts` → `cancelReservation` gains an actor
  parameter.

**E2E (Playwright):**

- `playwright.config.ts` → generates a per-run secret, passes `JWT_SECRET` to
  the API server's env (`start-api.ts` already spreads `process.env`), and
  passes a minted `VITE_CAMPUSHUB_DEV_TOKEN` for `E2E_STUDENT_ID` to Vite.
- `start-api.ts` → uses a replica set if CH-06 option 1 is chosen.
- The `db` fixture and seeding are unchanged (they use models directly).
  Existing scenarios keep passing through the UI. Optional new scenario: an
  expired or missing token shows the 401 message.

**Configuration and docs:** `.env` gains `JWT_SECRET`. README setup gains
"generate a secret" and "mint a dev token" steps. CI needs no new secret
(tests generate their own). Contract updates are in section 5.1, step 9.

## 6. Proposed security regression tests

All of these run under Jest and Supertest on the in-memory DB unless noted.

| ID         | Finding             | Test                                                                                                                                                            |
| ---------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T-AUTH-1   | CH-01               | No `Authorization` header on each `/reservations*` route → 401 `UNAUTHENTICATED`; nothing persisted or changed                                                  |
| T-AUTH-2   | CH-01               | Token signed with a different secret → 401                                                                                                                      |
| T-AUTH-3   | CH-01               | `alg: none` token, and an HS256 header on a tampered payload → 401                                                                                              |
| T-AUTH-4   | CH-01               | Expired token (`exp` in the past) → 401                                                                                                                         |
| T-AUTH-5   | CH-01               | Wrong `iss` or `aud` → 401                                                                                                                                      |
| T-AUTH-6   | CH-01               | Malformed header (`Bearer`, `Basic …`, two tokens) → 401                                                                                                        |
| T-AUTH-7   | CH-10               | `sub` invalid (empty, > 64 chars, `<script>`) → 401                                                                                                             |
| T-AUTHZ-1  | CH-03               | Body `userId` ≠ token `sub` → 403, no document created                                                                                                          |
| T-AUTHZ-2  | CH-04               | GET another user's reservations → 403; own → 200; admin → 200                                                                                                   |
| T-AUTHZ-3  | CH-02               | Cancel another user's reservation → 403 and stored status unchanged; owner → 200; already cancelled → 200 (idempotent); unknown → 404; admin → 200              |
| T-AUTHZ-4  | CH-05               | Student creates with `status: CONFIRMED` or `CANCELLED` → 400; nothing persisted                                                                                |
| T-INJ-1    | Section 3 (lock in) | Operator objects and arrays in each body field → 400; `?type[$ne]=x` does not filter; repeated query params → 400; `__proto__` body does not pollute            |
| T-RACE-1   | CH-06               | 10 parallel identical-slot creates → exactly one 201 and nine 409; one active document; looped 20×                                                              |
| T-VAL-1..3 | CH-09               | Duration over the max → 400; start in the past → 400; non-ISO strings (`"1"`) → 400                                                                             |
| T-DOS-1    | CH-07 / CH-13       | Compressed body with trailing bytes → 4xx; a follow-up `/health` → 200 (process alive)                                                                          |
| T-RATE-1   | CH-11               | Requests over the limit → 429 (if implemented)                                                                                                                  |
| T-HDR-1    | CH-12               | No `X-Powered-By`; `X-Content-Type-Options: nosniff` (if implemented)                                                                                           |
| T-POL-1    | CH-14 / CH-16       | `policy.test.ts` (node:test): inline `/* eslint rule: off */` and `eslint-env` rejected; `src/middleware/auth.ts` and case variants of protected paths rejected |
| E2E-SEC-1  | CH-01 (optional)    | Playwright: the UI with a missing or expired token shows the sign-in-required message                                                                           |

## 7. Limitations and unresolved questions

**Limitations:**

- Verification ran on Windows against the compiled build and an in-memory
  MongoDB. Production network, TLS, and MongoDB settings were not assessed,
  and there is no deployment.
- The CH-07 crash was not reproduced with 5 payload variants. The advisory
  may need a payload we did not construct. The finding stays High on impact
  and is fixed by the upgrade regardless.
- CH-15 and CH-17 are based on documented GitHub Actions behavior and were
  not exercised on a runner.
- Race testing (CH-06) is timing-dependent. It reproduced every time locally,
  but a passing run after the fix does not prove the absence of races. That
  is why the fix should rely on a database-enforced mechanism.
- `eslint-plugin-security` and `npm audit` do not cover logic flaws. CH-01 to
  CH-06 and CH-09 to CH-11 were found by manual review only.
- The client was reviewed for identity and HTTP handling only (no full XSS or
  dependency review of rendering code). Its production dependencies have no
  advisories.

**Questions for the course owner:**

1. **JWT library:** approve `jose` as a new backend dependency, or use the
   `node:crypto` HS256 verifier?
2. **Race fix:** transactions (requires a replica set for tests, E2E, and any
   real `MONGODB_URI`) or the insert-then-verify alternative?
3. **Contract changes:** students may only create `PENDING` (CH-05); add 401
   and 403 responses; add time-bound rules (CH-09); 429 (CH-11). Approve
   these OpenAPI changes?
4. **`userId` in requests:** keep it in the create body and path, required to
   match the token (option A, minimal change), or derive it from the token
   and drop it from the contract (option B)?
5. **Non-owner cancel:** 403 (recommended) or 404 (hides existence)?
6. **Roles:** include an `admin` role now (override for read and cancel), or
   students only?
7. **CLAUDE.md §5 "No auth" rule:** approve updating it to describe bearer
   tokens?
8. **Optional hardening:** which of CH-09, CH-11 (and whether to approve
   `express-rate-limit`), CH-12 (and `helmet`), and CH-15 to CH-17 should be
   in Part 3?
9. **Public endpoints:** keep `GET /resources` and `/health`
   unauthenticated?

## 8. Remediation status: Part 3A (2026-11-30)

Part 3A implemented dependency fixes, authentication, authorization, input
sanitization and validation, the contract and frontend changes, and their
regression tests. The decisions recorded in section 7 were made as follows:
`jose` approved; students only (no admin); `userId` **removed** from the
create request and taken from the token (option B); 403 for other users'
reservations; `/health` and `/resources` stay public; new reservations are
always PENDING; no login or token endpoint. Scan evidence:
`docs/security-scan-results.md` (Part 3A).

### 8.1 Finding status

| ID    | Severity | Status after 3A     | What changed / why still open                                                                                                                                                                                                                                  |
| ----- | -------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CH-01 | Critical | **Fixed**           | `authenticate` (bearer JWT, `src/middleware/auth.ts`) on every reservation route.                                                                                                                                                                              |
| CH-02 | High     | **Fixed**           | `requireReservationOwner` (403) plus the owner in the atomic cancel filter.                                                                                                                                                                                    |
| CH-03 | High     | **Fixed**           | Owner = token subject; any `userId` in the body is rejected (400).                                                                                                                                                                                             |
| CH-04 | Medium   | **Fixed**           | `requireSameUser` (403); the query uses the verified caller.                                                                                                                                                                                                   |
| CH-05 | Medium   | **Fixed**           | `status` removed from the create contract (400); service always writes PENDING.                                                                                                                                                                                |
| CH-06 | High     | **Open**            | Concurrent double booking: Part 3B. Unchanged by 3A.                                                                                                                                                                                                           |
| CH-07 | High     | **Fixed**           | `body-parser` 2.4.0 (via `npm audit fix`). Crash was never reproduced; 5 variants re-run after the upgrade: server stays up.                                                                                                                                   |
| CH-08 | Low      | **Fixed**           | `mongoose` 9.13.1.                                                                                                                                                                                                                                             |
| CH-09 | Medium   | **Fixed**           | Strict ISO 8601 with time zone; start not in the past; ≤ 480 min; ≤ 90 days ahead (configurable).                                                                                                                                                              |
| CH-10 | Low      | **Fixed**           | User ids come from the token `sub`, which must match `^[A-Za-z0-9._-]{1,64}$`; path ids are checked against the same pattern.                                                                                                                                  |
| CH-11 | Medium   | **Open**            | Rate limiting: Part 3B.                                                                                                                                                                                                                                        |
| CH-12 | Low      | **Open**            | Security headers / `X-Powered-By`: Part 3B.                                                                                                                                                                                                                    |
| CH-13 | Info     | **Open**            | Re-tested after the upgrade: a corrupt gzip body still returns 500 (`incorrect header check`); no leakage. Body parsing runs before authentication, so unauthenticated callers still reach decompression (`inflate: false` remains the recommended follow-up). |
| CH-14 | Low      | **Open**            | Auto-heal policy: Part 3B.                                                                                                                                                                                                                                     |
| CH-15 | Low      | **Open**            | Auto-heal job split: Part 3B (optional).                                                                                                                                                                                                                       |
| CH-16 | Low      | **Open**            | Now concrete: `src/middleware/auth.ts` and `sanitize.ts` exist and are editable by auto-heal. Part 3B.                                                                                                                                                         |
| CH-17 | Info     | **Open**            | Part 3B (optional).                                                                                                                                                                                                                                            |
| CH-18 | Low      | **Fixed**           | `cross-spawn` 7.1.2 (root and client).                                                                                                                                                                                                                         |
| CH-19 | Info     | **Open (accepted)** | Needs `npm audit fix --force` (Jest downgrade); deferred by decision. Dev-only.                                                                                                                                                                                |

### 8.2 Implemented authentication and authorization

- **Token verification** (`src/middleware/auth.ts`): `Authorization: Bearer
<compact JWS>` only (scheme case-insensitive, header ≤ 4096 chars, exactly
  one token). `jose.jwtVerify` with `algorithms: ["HS256"]`, issuer
  `campushub-auth`, audience `campushub-api`, required `sub`/`iat`/`exp`/`role`,
  `maxTokenAge` 12 h. Then `sub` must match `^[A-Za-z0-9._-]{1,64}$` and
  `role` must be `student`. Every failure is 401 `UNAUTHENTICATED`
  "Authentication required" with `WWW-Authenticate: Bearer realm="campushub"`
  and no reason. Errors other than `JOSEError` (e.g. a missing secret) are not
  turned into 401; they become a logged 500, so misconfiguration fails closed.
- **Identity** is stored on `req.auth` (typed via `src/types/express.d.ts`).
  Controllers read it through `requireAuthenticatedUser(req)`, which throws
  401 if the middleware did not run. No header other than `Authorization`,
  and no body or path value, can establish identity.
- **Secret** (`src/config/env.ts`, `src/config/auth.ts`): `JWT_SECRET` from the
  environment only, ≥ 32 bytes and ≥ 8 distinct characters, no fallback.
  `src/server.ts` validates it before connecting to MongoDB, and the error
  messages never contain the value.
- **Issuance**: no HTTP endpoint. `scripts/dev-token.ts`
  (`npm run token:dev -- <userId> [minutes]`) signs a token with the secret
  from the developer's own terminal. Tests and E2E sign tokens with per-run
  random secrets. **Limitation:** no production identity provider exists; a
  deployment would need an IdP issuing tokens (ideally RS256 with JWKS, which
  `jose` supports) and the issuer/audience settings updated.
- **Authorization**: `requireSameUser` (GET user reservations) and
  `requireReservationOwner` (cancel). The cancel service also filters on
  `userId: owner` for both the atomic update and the idempotent re-read, so a
  non-owner can never change a document even if the middleware were removed.

**Error precedence on protected routes** (documented in `openapi.yaml`):

1. 400 `INVALID_BODY` for unparseable JSON (body parsing runs before routing)
2. 401 `UNAUTHENTICATED`
3. 400 for an unsafe shape (`INVALID_BODY`, `INVALID_QUERY`) or a blank or
   malformed path parameter (`INVALID_USER_ID`, `INVALID_RESERVATION_ID`)
4. 404 `RESERVATION_NOT_FOUND` (cancel)
5. 403 `FORBIDDEN`
6. 400 for field rules and reservation policy (`INVALID_BODY`,
   `INVALID_RESERVATION`)
7. 409 `RESERVATION_CONFLICT`

Because 404 precedes 403 on cancel, an authenticated user can tell whether a
reservation id exists. This is accepted (ids are not secrets, and the 403
was the approved behavior), and it reveals nothing else.

### 8.3 Sanitization and validation

- `src/middleware/sanitize.ts` (route-level, after `authenticate` on protected
  routes): bodies must be absent or a plain JSON object with safe field names
  (no leading `$`, no `.`, NUL, `__proto__`, `constructor`, `prototype`) and
  primitive values only, so nested objects and arrays such as
  `{"$ne": null}` are rejected. Query parameter names must be simple
  identifiers (`type[$ne]` → 400 `INVALID_QUERY`, where it was previously
  ignored) and values strings. It only reads `req.body`/`req.query`, never
  reassigns them (Express 5's `req.query` is a getter), and rejects rather
  than rewrites. Repeated query parameters still reach the controllers, which
  reject them with their field-specific codes (unchanged contract).
- The controllers' field-specific checks are unchanged and remain the primary
  defense. Create now uses a strict allowlist: `userId` and `status` get
  specific 400 messages, and any other unexpected field gets a generic one.
- **Timestamps:** `YYYY-MM-DDTHH:mm[:ss[.sss]]` followed by `Z` or `±HH:mm`,
  with calendar validation (no Feb 30, hour ≤ 23, offset ≤ 23:59). The
  pattern has no nested quantifiers.
- **Policy (new, configurable, introduced in Lab 10; no limits existed
  before):** start must not be in the past; duration ≤ 480 minutes
  (`RESERVATION_MAX_DURATION_MINUTES`); start ≤ 90 days ahead
  (`RESERVATION_MAX_ADVANCE_DAYS`). Overrides must be integers within 1–10080
  minutes / 1–365 days, or startup fails. There is no clock-skew grace: a
  start even 1 ms in the past is rejected.
- **Tests** avoid wall-clock fragility: service tests pass a fixed `now`;
  HTTP tests use times whole days inside the limits.

### 8.4 Contract changes (approved)

- `CreateReservationRequest` is now `{ resourceId, startTime, endTime }` with
  `additionalProperties: false` (`openapi.yaml`, `shared/api.d.ts`).
- `bearerAuth` security scheme on the three reservation operations; 401 on
  all of them, 403 on GET-user and cancel.
- New error codes: `UNAUTHENTICATED`, `FORBIDDEN`, `INVALID_QUERY`. New 400
  messages for disallowed fields, unsafe shapes, past start, duration, and
  horizon.
- Unchanged: response shapes, 404/409 behavior and messages, the
  unmatched-route 404, and the existing `INVALID_TYPE` /
  `INVALID_IS_AVAILABLE` messages.

### 8.5 Test changes that alter existing assertions

| Former assertion                                                                                                 | Now                                                                                                       | Reason                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| "persists an explicitly requested status" (CONFIRMED → 201)                                                      | `status` of CONFIRMED/PENDING/CANCELLED/unknown/non-string → 400, nothing persisted                       | CH-05 contract change (approved).                                                                                   |
| "unknown status" / "non-string status" → 400 `INVALID_RESERVATION` "status must be …"                            | Same inputs → 400 `INVALID_BODY` "status is not accepted …"                                               | `status` is no longer a field, so it is rejected by the allowlist before any enum check.                            |
| Missing-field table included `userId`; message "resourceId, userId, startTime, and endTime are required strings" | `userId` row removed; message "resourceId, startTime, and endTime are required strings"                   | `userId` removed from the contract (approved).                                                                      |
| "a blank userId" → 400 `INVALID_RESERVATION`                                                                     | Removed; any `userId` → 400 `INVALID_BODY` (security tests)                                               | Same.                                                                                                               |
| Fixed 2030 slot times in route tests                                                                             | Times relative to today (`src/test/times.ts`)                                                             | The new 90-day horizon would reject fixed far-future dates. Service tests keep fixed 2030 times with a fixed `now`. |
| Service calls without an owner                                                                                   | `createReservation(input, ownerId, { now, policy })`, `cancelReservation(id, ownerId)`                    | Owner comes from the token; deterministic clock.                                                                    |
| E2E banner "Current student: student-001"                                                                        | "Signed in as student-001" after a UI sign-in; the conflict scenario signs in again after `page.reload()` | Memory-only session (approved design).                                                                              |

No assertion was loosened to make a test pass. Every other existing
assertion (bodies, 404/409 messages, persisted values) is unchanged.

### 8.6 Remaining limitations after 3A

- No production identity provider; tokens are developer-minted (see 8.2).
- The dev sign-in decodes the token client-side only to label the UI and
  build the My Bookings path. The server's checks are the only authorization.
- A pasted token is a bearer credential for up to 12 hours. The session ends
  on reload, sign-out, or the first 401.
- Jest now runs under `node --experimental-vm-modules`, because `jose` 6 is
  ESM-only and Jest loads it through Node's `require(esm)` support.
- CH-06, CH-11 to CH-17, and CH-19 remain open (8.1).

## 9. Final remediation status (Part 3B, 2026-11-30)

Part 3B fixed the findings still open after 3A (section 8.1), completed the
regression tests, cleaned the static scan, and added security scanning to CI.
Scan evidence and the disposition of each static finding are in
`docs/security-scan-results.md` (Part 3B).

**Verification scope.** Everything below was verified **locally** (Windows,
Node 24.19.0, in-memory MongoDB, Chromium/Firefox/WebKit). The GitHub Actions
workflow changes (CI security job, auto-heal job split) were checked with
structural tests (`scripts/auto-heal/workflow.test.ts`) and a local
simulation of the repair → package → verify → publish scripts. They have
**not run on GitHub-hosted runners**; that happens on the next push or PR.

### 9.1 All 19 findings

Status values: **Resolved**, **Mitigated (limitations)**, **Deferred**,
**False positive / not exploitable**.

| ID                                     | Final status                | Remediation                                                                                                                                                                                                                                                                                                                                                                                                                       | Files                                                                                | Evidence                                                                                                                                                                                                                                       | Residual risk                                                                                                                                                                                                                                                                                     |
| -------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CH-01 No authentication                | **Resolved**                | Bearer JWT (`jose`, HS256 pinned, iss/aud/exp/iat/sub/role, ≤ 12 h) on every reservation route; secret ≥ 32 bytes from env, no fallback                                                                                                                                                                                                                                                                                           | `src/middleware/auth.ts`, `src/config/auth.ts`, `src/config/env.ts`, `src/server.ts` | `security.routes.test.ts` (401 suite), `env.test.ts`, E2E `auth.spec.ts`                                                                                                                                                                       | **No production identity provider**: tokens are minted out of band (`npm run token:dev`); see 9.2                                                                                                                                                                                                 |
| CH-02 IDOR cancel                      | **Resolved**                | `requireReservationOwner` (403) + owner in the atomic update filter                                                                                                                                                                                                                                                                                                                                                               | `auth.ts`, `reservation.service.ts`                                                  | Security tests (403, state unchanged); service test (non-owner never modifies)                                                                                                                                                                 | 404-before-403 reveals whether an id exists (accepted, 8.2)                                                                                                                                                                                                                                       |
| CH-03 Create as anyone                 | **Resolved**                | Owner = token subject; `userId` rejected in the body                                                                                                                                                                                                                                                                                                                                                                              | `reservation.controller.ts`                                                          | Security tests (400, nothing persisted)                                                                                                                                                                                                        | None known                                                                                                                                                                                                                                                                                        |
| CH-04 Read anyone's                    | **Resolved**                | `requireSameUser` (403); query uses the verified caller                                                                                                                                                                                                                                                                                                                                                                           | `auth.ts`, controller                                                                | Security tests                                                                                                                                                                                                                                 | None known                                                                                                                                                                                                                                                                                        |
| CH-05 Self-approval                    | **Resolved**                | `status` removed from the create contract; service writes PENDING                                                                                                                                                                                                                                                                                                                                                                 | controller, service, `openapi.yaml`, `shared/api.d.ts`                               | Route tests (5 status variants → 400)                                                                                                                                                                                                          | None known                                                                                                                                                                                                                                                                                        |
| CH-06 Double booking                   | **Mitigated (limitations)** | Per-resource async mutex around availability check, overlap check, and insert; normalized (lower-case hex) key; released in `finally`; entries deleted without orphaning waiters                                                                                                                                                                                                                                                  | `src/services/resourceLock.ts`, `reservation.service.ts`                             | `concurrency.routes.test.ts`: 25 rounds × 10 simultaneous requests, exactly one 201 + nine 409 + one blocking document every round; mutation check (lock removed) fails the test (8 × 201 in one round); `resourceLock.test.ts` (6 unit tests) | **Single process only**: no protection across several backend replicas or for other programs writing to MongoDB. A database-level guarantee (transaction or unique slot index) is needed before scaling out                                                                                       |
| CH-07 body-parser crash                | **Resolved**                | `body-parser` 2.4.0 and `inflate: false` (compressed bodies → 415 before any decompression)                                                                                                                                                                                                                                                                                                                                       | `package-lock.json`, `src/middleware/bodyParsing.ts`, `errorHandler.ts`              | `http-hardening.routes.test.ts` (gzip, deflate, gzip + trailing bytes → 415; server healthy afterwards)                                                                                                                                        | None known                                                                                                                                                                                                                                                                                        |
| CH-08 mongoose advisories              | **Resolved**                | `mongoose` 9.13.1                                                                                                                                                                                                                                                                                                                                                                                                                 | lockfile                                                                             | `npm audit --omit=dev`: 0                                                                                                                                                                                                                      | None known                                                                                                                                                                                                                                                                                        |
| CH-09 Unbounded times                  | **Resolved**                | Strict ISO 8601 with time zone; not in the past; ≤ 480 min; ≤ 90 days ahead (configurable)                                                                                                                                                                                                                                                                                                                                        | service, `env.ts`                                                                    | Service policy tests (boundary ±1 ms), HTTP timestamp tests                                                                                                                                                                                    | Policy values are new decisions (8.3)                                                                                                                                                                                                                                                             |
| CH-10 Unbounded `userId`               | **Resolved**                | Identity from token `sub` (`^[A-Za-z0-9._-]{1,64}$`); path id checked against the same pattern                                                                                                                                                                                                                                                                                                                                    | `auth.ts`                                                                            | Security tests (invalid subjects → 401; malformed path → 400)                                                                                                                                                                                  | None known                                                                                                                                                                                                                                                                                        |
| CH-11 No rate limiting                 | **Mitigated (limitations)** | `express-rate-limit`: 300 req/min per client IP on `/api/v1` (before body parsing and auth) and 30 creates/cancels per minute per authenticated user; 429 `RATE_LIMITED` via `errorHandler`; draft-8 `RateLimit`/`RateLimit-Policy` + `Retry-After`; `trust proxy` off so `X-Forwarded-For` is ignored                                                                                                                            | `src/middleware/rateLimit.ts`, `src/app.ts`, routes, `env.ts`                        | `http-hardening.routes.test.ts` (limits, headers, spoofed X-Forwarded-For ignored, per-user isolation, 401 before counting, no data on 429); E2E passes with the defaults                                                                      | **In-memory counters**: reset on restart and not shared between replicas (N instances allow N × the limit); needs a shared store (e.g. Redis) to scale. Behind a reverse proxy, `trust proxy` must be set to the exact hop count or all clients share one key                                     |
| CH-12 Headers                          | **Resolved**                | `helmet` (HSTS, nosniff, Referrer-Policy, CORP/COOP, X-Frame-Options), deny-all CSP for the JSON API, `X-Powered-By` disabled, `Cache-Control: no-store` on `/reservations*`; still no CORS                                                                                                                                                                                                                                       | `src/middleware/securityHeaders.ts`, `app.ts`                                        | Hardening tests (headers, no CORS grant on preflight); E2E unaffected                                                                                                                                                                          | HSTS has no effect over plain-HTTP localhost (expected)                                                                                                                                                                                                                                           |
| CH-13 gzip → 500                       | **Resolved**                | Body-parser errors mapped by type: 413 `PAYLOAD_TOO_LARGE`, 415 `UNSUPPORTED_ENCODING` (compressed or non-UTF-8), 400 `INVALID_BODY` (malformed); unexpected errors still a generic 500                                                                                                                                                                                                                                           | `bodyParsing.ts`, `errorHandler.ts`, `openapi.yaml`                                  | Hardening tests (413, 415 ×4, 400); concurrency test (simulated DB failure → sanitized 500 without internals)                                                                                                                                  | None known                                                                                                                                                                                                                                                                                        |
| CH-14 Inline ESLint config             | **Resolved**                | Policy compares directive _lines_ as a multiset: a repair may keep or remove existing suppressions but may not add, change, widen, or duplicate one; inline rule config, `eslint-env`, `global(s)`, `exported`, `eslint-enable`, and `@ts-*` directives are covered (case-insensitive); `check-changes.ts` now applies the same content check in the repair, verify, and publish jobs; ESLint reports unused directives as errors | `scripts/auto-heal/policy.ts`, `check-changes.ts`, `eslint.config.js`                | `policy.test.ts`; local simulation (inline config rejected; suppression added after apply rejected)                                                                                                                                            | A kept directive line could be moved above different code (same text); human review required                                                                                                                                                                                                      |
| CH-15 Secret after PR code             | **Mitigated (limitations)** | Auto-heal split into four jobs: reproduce (PR code, no secret) → **repair** (secret; fresh runner; PR tree in `pr/` as data and base tools in `tools/`; no `npm ci`, npm scripts, or tests from the PR) → verify (patched code, no secret) → publish (write token, no project code). Patch packaged before any execution; SHA-256 passed as a job output and checked in verify and publish                                        | `.github/workflows/ci.yml`, `scripts/auto-heal/pr-body.ts`                           | `workflow.test.ts` (9 structural tests); local simulation (tampered patch fails the hash check)                                                                                                                                                | **Not yet run on GitHub-hosted runners.** Same-repository PR authors can still edit the workflow file itself (inherent to `pull_request`). The verify job executes model-generated code; it has no secrets and a read-only token, and its output cannot change the published patch (hash-checked) |
| CH-16 Security code editable by repair | **Resolved**                | Policy denies `src/middleware/`, `src/routes/`, `src/app.ts`, `src/server.ts`, `src/config/`, `src/types/`, and `src/services/resourceLock.ts` (case-insensitive). Controllers, services, and models stay editable for the Lab 8 repair demonstration                                                                                                                                                                             | `policy.ts` (+ docs)                                                                 | `policy.test.ts`; local simulation (middleware edit rejected)                                                                                                                                                                                  | A repair could still weaken logic in an editable controller or service; the security tests, which run in verify, and human review stand between it and a merge                                                                                                                                    |
| CH-17 Workflow-command injection       | **Resolved**                | Model text (diagnosis, PR title) and patch file names printed inside `::stop-commands::<random token>`; data in `::error::` commands escaped (`%`, CR, LF)                                                                                                                                                                                                                                                                        | `scripts/auto-heal/text.ts`, `repair.ts`, `pr-body.ts`, `check-changes.ts`           | `text.test.ts`; local simulation output                                                                                                                                                                                                        | None known                                                                                                                                                                                                                                                                                        |
| CH-18 cross-spawn                      | **Resolved**                | 7.1.2 (root and client)                                                                                                                                                                                                                                                                                                                                                                                                           | lockfiles                                                                            | audits                                                                                                                                                                                                                                         | None                                                                                                                                                                                                                                                                                              |
| CH-19 glob / minimatch (dev)           | **Deferred**                | Only fix is `npm audit fix --force` (Jest downgrade)                                                                                                                                                                                                                                                                                                                                                                              | n/a                                                                                  | `npm audit`: **18 moderate**, all dev-only through Jest 30.5.x                                                                                                                                                                                 | Dev-tooling DoS with repository-controlled globs; CI fails only on high/critical, so these do not block builds                                                                                                                                                                                    |

Part 1 static findings at `repair.ts` lines 305, 310, and 383 (now 308, 314,
392): **mitigated**. The path checks are unchanged and verified. They are
now backed by CH-14 and CH-16 and by the publish-stage content check, and
are suppressed with written justifications.

### 9.2 Documented limitations and decisions

- **Identity provider:** none. CampusHub verifies tokens but issues none over
  HTTP. Development tokens come from `npm run token:dev` with the developer's
  own `JWT_SECRET`. A deployment needs an IdP (preferably RS256 + JWKS, which
  `jose` supports) and matching issuer/audience settings.
- **Reservation mutex:** correct for one Node.js process only (9.1, CH-06).
- **Rate limiter:** in-memory and per process; the IP key is the socket
  address because `trust proxy` is off (9.1, CH-11). In development, every
  browser shares the Vite proxy's address, so all users count against one
  300/min budget.
- **Dependencies:** 18 moderate dev-only advisories remain (CH-19).
  Production dependencies (root and client) and all client dependencies
  have 0 advisories.
- **CI:** the `security` job fails on high or critical advisories and on any
  `eslint-plugin-security` warning. It is independent of `backend`, so a
  security failure never starts auto-heal. Jest needs no CI secret
  (`src/test/setup.ts` generates a random `JWT_SECRET` per test file). None
  of this has run on GitHub yet.
- **New configuration (Lab 10):** `JWT_SECRET` (required);
  `RESERVATION_MAX_DURATION_MINUTES` (480), `RESERVATION_MAX_ADVANCE_DAYS`
  (90); `RATE_LIMIT_API_PER_MINUTE` (300),
  `RATE_LIMIT_RESERVATION_WRITES_PER_MINUTE` (30). All optional values are
  validated at startup.
- **New contract behavior (3B):** 429 `RATE_LIMITED` on every operation; 413
  `PAYLOAD_TOO_LARGE` and 415 `UNSUPPORTED_ENCODING` for request bodies
  (previously 400 `INVALID_BODY`); `Cache-Control: no-store` and helmet
  headers on API responses.
- **Test configuration:** functional route suites use explicit high limits
  (`src/test/app.ts`) with real limiters, not a bypass. The limits themselves
  are tested with small explicit values, and E2E runs with the production
  defaults.
- **Suppressions:** 32 next-line suppressions, each naming its rule and
  giving a reason (enforced by `scripts/auto-heal/suppressions.test.ts`).
  Only 3 are in application code (`src/config/env.ts` ×2,
  `src/middleware/auth.ts` ×1).

## 10. Lab 12 addendum: public deployment (2026-12-14)

Changes since section 9 that affect the security model:

- **Single-origin production serving.** Express serves the compiled client
  (`src/middleware/frontend.ts`) with its own CSP: same-origin scripts,
  styles, images, and fetches only. API responses keep the deny-all CSP, and
  unknown `/api` paths are always JSON 404s.
- **Reverse proxy trust (CH-11).** `TRUST_PROXY_HOPS` sets an exact hop count
  (default 0, unchanged behavior). Entries that a client adds to
  `X-Forwarded-For` are ignored (`src/middleware/__tests__/frontend.test.ts`).
- **Container.** Non-root user, allowlisted build context, production
  dependencies only, and no secrets in the image. Compose adds a read-only
  file system and drops all capabilities.
- **Dependencies.** New advisories against `mongodb` 7.5 (critical,
  development-only, through `mongodb-memory-server` 11) made `audit:ci` fail;
  resolved by `mongodb-memory-server` 12.0.0. Production was not affected.
- **Double booking (CH-06).** Two different guarantees:
  - _Sequential:_ a request that overlaps a stored reservation always gets
    409, because the overlap check reads the database. This holds for any
    number of instances.
  - _Concurrent:_ requests that arrive together are serialized by the
    in-memory lock, **within one process only**. The race is still open
    between instances or with other database writers. The deployment
    therefore runs one instance; a short overlap during a deploy remains
    possible.
- **Identity provider.** Still none. Production tokens are signed by the
  operator with the deployed `JWT_SECRET` (`docs/deployment.md`, step 5).
- **Production verification (2026-12-18).** Authentication, ownership,
  conflict, cancellation, persistence, and both rate limits behaved in
  production as tested (`docs/deployment.md`, Verified results). One finding
  (CH-11): the initial `TRUST_PROXY_HOPS=1` was too low. The app saw one of
  three Render proxy addresses, so all visitors shared the per-address
  budgets; at 2 it saw a different address per connection. Measured and
  corrected to 3, where one client maps to one address and a second network
  keeps its own budget. Invented `X-Forwarded-For` values had no effect at
  any setting.
- **Vite advisory (2026-12-18).** The client `audit:ci` began failing on
  GHSA-p4f5-76q4-ffq7 (critical): the Vite 8.3.0–8.3.6 development server
  allows remote code execution when it is exposed on a network. The client
  had 8.3.5. Exposure was limited to development: `client/vite.config.ts`
  sets no `host`, so the server listens on localhost only, and production
  serves the compiled client from Express without Vite. Fixed with
  `npm audit fix` (no `--force`) in `client/`, a lockfile-only change to
  Vite 8.4.4 that also resolves GHSA-rfgr-cjwv-66j6 (moderate, `semver`
  6.3.1 → 6.3.2). Vite 8.4.4 declares one new optional dependency,
  `napi-windows-process-start-time` 0.1.0, approved by the project owner;
  its registry signature verifies. The client audit reports 0
  vulnerabilities; no check, test, or threshold was changed.
