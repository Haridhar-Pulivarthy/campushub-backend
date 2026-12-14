# CampusHub

Campus resource reservation system for CS 5500. This repository holds both
parts of the app:

| Path      | What                                                                                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/`    | Backend — Express 5 + Mongoose 9 (TypeScript), port 3000; domain errors in `services/errors.ts`, one error handler in `middleware/errorHandler.ts`                        |
| `client/` | Frontend — React 19 + TypeScript + Vite, port 5173; data and form logic in `src/hooks/` (`useResources`, `useCreateReservation`, `useUserReservations`, `useBookingForm`) |
| `shared/` | API types used by both backend and client (`api.d.ts`, declarations only)                                                                                                 |
| `docs/`   | OpenAPI contract (`openapi.yaml`), deployment guide, security audit and scan results, steering, verification, and refactoring records                                     |

Project rules for contributors (and AI assistants) are in `CLAUDE.md`.

## Prerequisites

- **Node.js 24** (developed with 24.19.0 / npm 12)
- **Docker Desktop**, for the MongoDB 8 container
- Windows PowerShell (commands below); other shells work with equivalent syntax

## First-time setup

```powershell
# From the repository root
npm install
cd client
npm install
cd ..

# Create the MongoDB container (skip if campushub-mongo already exists)
docker run -d --name campushub-mongo -p 27017:27017 mongo:8
```

A new database has no resources to book. Add the starter set once the
container is running; rerunning it adds only what is missing and changes
nothing else:

```powershell
$env:MONGODB_URI = "mongodb://localhost:27017/campushub"
npm run build; if ($?) { npm run seed }
```

## Running with Docker

The production image (Express serving the compiled client and the API) with
its own MongoDB, on http://localhost:8080:

```powershell
$env:JWT_SECRET = node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
docker compose up --build --detach --wait
docker compose exec app node dist/seed.js
npm run --silent token:dev -- demo-student      # paste into the sign-in form
```

Cloud deployment (Render and MongoDB Atlas) is described in
[`docs/deployment.md`](docs/deployment.md). All settings are listed in
`.env.example`.

## Running locally for development

Use two terminals.

```powershell
# Terminal 1 — database + backend (repository root)
docker start campushub-mongo
$env:MONGODB_URI = "mongodb://localhost:27017/campushub"
# Signing secret for development tokens: random, at least 32 bytes, never
# committed. Generate a new one per terminal session (or keep it in your own
# git-ignored .env); tokens minted with an old secret stop working.
$env:JWT_SECRET = node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
npm run build; if ($?) { npm start }      # http://localhost:3000/api/v1
```

```powershell
# Terminal 2 — frontend
cd client
npm run dev                                # open http://localhost:5173
```

`MONGODB_URI` and `JWT_SECRET` are required; the backend exits with
`MissingEnvError` if either is not set in that terminal, and with
`InvalidJwtSecretError` if the secret is shorter than 32 bytes or too
repetitive. Optional: `RESERVATION_MAX_DURATION_MINUTES` (default 480) and
`RESERVATION_MAX_ADVANCE_DAYS` (default 90) change the booking limits, and
`RATE_LIMIT_API_PER_MINUTE` (default 300 per client IP) and
`RATE_LIMIT_RESERVATION_WRITES_PER_MINUTE` (default 30 per user) change the
rate limits. In development every browser reaches the API through the Vite
proxy, so all of them share one IP budget.

### How the frontend reaches the backend

The client calls the relative path `/api/v1/...`. In development, the Vite dev
server proxies every `/api` request to `http://localhost:3000`
(`client/vite.config.ts`), so the browser only talks to `localhost:5173` and
the backend needs no CORS configuration. The backend must be running for the
UI to load data; if it is not, the UI shows a connection error with a Retry
button. In production Express serves the compiled client itself, so the page
and the API also share one origin.

### Signing in (development)

Reservation endpoints require a bearer JWT. There is no login page or token
endpoint and no production identity provider yet; for development you mint a
token yourself with the backend's secret:

```powershell
# Terminal 3 — repository root, same $env:JWT_SECRET as Terminal 1
$env:JWT_SECRET = "<the value from Terminal 1>"
npm run --silent token:dev -- student-001        # prints a token valid 8 h
npm run --silent token:dev -- student-002 30     # another student, 30 min
```

Open http://localhost:5173, paste the token into **Access token**, and select
**Sign in**. The token is kept only in that tab's memory: reloading the page
or selecting **Sign out** clears it, and the app returns to the sign-in form
(with an explanation) if the server rejects the token. Never commit or share
tokens; they are credentials.

Manual check of the security behavior:

1. Sign in as `student-001`, book a resource, and see it in My Bookings
   with status Pending (the form has no user or status field).
2. Cancel it from My Bookings.
3. Book again, sign out, and sign in as `student-002`: My Bookings is
   empty; `student-001`'s booking is not visible or cancellable.
4. Optional, from PowerShell (`$t` is a `student-002` token):
   `Invoke-RestMethod http://localhost:3000/api/v1/reservations/user/student-001 -Headers @{ Authorization = "Bearer $t" }`
   fails with 403, and the same call without the header fails with 401.
5. Restart the backend with a new `JWT_SECRET`: the open tab's next
   reservation request is rejected and the app asks you to sign in again.

## API

Base URL `http://localhost:3000/api/v1`; full contract in `docs/openapi.yaml`.

| Method | Path                         | Auth                | Purpose                                                       |
| ------ | ---------------------------- | ------------------- | ------------------------------------------------------------- |
| GET    | `/health`                    | Public              | Liveness check                                                |
| GET    | `/resources?type=`           | Public              | List resources (`ROOM`, `EQUIPMENT`, `LAB`)                   |
| POST   | `/reservations`              | Bearer              | Create a PENDING reservation for the caller (409 on conflict) |
| GET    | `/reservations/user/:userId` | Bearer, own id only | The caller's non-cancelled reservations                       |
| PATCH  | `/reservations/:id/cancel`   | Bearer, owner only  | Cancel one of the caller's reservations (idempotent)          |

Missing or invalid tokens get 401; another user's data gets 403; too many
requests get 429 (with `Retry-After` and `RateLimit` headers). Request bodies
must be uncompressed UTF-8 JSON of at most 100 kB (otherwise 415 or 413).
Simultaneous bookings of the same resource are serialized, so exactly one
wins and the rest get 409 (single backend process only). See
`docs/security-audit.md` for the security model and its limitations, and
`docs/security-scan-results.md` for scan results.

## Verification

Automated checks:

```powershell
# Backend (repository root); typecheck also checks shared/api.d.ts
npm run typecheck
npm run lint
npm run build
npm test                 # everything below, in order; stops at a failure
npm run test:scripts     # auto-heal policy, workflow, and suppression tests
npm run test:coverage    # Jest + Supertest (in-memory MongoDB) with coverage
npm run test:e2e         # Playwright (see below)
npm run test:unit        # Jest alone, without coverage

# Security scans (also run by the CI `security` job)
npm run lint:security    # eslint-plugin-security, zero warnings allowed
npm run audit:ci         # npm audit, fails on high or critical

# Frontend
cd client
npm run typecheck
npm run lint
npm run build
npm run audit:ci
```

`npm test` needs the Playwright browsers and free ports (next section).
Coverage is measured over all backend code in `src/` and must stay above 80%.
The figure covers the backend only; frontend behavior is verified through
the Playwright tests in three browsers.

`npm audit` at the root still reports 18 moderate advisories in Jest's
development dependencies; the only fix is a forced Jest downgrade, so they
are deferred (see `docs/security-scan-results.md`).

### End-to-end tests (Playwright)

```powershell
# One-time: download the browsers (about 500 MB)
npx playwright install chromium firefox webkit

# Stop any dev servers on 3000/5173 first, then:
npm run test:e2e                           # all browsers; same as: npx playwright test
npx playwright test --project=firefox      # one browser (chromium | firefox | webkit)
npx playwright show-report                 # open the last HTML report
npx playwright test --ui                   # interactive UI mode
```

- **Servers:** Playwright builds and starts the backend on 3000 and the Vite
  dev server on 5173, runs `e2e/**/*.spec.ts` with one worker, then stops
  both. If either port is busy the run fails rather than reuse that server.
- **Database:** the backend runs through `e2e/support/start-api.ts` against an
  in-memory MongoDB, `campushub_e2e`, on `127.0.0.1:27027` (must be free; the
  launcher refuses to start otherwise). Any `MONGODB_URI` in the shell is
  ignored, so the development database and Docker are never used.
- **Fixtures:** `e2e/reservation.spec.ts` implements
  `e2e/scenarios/reservation.feature` (each Gherkin step is a `test.step`).
  Its `db` fixture (`e2e/support/fixtures.ts`) connects only after confirming
  that the server is the E2E instance (host, port, database name, and data
  directory), empties the reservations and resources before every test
  (each browser, repeat, and retry), and seeds that scenario's data. Bookings
  themselves always go through the browser.
- **Authentication:** `playwright.config.ts` generates a random JWT secret
  for each run and passes it only to the API server. Specs mint tokens with
  it (`e2e/support/auth.ts`) and sign in through the UI; nothing is
  committed and the Vite server never sees the secret.
- **Locale and time zone:** browsers run in `en-US` / `America/Los_Angeles`,
  and booking times are always "tomorrow" in that zone, so results do not
  depend on the host's time zone or the date.
- **Output:** `test-results/` (traces kept for failed tests) and
  `playwright-report/`, both git-ignored.

Known limitations:

- **WebKit on Windows:** during repeated runs the WebKit conflict test timed
  out twice in 28 executions (2026-11). Both times `locator.click` on "Book
  resource" stalled at "scrolling into view if needed" after the button was
  visible, enabled, and stable, and no `POST /api/v1/reservations` reached
  the app. This points at the WebKit driver rather than CampusHub, but the
  root cause has not been established. The test is left unchanged (no
  retries, longer timeouts, or skips); rerun and inspect the trace if it
  recurs.
- **Slow mongod start:** once (2026-11-24) the run aborted before any test
  with `GenericMMSError: Instance failed to start within 10000ms`; mongod
  normally starts in about a second, and the next run passed. If it recurs,
  rerun and check what else is loading the machine.
- **One run at a time:** mongod uses the fixed directory
  `%TEMP%\campushub-e2e-mongo`, wiped at the start of each run. Windows
  force-stops the launcher, so one run's files (about 160 MB) remain until
  the next run. Do not start two E2E runs at once: on Windows the second
  fails on the busy ports; on macOS/Linux it could wipe the first run's data
  directory before failing.

Proxy smoke test, with both servers running (read-only):

```powershell
curl.exe -i "http://localhost:5173/api/v1/resources?type=ROOM"
curl.exe -i "http://localhost:5173/api/v1/reservations/user/student-001"
```

Manual browser checks: load the directory and switch type filters; submit the
form empty and with the end before the start; book a slot and confirm it
appears in My Bookings with the correct local times; book the same slot again
and confirm the 409 conflict message; cancel and confirm the list refreshes;
stop the backend and confirm the error and Retry recovery.

Lab 5 results — which checks were automated and which were manual — are
recorded in `docs/lab5-verification.md`. Lab 6 context optimization,
refactoring, and verification are recorded in
[`docs/lab6-refactoring.md`](docs/lab6-refactoring.md).

`npm run lint` at the repository root lints the backend (`eslint.config.js`);
`client/` is linted separately from `client/`. GitHub Actions
(`.github/workflows/ci.yml`) runs both lints, the security scans, the Jest
suite, the full `npm test`, and a production image build on pushes and pull
requests to `main`. When the Jest job fails on a same-repository PR, an auto-heal
job attempts one verified AI repair and opens a PR into that PR's branch; setup
(the `ANTHROPIC_API_KEY` secret and a repository setting) is in
[`docs/lab8-auto-heal.md`](docs/lab8-auto-heal.md).
