# CampusHub

[![CI](https://github.com/Haridhar-Pulivarthy/campushub-backend/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Haridhar-Pulivarthy/campushub-backend/actions/workflows/ci.yml)

CampusHub lets students browse campus rooms, equipment, and labs, reserve a time
slot, and manage their own bookings. Its core promise is that two people never
hold the same resource at the same time. It was built for CS 5500 with an AI
coding agent working under the rules in [`CLAUDE.md`](CLAUDE.md).

**At a glance**

- **Stack:** Express 5, Mongoose 9, and MongoDB; React 19 and Vite; TypeScript
  throughout.
- **Shape:** one container serves both the web app and the API.
- **Security:** every reservation request needs a signed token, and students can
  only see and cancel their own bookings.
- **Quality gate:** one command, `npm test`, runs every suite. The same command
  runs in CI on each pull request.

| Production status | Value                                                       |
| ----------------- | ----------------------------------------------------------- |
| Live URL          | <https://campushub-omcq.onrender.com> (API under `/api/v1`) |
| Production checks | Passed on 2026-12-18 ([results](#production-verification))  |

**New here?** Run it with [Docker Compose](#run-with-docker-compose), or set up
[local development](#develop-locally). Then read `CLAUDE.md` before changing
code.

## Architecture

```mermaid
flowchart LR
    Browser["Browser<br/>React single-page app"]
    Dev["Authorized developer<br/>signs a demo token"]

    subgraph Render["Render: one free web service"]
        Proxy["Render proxies (three hops)<br/>HTTPS"]
        subgraph Container["One container, one Node.js process"]
            MW["Middleware<br/>headers, rate limits, authentication, sanitizing"]
            SPA["Compiled React client<br/>served at /"]
            API["API at /api/v1<br/>Routes → Controllers → Services → Models"]
            Lock["In-memory booking lock<br/>one per resource"]
        end
    end

    Atlas[("MongoDB Atlas<br/>free cluster")]

    Dev -. "token, shared privately" .-> Browser
    Browser -->|"page and API calls, same origin"| Proxy
    Proxy --> MW
    MW --> SPA
    MW --> API
    API --> Lock
    API -->|"Mongoose"| Atlas
```

This is the production deployment. Docker Compose runs the same image with a
local MongoDB container instead of Atlas and no proxy. In development, Vite
serves the client and forwards `/api` to the backend.

- **Layers:** Route → Controller → Service → Model, with imports only going
  down. `src/middleware/errorHandler.ts` is the only place errors become
  responses.
- **Shared types:** `shared/api.d.ts` defines the API types once for both sides.
- **Booking safety:** the availability check, overlap check, and insert run
  inside a lock for that resource.

## Repository structure

| Path                                              | Contents                                                                                 |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `src/`                                            | Backend: `routes/`, `controllers/`, `services/`, `models/`, `middleware/`, `config/`     |
| `src/server.ts`, `src/seed.ts`                    | The two entry points: HTTP server and seed command                                       |
| `client/`                                         | React client with its own `package.json`; data and form logic lives in `src/hooks/`      |
| `shared/`                                         | API type declarations used by both sides                                                 |
| `e2e/`                                            | Playwright tests and their Gherkin scenarios                                             |
| `scripts/`                                        | Development token signer and the auto-heal tooling                                       |
| `.github/workflows/ci.yml`                        | CI and auto-heal                                                                         |
| `Dockerfile`, `docker-compose.yml`, `render.yaml` | Production image, local stack, and Render service definition                             |
| `docs/`                                           | API contract, deployment guide, security audit, and lab records ([list](#documentation)) |

## Run with Docker Compose

Needs Docker Desktop. Node.js 24 is also needed to generate the secret and sign
a token, and `npm install` must have been run once. Commands are for PowerShell.

```powershell
$env:JWT_SECRET = node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
docker compose up --build --detach --wait      # http://localhost:8080
docker compose exec app node dist/seed.js      # adds four starter resources
npm run --silent token:dev -- demo-student | Set-Clipboard
```

Open http://localhost:8080, paste into **Access token**, and choose **Sign in**.

`docker compose down` stops the stack and keeps the bookings. Adding `--volumes`
deletes them. Keep the same `JWT_SECRET` between runs, or existing tokens stop
working.

## Develop locally

Needs Node.js 24 (developed with 24.19.0) and Docker for MongoDB.

```powershell
# Once, from the repository root
npm install
npm install --prefix client
docker run -d --name campushub-mongo -p 27017:27017 mongo:8
```

```powershell
# Terminal 1: database and backend on http://localhost:3000/api/v1
docker start campushub-mongo
$env:MONGODB_URI = "mongodb://localhost:27017/campushub"
$env:JWT_SECRET = node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
npm run build
npm run seed                                   # first time only
npm run --silent token:dev -- student-001 | Set-Clipboard
npm start
```

```powershell
# Terminal 2: client on http://localhost:5173
npm run dev --prefix client
```

After changing backend code, stop the server, then run `npm run build` and
`npm start` again.

## Configuration

Settings are read from environment variables. [`.env.example`](.env.example)
lists them all. Docker Compose reads a `.env` file; `npm start`, `npm run seed`,
and `npm run token:dev` read only the terminal's environment.

| Variable                                   | Needed     | Default | Purpose                                                          |
| ------------------------------------------ | ---------- | ------- | ---------------------------------------------------------------- |
| `MONGODB_URI`                              | Yes        | none    | Database connection string. Secret in production                 |
| `JWT_SECRET`                               | Yes        | none    | Signs and checks tokens; at least 32 random bytes. Always secret |
| `PORT`                                     | No         | 3000    | HTTP port. Render sets it                                        |
| `TRUST_PROXY_HOPS`                         | Production | 0       | Exact number of proxies in front of the app                      |
| `FRONTEND_DIR`                             | No         | none    | Compiled client to serve. Set by the Docker image                |
| `RESERVATION_MAX_DURATION_MINUTES`         | No         | 480     | Longest booking                                                  |
| `RESERVATION_MAX_ADVANCE_DAYS`             | No         | 90      | How far ahead a booking may start                                |
| `RATE_LIMIT_API_PER_MINUTE`                | No         | 300     | Requests per client address                                      |
| `RATE_LIMIT_RESERVATION_WRITES_PER_MINUTE` | No         | 30      | Bookings and cancellations per user                              |
| `APP_PORT`                                 | No         | 8080    | Docker Compose only: port on your computer                       |

The server refuses to start without `MONGODB_URI` or with a missing or weak
`JWT_SECRET`. Never commit either one or put it in a `VITE_` variable.

## Seed data and demonstration tokens

**Resources.** `npm run seed` (after a build) adds four starter resources to the
database in `MONGODB_URI`. It can be run again safely: it adds only what is
missing and never changes or deletes anything.

**Users.** CampusHub stores no accounts and has no login page. A user is the
name inside a signed token. Anyone with access to the deployment's `JWT_SECRET`
can sign one:

```powershell
npm run --silent token:dev -- student-001        # valid for 8 hours
npm run --silent token:dev -- student-002 30     # valid for 30 minutes; at most 720
```

A token is a credential: share it privately and never commit it. The app keeps
it in memory only, so reloading the page signs you out. The production steps,
including how to keep secrets out of a recording, are in
[`docs/deployment.md`](docs/deployment.md).

## API

Base path `/api/v1`. Full contract: [`docs/openapi.yaml`](docs/openapi.yaml).

| Method | Path                         | Access          | Purpose                                           |
| ------ | ---------------------------- | --------------- | ------------------------------------------------- |
| GET    | `/health`                    | Public          | Liveness check                                    |
| GET    | `/resources`                 | Public          | List resources; optional `type` and `isAvailable` |
| POST   | `/reservations`              | Signed in       | Book a slot for the caller                        |
| GET    | `/reservations/user/:userId` | Own ID only     | The caller's active bookings                      |
| PATCH  | `/reservations/:id/cancel`   | Booking's owner | Cancel a booking                                  |

Protected requests send `Authorization: Bearer <token>`. The booking's owner
always comes from the token, never from the request.

| Status    | Meaning                                         |
| --------- | ----------------------------------------------- |
| 400       | Invalid input or booking rule broken            |
| 401 / 403 | No valid token / not your data                  |
| 404       | Unknown reservation or path                     |
| 409       | The slot is already booked                      |
| 413 / 415 | Body over 100 kB / compressed or not UTF-8      |
| 429       | Too many requests; see the `Retry-After` header |

## Testing

`npm test` runs all three suites in order and stops at the first failure. It
needs the Playwright browsers and free ports 3000, 5173, and 27027.

```powershell
npx playwright install chromium firefox webkit   # once, about 500 MB
npm test
```

| Command                 | Runs                                                        |
| ----------------------- | ----------------------------------------------------------- |
| `npm run test:scripts`  | Auto-heal policy and workflow tests                         |
| `npm run test:unit`     | Jest and Supertest against an in-memory MongoDB             |
| `npm run test:coverage` | The same with coverage; fails below 81%                     |
| `npm run test:e2e`      | Playwright in Chromium, Firefox, and WebKit                 |
| `npm run typecheck`     | Types for the backend, shared types, scripts, and E2E tests |
| `npm run lint`          | Backend lint; `npm run lint:security` allows no warnings    |
| `npm run audit:ci`      | Dependency audit; fails on high or critical                 |

The client has its own `typecheck`, `lint`, `build`, and `audit:ci`; run them in
`client/`.

No suite uses your development database or needs `MONGODB_URI` or `JWT_SECRET`.
Playwright starts its own servers and an in-memory database, and refuses to
reuse servers that are already running. To run one browser, use
`npx playwright test --project=firefox`. To open the last report, use
`npx playwright show-report`.

### Latest results

Version `9e2e0cd` on `main`, 2026-12-14. The local run covered the same code
before it was committed.

| Check                | Local (Windows, Node 24.19.0)                    | Hosted ([run 49395914227][ci-run]) |
| -------------------- | ------------------------------------------------ | ---------------------------------- |
| Script tests         | 30 passed                                        | 30 passed                          |
| Jest                 | 182 passed, 11 suites                            | 182 passed, 11 suites              |
| Playwright           | 18 passed (6 tests × 3 browsers)                 | 18 passed                          |
| Coverage: statements | 86.83%                                           | 86.83%                             |
| Coverage: branches   | 89.16%                                           | 89.16%                             |
| Coverage: functions  | 83.33%                                           | 83.33%                             |
| Coverage: lines      | 86.92%                                           | 86.92%                             |
| Lint, types, audit   | Passed                                           | Passed                             |
| Production image     | Built; 17 checks passed on the running container | Built                              |

[ci-run]: https://github.com/Haridhar-Pulivarthy/campushub-backend/actions/runs/49395914227

**Coverage measures backend code only** (all of `src/`). Frontend behavior is
verified by the Playwright tests and has no coverage figure.

## CI/CD and auto-healing

[`ci.yml`](.github/workflows/ci.yml) runs on every push and pull request to
`main`:

| Job         | Checks                                                   |
| ----------- | -------------------------------------------------------- |
| `backend`   | Lint, script tests, Jest                                 |
| `client`    | Lint                                                     |
| `security`  | Dependency audits and security lint                      |
| `full-test` | Types, the full `npm test`, and a production image build |

**Auto-heal.** When Jest fails in the `backend` job of a pull request from this
repository, four extra jobs reproduce the failure, ask an AI model for one fix,
verify it, and open a repair pull request into the failing branch. A person must
review it.

- It may edit at most three existing controller, service, or model files. It may
  never edit tests, security code, configuration, or dependencies.
- The job that holds the API key runs no code from the pull request.
- Coverage, Playwright, and image failures never trigger it.
- It repaired a planted bug on GitHub in Lab 8. The jobs were restructured in
  Lab 10, and no repair has run on GitHub since.

Setup and details: [`docs/lab8-auto-heal.md`](docs/lab8-auto-heal.md).

`main` has no branch protection, so GitHub does not enforce these checks before
a merge.

## Deployment

`render.yaml` defines one free Render web service that builds the `Dockerfile`
from `main` after the checks pass. Data is stored in a free MongoDB Atlas
cluster. Follow [`docs/deployment.md`](docs/deployment.md) for setup, seeding,
the demonstration token, and verification. Secrets are entered or generated in
Render and are never stored in this repository.

### Production verification

Checked against <https://campushub-omcq.onrender.com> on 2026-12-18, through
the API with a 30-minute `demo-student` token. Full results:
[`docs/deployment.md`](docs/deployment.md#verified-results).

| Check                                                            | Result                                     |
| ---------------------------------------------------------------- | ------------------------------------------ |
| Page and `/api/v1/health` load without signing in                | Pass (200)                                 |
| Reservation routes reject missing and altered tokens             | Pass (401)                                 |
| Another user's bookings are refused                              | Pass (403)                                 |
| Book, see it listed, get a 409 for the same slot, cancel         | Pass (201, listed, 409, 200)               |
| Bookings survive a restart                                       | Pass                                       |
| Rate limit applies; invented forwarded addresses do not reset it | Pass (429 per address and per user)        |
| `TRUST_PROXY_HOPS` matches Render's real proxy count             | Pass at 3. The first value, 1, was too low |

With `TRUST_PROXY_HOPS` at 1 or 2 the app saw a proxy's address instead of the
client's, so visitors shared rate-limit budgets. `render.yaml` now sets 3. At
that value a second network has its own budget: while one computer was held at
429 for 90 seconds, a phone on mobile data still got 200.

## Troubleshooting

| Symptom                                              | Cause and fix                                                                                                                            |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Backend exits with `MissingEnvError`                 | `MONGODB_URI` or `JWT_SECRET` is not set in that terminal. Variables do not carry over between terminals                                 |
| Backend exits with `InvalidJwtSecretError`           | The secret is shorter than 32 bytes or too repetitive. Generate a new one                                                                |
| Backend exits with `EADDRINUSE`                      | Another program is using the port. Stop it or set `PORT`. The Vite proxy always expects port 3000                                        |
| The app shows a connection error with a Retry button | The backend is not running or not reachable. Start it, then choose Retry                                                                 |
| The resource list is empty                           | The database has not been seeded. Run `npm run seed`                                                                                     |
| The app returns to the sign-in form                  | The page was reloaded, the token expired, or the backend started with a different `JWT_SECRET`. Sign a new token with the current secret |
| Unexpected 429 responses in development              | All browsers share one address behind the Vite proxy. Wait a minute or raise `RATE_LIMIT_API_PER_MINUTE`                                 |
| Playwright reports that a port is already used       | Stop the development servers on 3000 and 5173, and anything on 27027                                                                     |
| Playwright says a browser executable does not exist  | Run `npx playwright install chromium firefox webkit`                                                                                     |
| A Playwright test fails                              | Open `npx playwright show-report`. Traces of failed tests are in `test-results/`                                                         |

To check the development proxy without a browser, run
`curl.exe -i "http://localhost:5173/api/v1/resources?type=ROOM"` while both
servers are running. It should return 200.

## Known limitations

- **One instance only.** The booking lock and rate limits live in memory. With
  two instances, two simultaneous requests could both book a slot. This could
  also happen briefly while Render replaces the old version during a deploy.
- **Manual sign-in.** There is no identity provider or login page. Tokens are
  signed by hand and last at most 12 hours. Changing `JWT_SECRET` cancels all of
  them.
- **Cold starts.** Render's free service sleeps after 15 idle minutes and takes
  about a minute to wake. Atlas pauses a free cluster after 30 idle days.
- **Backend-only coverage.** See [Latest results](#latest-results).
- **Development dependencies.** `npm audit` reports 18 moderate issues in Jest's
  dependencies. The only fix is downgrading Jest. Production dependencies have
  none.
- **WebKit on Windows.** In November the WebKit conflict test timed out in 2 of
  28 runs, when a click never reached the page. The cause is not established.
  If it recurs, keep the trace and report it; do not add retries or longer
  timeouts.
- **One Playwright run at a time.** Its test database uses a fixed port and
  folder. Once, on 2026-11-24, that database was slow to start and the run
  stopped; running it again worked.

## Documentation

| Document                                                                                                           | Contents                                           |
| ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| [`CLAUDE.md`](CLAUDE.md)                                                                                           | Rules for contributors and AI agents               |
| [`docs/deployment.md`](docs/deployment.md)                                                                         | Render and Atlas setup, demo token, recording tips |
| [`docs/openapi.yaml`](docs/openapi.yaml)                                                                           | API contract                                       |
| [`docs/security-audit.md`](docs/security-audit.md)                                                                 | Threat model, findings, and remaining risks        |
| [`docs/security-scan-results.md`](docs/security-scan-results.md)                                                   | Dependency and static scan results                 |
| [`docs/prompt-trajectory-report.md`](docs/prompt-trajectory-report.md)                                             | How the agent's instructions evolved               |
| [`docs/lab8-auto-heal.md`](docs/lab8-auto-heal.md)                                                                 | Auto-heal design and setup                         |
| [`docs/lab7-testing.md`](docs/lab7-testing.md)                                                                     | Backend testing record                             |
| [`docs/lab6-refactoring.md`](docs/lab6-refactoring.md)                                                             | Refactoring record                                 |
| [`docs/lab5-verification.md`](docs/lab5-verification.md), [`docs/lab4-steering-log.md`](docs/lab4-steering-log.md) | Earlier records                                    |
