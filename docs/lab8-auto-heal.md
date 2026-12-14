# Lab 8: Auto-Healing CI

`.github/workflows/ci.yml` runs these jobs on pushes and pull requests to
`main` (auto-heal was split into four jobs in Lab 10, CH-15):

| Job                 | Runs when                           | Permissions / secrets                                      | What it does                                                                                                                                       |
| ------------------- | ----------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend`           | always                              | read                                                       | `npm ci`, lint, auto-heal script tests, Jest (`npm run test:unit -- --ci`). Saves Jest output as the `jest-results` artifact even when tests fail. |
| `client`            | always                              | read                                                       | `npm ci` and lint in `client/`.                                                                                                                    |
| `security`          | always                              | read                                                       | Lab 10: `npm run audit:ci` (root and client; fails on high or critical) and `npm run lint:security`. Never triggers auto-heal.                     |
| `full-test`         | always                              | read                                                       | Lab 12: typecheck, the aggregate `npm test` (script tests, Jest with coverage, Playwright), production image build. Never triggers auto-heal.      |
| `auto-heal`         | Jest failed on a same-repository PR | read; **no secrets**                                       | Re-runs Jest on the PR head commit (PR code) and uploads the log.                                                                                  |
| `auto-heal-repair`  | the failure reproduced              | read; **`ANTHROPIC_API_KEY` on one step**                  | One AI request using only base-branch tools. Runs **no PR code**. Checks the edits and packages the patch; its SHA-256 becomes a job output.       |
| `auto-heal-verify`  | a repair was applied                | read; **no secrets**                                       | Checks the patch hash, applies it, re-checks scope, then lint, typecheck, security lint, and Jest on the patched code.                             |
| `auto-heal-publish` | every verify check passed           | `contents: write`, `pull-requests: write`; no project code | Re-checks hash and scope, writes the PR text, pushes `fix/auto-heal-<run_id>`, and opens a PR into the original PR's branch.                       |

## When auto-heal runs

All of these must hold:

- The event is `pull_request` (never `pull_request_target`) and the PR branch
  is in this repository, not a fork.
- The `backend` job's Jest step failed. Its outcome is passed through the job
  output `test_outcome`. A failed install or lint skips Jest, so it does not
  trigger auto-heal, and the `client` job is never involved.
- The PR branch does not start with `fix/auto-heal-`, so repair PRs cannot
  start repair loops.
- Jest also fails on the exact PR head commit. CI tests the merge commit, so
  the job re-runs Jest on the head commit before making a paid request.

## What the repair may do

`scripts/auto-heal/repair.ts` makes one request to the Anthropic Messages API
per run, using the official SDK and one selected model. It sends the Jest log
from the head-commit run (not the merge-commit CI log), the PR diff, all of
`src/` (tests included, read-only), `shared/api.d.ts`, `docs/openapi.yaml`, and
`CLAUDE.md`. The answer is structured JSON with a diagnosis and whole-file
replacements. Nothing the model writes is executed as a command.

Edits are accepted only for existing, tracked application files under
`src/`: controllers, services, and models. At most three. Rejected
(names compared case-insensitively):

- tests (`__tests__/`, `*.test.ts`, `*.spec.ts`) and `src/test/`
- security controls (Lab 10, CH-16): `src/middleware/` (authentication,
  authorization, sanitization, rate limiting, headers, body parsing, errors),
  `src/routes/` (which middleware guards which route), `src/app.ts`,
  `src/server.ts`, `src/seed.ts`, `src/config/`, `src/types/`, and
  `src/services/resourceLock.ts`
- `.d.ts` files and every file outside `src/`: configuration, dependencies,
  workflows, docs, and scripts
- new, deleted, renamed, or type-changed files
- any added, changed, widened, or duplicated suppression or inline lint
  configuration (Lab 10, CH-14): `eslint-disable*`, `eslint-enable`,
  `/* eslint rule: … */`, `eslint-env`, `global(s)`, `exported`,
  `@ts-ignore`, `@ts-nocheck`, `@ts-expect-error`. Existing
  developer-approved suppression lines may be kept or removed.

If any edit breaks the policy, the whole answer is discarded. The rules live in
`scripts/auto-heal/policy.ts` and are tested by `npm run test:scripts`.
`check-changes.ts` applies the same path and content checks again in the
repair job (before packaging), the verify job (before any project code runs),
and the publish job (after the patch is applied).

The repair scripts are checked out from the PR's base commit, and their
dependencies (including the Anthropic SDK) are installed from the base
lockfile with `--ignore-scripts`. A PR cannot change the code or packages
that hold the API key or enforce the policy.

**Isolation (Lab 10, CH-15).** The API key exists only in
`auto-heal-repair`, on a fresh runner that executes no PR code. Without
`npm ci`, npm scripts, or tests in the PR tree, nothing the PR controls can
plant environment variables (`GITHUB_ENV`, `GITHUB_PATH`, `NODE_OPTIONS`)
or binaries before the key is used. The PR tree (`pr/`) and the tools
(`tools/`) are separate directories. Jobs exchange only artifacts. The
patch is packaged before any code runs, and its SHA-256 is checked before
verification and before publishing. Lint, typecheck, security lint, and Jest
run the patched code without the key or a Git token.

**Logging (Lab 10, CH-17).** Model text (diagnosis, PR title) and file names
from a patch are printed inside `::stop-commands::<random token>`, so the
runner cannot interpret them as workflow commands. Data in `::error::`
annotations is escaped.

**Remaining limits.** These workflow changes were validated by
`scripts/auto-heal/workflow.test.ts` and a local dry-run simulation, not yet
on GitHub-hosted runners. Under `pull_request`, a same-repository PR can
still edit the workflow file itself. Policy changes take effect for PRs whose
base branch already contains them, because the tools are checked out from
the base.

## Publishing

A repair is published only if lint, typecheck, security lint, and Jest all
pass and an allowed `src/` diff exists. The publish job runs no project code. It first aborts if
the original PR is closed or its head has moved past the tested failing SHA.
Otherwise it applies the verified patch, commits it to
`fix/auto-heal-<run_id>`, and opens a PR whose base is the original PR's
branch, never `main`.

Re-running the workflow run keeps the same `run_id`, so it reuses the branch and
PR. A new commit is added on top of the existing branch tip (a fast-forward,
never a force push), and the PR body is updated. An identical repair is a
no-op.

The PR body lists the original PR, the failing SHA, the workflow run, the
model's diagnosis, and the actual verification results. Its human-review
section starts as **Pending**.

PRs opened with `GITHUB_TOKEN` do not trigger workflow runs. That is why
verification runs before the PR is opened.

## Setup

1. **Secret:** go to Settings → Secrets and variables → Actions → New
   repository secret and add `ANTHROPIC_API_KEY`. The scripts never print it.
2. **Allow PR creation:** go to Settings → Actions → General → Workflow
   permissions and enable "Allow GitHub Actions to create and approve pull
   requests". Leave the default token permission as read-only; the publish job
   requests write access for itself. Without this setting, the publish job
   pushes the branch and then fails with a pointer to this setting.
3. **Optional variables** (Settings → Secrets and variables → Actions →
   Variables):
   - `AUTO_HEAL_MODEL` (default `claude-opus-5-5`)
   - `AUTO_HEAL_EFFORT` (`low` | `medium` | `high` | `xhigh` | `max`, default
     `high`)

   Only the selected model is used. There is no fallback model: if it declines
   or finds no safe fix, the run ends without a repair.

## Local checks (no API calls)

```sh
npm run test:scripts   # policy, text, workflow-structure, and suppression tests (node:test)
npm run typecheck      # includes tsc -p scripts
npm run lint           # includes scripts/
```

`repair.ts` also accepts `AUTO_HEAL_DRY_RUN_RESPONSE=<file.json>`, a canned
answer in the response schema. With it, the script builds the real prompt
(saved as `OUT_DIR/prompt.md`) and applies the policy without calling the API.
This mode is for local simulation only; the workflow never sets it.

The runner image is pinned to `ubuntu-26.04`, the image used by the first
passing run (Part 1).
