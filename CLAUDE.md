# CLAUDE.md

CampusHub (CS 5500): Express 5 + Mongoose 9 backend in `src/`, React 19 + Vite client in `client/`, shared API types in `shared/`. API contract: `docs/openapi.yaml`. Setup, configuration, and test commands: `README.md`. Backend tests: Jest + Supertest on an in-memory MongoDB (`docs/lab7-testing.md`). End-to-end tests: Playwright in `e2e/` (`playwright.config.ts`). Security model and audit: `docs/security-audit.md`, scan results: `docs/security-scan-results.md`. Containers and deployment: `docs/deployment.md`. How these rules evolved: `docs/prompt-trajectory-report.md` (historical; don't read it for coding tasks). Current lab: Lab 12 (final audit and release; the optional Lab 11 was skipped).

These rules are course requirements. Do not weaken or trade them away; if a request conflicts, say so and propose a compliant alternative.

## 1. Stack and dependencies

- TypeScript only: no `.js`/`.jsx` under `src/` or `client/src/`. JS config files only at the repo or `client/` root, and only when the tool requires it.
- Backend (root `package.json`): `express` v5, `mongoose` v9 — APIs differ from older examples online — `jose` v6 (JWT verification and out-of-band signing; ESM-only), `express-rate-limit` v8, and `helmet` v8 (the last three approved in Lab 10). Dev: `typescript`, `ts-node`, `eslint`, `@eslint/js`, `typescript-eslint`, `eslint-plugin-security` (backend lint only; Lab 10), `@anthropic-ai/sdk` (auto-heal script only), `prettier`, `@types/*`, `jest`, `ts-jest`, `supertest`, `mongodb-memory-server`, `@playwright/test` (E2E only).
- Client (`client/package.json` only): `react`, `react-dom`, built-in `fetch`. Dev: the Vite React-TS set (`vite`, `@vitejs/plugin-react`, `typescript`, `@types/react`, `@types/react-dom`, `@types/node`, `eslint`, `@eslint/js`, `typescript-eslint`, `eslint-plugin-react-hooks`, `eslint-plugin-react-refresh`, `globals`).
- Any other package needs explicit user approval in this session. Never `npm install` to work around a problem.

## 2. Backend layers: Route → Controller → Service → Model

- Routes: method + path → middleware + controller. Nothing else.
- Controllers: read and shape-check the request, call a service, send the success status + body. Never touch models; never format error responses.
- Services: business rules and all model access. Return data; never `res`, status codes, or `express` types.
- Middleware (`src/middleware/`): cross-cutting HTTP concerns; `errorHandler.ts` is the only place errors become responses. `auth.ts` authenticates (bearer JWT → `req.auth`) and authorizes (`requireSameUser`, `requireReservationOwner`, which may call a service for the owner lookup); `sanitize.ts` rejects structurally unsafe bodies and query strings; `rateLimit.ts`, `securityHeaders.ts` (helmet, no-store), and `bodyParsing.ts` (`express.json` with `inflate: false`, 100 kB) harden HTTP; `frontend.ts` serves the compiled client in production. Controllers read the caller only through `requireAuthenticatedUser(req)`. `createApp(options)` builds fresh limiters per app and passes them to the router factories (`createApiRouter`, `createReservationRouter`); `frontendDirectory` and `trustedProxyHops` are off unless `src/server.ts` passes them from the environment.
- Models: Mongoose schema + explicit document interface only.
- Imports flow downward only.
- Entry points: `src/server.ts` (HTTP) and `src/seed.ts` (command line, calls `seed.service.ts`). Never expose seeding over HTTP.

## 3. Types and errors

- Explicit parameter and return types on every function; an explicit interface for every schema.
- No `any`, `as any`, or `@ts-ignore`; use `unknown` + narrowing. Never relax tsconfig strictness.
- Compiler gotchas: `import type` for type-only imports; backend relative imports end in `.js` (`nodenext`); indexed access is `T | undefined`; `exactOptionalPropertyTypes` is on.
- No unhandled or fire-and-forget promises.

**Error handling (centralized):**

- Errors live in `src/services/errors.ts`: `DomainError` (carries a typed `ErrorCode`) with `ValidationError` (400), `UnauthorizedError` (401), `ForbiddenError` (403), `NotFoundError` (404), `ConflictError` (409), `TooManyRequestsError` (429). No Express dependency. `errorHandler.ts` adds `WWW-Authenticate: Bearer realm="campushub"` to every 401.
- Controllers throw `ValidationError` for malformed requests; services throw domain errors for business rules. The thrower picks the public code, so one class serves endpoint-specific codes (`INVALID_RESERVATION`, `INVALID_RESERVATION_ID`, `INVALID_USER_ID`, …). Keep request-shape checks in controllers and business rules in services, in their current order.
- No `try/catch` in controllers: Express 5 forwards thrown errors and rejected async handlers to `src/middleware/errorHandler.ts`, registered last in `src/app.ts`. It: delegates to `next(err)` if headers were already sent; maps body-parser 4xx by type: oversized body → 413 `PAYLOAD_TOO_LARGE`, compressed or non-UTF-8 body → 415 `UNSUPPORTED_ENCODING`, malformed JSON and anything else → 400 `INVALID_BODY` "Request body must be valid JSON"; maps `DomainError` to its status + `{ code, message }`; otherwise logs the error and returns 500 `{ code: "INTERNAL_ERROR", message: "Internal Server Error" }` with no internals.
- Public status codes, codes, and messages are part of the contract; changing one is a contract change. Unmatched routes return 404 `{ error: "Not Found" }` (not an `ErrorResponse`); don't change it without a contract decision. Every unknown `/api` path gets it, also when the client is served.

## 4. API types

- `shared/api.d.ts` is the single source of the serialized API types (`ResourceType`, `ReservationStatus`, `Resource`, `Reservation`, `CreateReservationRequest`, `ErrorResponse`), used by backend and client. Declarations only — no runtime values; the client never imports backend source.
- Import it with `import type` only. Backend: `../../shared/api.js` (from `src/<layer>/`; `nodenext` resolves it to the `.d.ts`). Client: `../../../shared/api.d.ts` (from `client/src/<dir>/`). Type-only imports are erased, so `dist/` and the Vite bundle never reference `shared/`.
- It must stay a `.d.ts`: a `.ts` file outside `src/` breaks the backend `rootDir`. Because both app tsconfigs set `skipLibCheck`, `shared/tsconfig.json` checks it on its own (`tsc -p shared`, part of the root `npm run typecheck`).
- Runtime enum arrays stay with each consumer (`src/models/*.model.ts` for Mongoose `enum`, `client/src/api/campushubApi.ts` for response guards). Shared types never replace the client's runtime validation of `unknown` responses.
- Mongoose persistence types (`src/models/`: `Types.ObjectId`, `Date`, no `id`) stay separate; services convert with `toResource`/`toReservation`.
- When the contract changes, update `openapi.yaml`, `shared/api.d.ts`, the backend, and the client guards together.

## 5. Frontend (`client/`)

- Function components only; props via `interface XxxProps`; explicit `ReactElement` return type.
- State: React hooks or custom hooks in `client/src/hooks/useXxx`. No state libraries. Components render and wire events; data loading, mutations, and form logic live in hooks (e.g. `useBookingForm` composes `useCreateReservation`).
- HTTP only through `client/src/api/campushubApi.ts`, called from hooks or event handlers — never during render or inside JSX.
- Every async flow (loading resources, creating, loading My Bookings, cancelling) shows loading, success, and error states. A 409 on create (`isConflictError`) shows distinct "slot already booked" feedback.
- Response bodies are read as `unknown` and narrowed with type guards.
- CSS Modules co-located with components; `client/src/index.css` holds only resets and design tokens; inline styles only for dynamic values; no CSS-in-JS.
- Use the relative base `/api/v1` (in development Vite proxies `/api` to `http://localhost:3000`; in production Express serves the client from the same origin). No hard-coded origins; no backend CORS. The production CSP allows only same-origin scripts, styles, images, and fetches: no inline `<script>` or `<style>`, external assets, or native form posts.
- Auth: the developer pastes a token from `npm run token:dev` into `DevSignIn`; `useDevSession` keeps it in React state only (never localStorage, cookies, the URL, or a `VITE_` variable). Reservation calls in `campushubApi.ts` take the token and send `Authorization: Bearer …`; a 401 ends the session (`onUnauthorized`) and 401/403 get distinct messages. Decoded token claims (`utils/devToken.ts`) are for display and the My Bookings path only, never an authorization decision. Create requests send only `resourceId`, `startTime`, `endTime` (no `userId`, no `status`).
- Client relative imports include the source extension (`./App.tsx`).

## 6. Security (Lab 10)

- Every reservation route runs `authenticate` first; `GET /health` and `GET /resources` stay public. The owner of a reservation is always `req.auth.userId` from a verified token, never a body, path, or header value, and services filter by it (cancel includes the owner in its atomic update).
- JWTs: HS256 only (pinned), `iss` `campushub-auth`, `aud` `campushub-api`, required `sub` (`^[A-Za-z0-9._-]{1,64}$`), `role` (`student` only), `iat`, `exp`, at most 12 h old; constants in `src/config/auth.ts`. Any verification failure is 401 `UNAUTHENTICATED` "Authentication required" with no detail.
- `JWT_SECRET` comes only from the environment, at least 32 bytes with at least 8 distinct characters, and has no fallback; `src/server.ts` refuses to start without it. Never log, return, commit, or pass it to the client. There is no HTTP login or token-issuance endpoint; tokens are minted out of band (`scripts/dev-token.ts`, tests, E2E). No production identity provider exists yet (documented limitation).
- Error precedence on protected routes: API rate limit 429 (per IP) → body parsing 413/415/400 → 401 → reservation write limit 429 (per user) → unsafe shape or malformed path 400 → unknown reservation 404 → not yours 403 → field/policy 400 → conflict 409.
- Booking integrity: `createReservation` runs the availability check, overlap check, and insert inside `withResourceLock` (`src/services/resourceLock.ts`, keyed by lower-case resource id). Keep all three inside it. It protects one process only; multiple replicas would need a database-level guarantee, so deploy exactly one instance.
- Rate limits (`getRateLimitConfig`): `RATE_LIMIT_API_PER_MINUTE` (default 300, per client IP) and `RATE_LIMIT_RESERVATION_WRITES_PER_MINUTE` (default 30, per user); in-memory, per process. `trust proxy` is off by default, so `X-Forwarded-For` is ignored; behind a reverse proxy, `TRUST_PROXY_HOPS` sets the exact hop count. Never set `trust proxy` to `true` or guess high: that lets clients choose their own address.
- Reservation policy (`getReservationPolicy`): strict ISO 8601 with a time zone, start not in the past, at most `RESERVATION_MAX_DURATION_MINUTES` (default 480) long and `RESERVATION_MAX_ADVANCE_DAYS` (default 90) ahead. Services take `{ now, policy }` so tests use a fixed clock.
- Production secrets (`MONGODB_URI`, `JWT_SECRET`) are supplied when the container starts: never in the Dockerfile, build arguments, `render.yaml`, or Compose file. `.dockerignore` is an allowlist. `.env.example` lists every setting without values; keep it current.
- `sanitize.ts` complements, never replaces, field-specific validation; it rejects instead of rewriting and never assigns `req.query`/`req.body`. Keep the controllers' strict allowlist on create.
- Tests mint tokens with a per-file random secret (`src/test/setup.ts`, `src/test/auth.ts`); never bypass or stub the auth middleware, and never commit a token or secret. Functional route suites use `createFunctionalTestApp()` (`src/test/app.ts`: real limiters with explicit high limits); rate-limit tests pass small explicit limits to `createApp`. Never add a global limiter bypass.
- Static scanning: `npm run lint:security` must stay at zero warnings. Fix real issues; for a confirmed false positive use `// eslint-disable-next-line <rule> -- <reason>` on the exact line (`scripts/auto-heal/suppressions.test.ts` enforces the form; unused directives are lint errors). Never disable a security rule globally or exclude files.

## Commands

- Root (backend): `npm run typecheck` (backend + `tsc -p shared`, `scripts`, `e2e`), `npm run build` (`tsc`, `src/` → `dist/`), `npm start` (runs `dist/server.js`; needs `MONGODB_URI` and `JWT_SECRET`), `npm run dev` (`tsc --watch`), `npm run seed` (after a build: adds missing starter resources to `MONGODB_URI`; safe to rerun), `npm run token:dev -- <userId> [minutes]` (prints a dev token signed with this terminal's `JWT_SECRET`), `npm run lint:security` (backend ESLint with zero warnings allowed), `npm run audit:ci` (`npm audit --audit-level=high`; also in `client/`), `npx tsc -p tsconfig.test.json` (type-checks tests), `npm run format`.
- Tests: `npm test` runs everything and stops at the first failing suite: `npm run test:scripts`, then `npm run test:coverage` (Jest with coverage of all backend `src/`, failing below 81%), then `npm run test:e2e`. `npm run test:unit` is Jest alone, via `node --experimental-vm-modules`, which Jest needs to load the ESM-only `jose`; pass Jest arguments to it, not to `npm test`. No suite needs `MONGODB_URI` or `JWT_SECRET`. Client code is covered by E2E only and is not in the coverage figure.
- Containers (Lab 12): `docker compose up --build --detach --wait` runs the production image and its own MongoDB on http://localhost:8080 (needs `JWT_SECRET`). `render.yaml` deploys the image from `main` after CI passes. Steps: `docs/deployment.md`.
- Root `npm run lint` lints the backend only (`eslint.config.js`; ignores `client/`, which has its own config). `ts-node` is authorized but not installed.
- CI (`.github/workflows/ci.yml`): on pushes and PRs to `main`, on Node 24 / `ubuntu-26.04`: `backend` (`npm ci`, `npm run lint`, `npm run test:scripts`, `npm run test:unit -- --ci`), `client` (`npm ci`, `npm run lint`), `security` (`npm run audit:ci` at the root and in `client/`, `npm run lint:security`), and `full-test` (on `ubuntu-24.04`: typecheck, `npm test`, production image build). Only a failure of the `backend` job's Jest step on a same-repo PR triggers auto-heal, never coverage, E2E, or the image build. Auto-heal runs as four jobs (reproduce, repair, verify, publish); the job holding the API key runs no PR code (`docs/lab8-auto-heal.md`). `scripts/auto-heal/workflow.test.ts` checks this structure.
- E2E (Lab 9): `npm run test:e2e` (`npx playwright test`) runs `e2e/**/*.spec.ts` on Chromium, Firefox, and WebKit with one worker. Playwright starts both servers on 3000/5173 (`reuseExistingServer: false`, so stop dev servers first); the backend runs via `e2e/support/start-api.ts` against an in-memory `campushub_e2e` MongoDB on `127.0.0.1:27027`, always overriding `MONGODB_URI`. Reservation specs use the `db` fixture (`e2e/support/fixtures.ts`): it verifies the server is the E2E instance, empties it before each test, and seeds/checks data with the app's models; bookings themselves go through the UI. Shared settings live in `e2e/support/e2e-env.ts` (browser locale `en-US`, time zone `America/Los_Angeles`, and a random per-run JWT secret passed to the API server only). Specs sign in through the UI with tokens from `e2e/support/auth.ts`; the session is memory-only, so sign in again after a reload. Also run in CI (`full-test`), never with retries. Browsers: `npx playwright install chromium firefox webkit`. Known limitations (README): an intermittent WebKit-on-Windows click timeout in the conflict test (report it with its trace; don't mask it with retries, longer timeouts, or skips), and only one E2E run at a time.
- `scripts/auto-heal/` (Lab 8): TypeScript run directly by Node 24 type stripping (erasable syntax only, relative imports end in `.ts`), type-checked by `tsc -p scripts` (part of `npm run typecheck`), tested by `npm run test:scripts` (`node:test`). `policy.ts` decides which files a repair may touch (controllers, services, models; never middleware, routes, `app.ts`, `server.ts`, `seed.ts`, config, types, or `resourceLock.ts`) and forbids adding or changing suppression or inline-lint-config directives; don't loosen it.
- `client/`: `npm run typecheck`, `npm run lint`, `npm run build`, `npm run dev` (http://localhost:5173; needs the backend on 3000).

## Git

Commit or push only when asked; keep commits focused. PR and diff descriptions are concise and state (a) what was built and (b) how these rules were applied (layers touched; TypeScript-only, no `any`, and error handling honored).

## Context

- `.claude/settings.json` denies Claude's file-reading tools access to dependencies, build output, coverage, lockfiles, logs, source maps, and `*.tsbuildinfo`. Those rules block Read/Edit/Write, `@` mentions, and recognized shell file commands (`cat`, `head`, `tail`, `sed`) on those paths. Filtering of Grep/Glob results is best-effort only, and the rules do not stop commands that read files without naming them (`grep -r`, `npm`, `tsc`). Don't work around them; ask if a task really needs one of those files.
- Historical lab records (`docs/lab4-steering-log.md`, `docs/lab5-verification.md`) are background only: don't read them unless the task is about them.
