# Prompt Trajectory Report (Lab 12, Part 2)

How the instructions given to the coding agent (Claude Code) changed from
Lab 1 to Lab 12, what failed, who corrected it, and what evidence exists.

## 1. Evidence and method

| Source                                                                      | Used for                                             |
| --------------------------------------------------------------------------- | ---------------------------------------------------- |
| Git history of `CLAUDE.md` (10 commits, `8fc6927` to `2461f9d`)             | What the rules said at each lab                      |
| Lab records in `docs/`                                                      | Results recorded at the time                         |
| GitHub pull requests and Actions runs                                       | What really ran on hosted runners                    |
| Claude Code session transcripts on the developer's computer (Labs 1–10, 12) | Exact prompts, agent replies, and approval decisions |

Quoted prompts are verbatim excerpts from those transcripts. The transcripts
are not in the repository, so readers cannot check the quotes from Git alone
(see section 7). Session dates are in Pacific time.

Two labels separate who corrected what:

- **[Human]** The student changed the direction, rejected a result, or made a
  decision.
- **[Agent]** The agent found and fixed the problem without a corrective
  prompt.

Many prompts are long, structured task descriptions that were pasted into the
session. The transcripts do not show how they were drafted. The quotes were
checked for credentials, personal information, and local file paths before
publication.

## 2. Evolution of the context file

### 2.1 Origin

The first version came from `/init`. The student then asked for a revision
(2026-09-21):

> The course requires the context file to explicitly enforce constraints
> across the following four categories: 1. Tech Stack & Libraries […] 2. Architectural Boundaries […] 3. Coding Standards & Safety […] 4. Git &
> Commit Formatting […]

The prompt ended by asking the agent to check the result "against every
requirement above and tell me whether each one is represented." The result was
committed as `8fc6927`. The raw `/init` output was never committed.

### 2.2 Size

| Commit    | Lab | Lines | Bytes (LF) | Main change                                              |
| --------- | --- | ----- | ---------- | -------------------------------------------------------- |
| `8fc6927` | 1   | 76    | 6,429      | Four course categories                                   |
| `9402569` | 3   | 76    | 6,771      | Controllers format their own 500 responses               |
| `0da3247` | 5   | 99    | 10,855     | React client rules                                       |
| `a3738d2` | 6   | 71    | 7,685      | Rewrite; shared types, central errors, hooks             |
| `782a86f` | 7   | 71    | 7,915      | Jest and in-memory MongoDB                               |
| `3c71bf5` | 8   | 72    | 8,133      | CI and backend lint                                      |
| `10e744e` | 8   | 73    | 8,623      | Auto-heal and its policy                                 |
| `84c0cb1` | 9   | 74    | 9,754      | Playwright                                               |
| `8f28820` | 10  | 87    | 15,339     | Security section                                         |
| `2461f9d` | 12  | 91    | 17,329     | Containers, proxy trust, full `npm test`, coverage floor |

The file is now larger than it was before the Lab 6 cleanup. The growth is new
rules, mostly security, rather than repetition, but it is loaded in every
session and a second cleanup would be reasonable.

### 2.3 Constraints: Lab 1 compared with the final version

| Area              | Lab 1 (`8fc6927`)                                                                        | Final (`2461f9d`)                                                                                                                                                       | Changed in     |
| ----------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| Architecture      | "strict 3-tier separation": Route → Controller → Service → Model, one-way imports        | The same layers and direction, plus a middleware layer for cross-cutting HTTP concerns and two named entry points                                                       | Labs 6, 10, 12 |
| Dependencies      | Runtime: `express`, `mongoose`. "Nothing else." New packages need approval               | Same approval rule. Approved since: the React/Vite set, test tools, `@anthropic-ai/sdk` (one script), `jose`, `helmet`, `express-rate-limit`                            | Labs 5, 7–10   |
| API types         | None                                                                                     | One declaration file, `shared/api.d.ts`, for both sides; runtime guards and Mongoose types stay separate. Lab 5 had required a hand-copied client mirror                | Labs 5, 6      |
| Error handling    | Controllers forward errors with `next(err)`                                              | One `errorHandler.ts`, coded domain errors, no `try/catch` in controllers. Lab 3 had temporarily required the opposite (section 3.3)                                    | Labs 3, 6, 10  |
| Context exclusion | None                                                                                     | 13 read-deny rules in `.claude/settings.json`; old lab records excluded by guidance, with the limits of both stated                                                     | Lab 6          |
| Testing           | No test framework; adding one needs approval                                             | `npm test` runs script tests, Jest with an 81% backend coverage floor, and Playwright in three browsers; isolated databases; no retries or stubbed authentication       | Labs 7, 9, 12  |
| Security          | None beyond error handling                                                               | Verified JWT identity, ownership checks, fixed error precedence, rate limits, booking lock, secret handling, zero-warning security lint, protected files for AI repairs | Labs 8, 10     |
| Deployment        | None                                                                                     | Secrets only at run time, exact proxy hop count, one instance only, deploy from `main` after CI                                                                         | Lab 12         |
| Git and PRs       | Commit and push only when asked; PRs state what was built and how the rules were applied | Unchanged                                                                                                                                                               | —              |
| Conflict handling | "flag the conflict and propose a compliant approach"                                     | Unchanged: "if a request conflicts, say so and propose a compliant alternative"                                                                                         | —              |

Two observations:

- **The oldest rules lasted.** Layering, no `any`, dependency approval, and
  conflict reporting survived every lab. Implementation details changed most.
- **Descriptions of state went stale immediately.** The Lab 1 file says "no
  build/dev/start/lint scripts are wired up yet" and that no `rootDir`/`outDir`
  is set. The same commit contains a `package.json` with those scripts and a
  `tsconfig.json` with both options. This stayed wrong until the Lab 6 audit.

## 3. Case study 1: Lab 6, context optimization and refactoring

Commit `a3738d2`; record: `docs/lab6-refactoring.md`.

### 3.1 Initial prompt and its effect

The lab started with an audit that was not allowed to change anything
(2026-11-02):

> Begin with a read-only audit for Part 1. […] Do not assume .cursorignore or
> .ignore controls Claude's file access. Distinguish search exclusions, context
> guidance, and enforced read restrictions; state any uncertainty.

This was effective. The audit checked each instruction against the code and
found six out-of-date ones and several repeated ones. It also led to a mechanism
that works (`permissions.deny` rules) instead of an ignore file the tool does
not read. The refactors then followed as separate prompts, one per topic: audit,
shared types, errors, form hook, and documentation.

### 3.2 Steering

| Prompt or decision                                                                                                            | Effect                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **[Human]** "Clearly distinguish the current implementation from the refactoring target."                                     | `CLAUDE.md` did not claim architecture that did not exist yet                            |
| **[Human]** "Do not add a nonfunctional ignore file merely for its filename."                                                 | No decorative ignore file                                                                |
| **[Human]** "Do not introduce a generic fetching hook or a useReservations.ts re-export solely to match an example filename." | Only `useBookingForm` was extracted; the record explains why                             |
| **[Human]** "Where practical, capture representative HTTP responses before changing the implementation."                      | 41 before/after HTTP comparisons (the agent's audit plan had proposed the baseline step) |
| **[Human]** "Attribute that verification to the user; do not claim you ran browser tests."                                    | Manual and automated evidence are listed separately                                      |

### 3.3 Failures and corrections

**A rule that changed twice [Human].** Lab 1 required controllers to forward
errors. In Lab 3 the student asked for controllers to format 500 responses,
following that lab's rubric. The agent stopped before editing:

> I haven't changed anything yet, because this request conflicts with a hard
> rule in `CLAUDE.md`.

The student chose "Amend CLAUDE.md, then implement" (`9402569`). By Lab 6 this
had produced four catch blocks and duplicated error helpers, and the student's
Lab 6 prompt replaced the rule with centralized handling. The conflict rule
worked as intended. The Lab 3 choice still had a cost that Lab 6 paid.

**A type-checking blind spot [Agent].** The audit noticed that `skipLibCheck`
would hide errors inside the proposed `shared/api.d.ts` and suggested a separate
strict `shared/tsconfig.json`; the student adopted it in the next prompt. A
deliberately broken scratch file confirmed it: accepted by the old setting,
rejected by the new one.

**A check blocked by the new rules [Agent].** The agent tried to confirm
Express 5's promise handling by reading `node_modules`, and its own deny rules
blocked the command. It reported this and did not work around it. The behavior
was later proven with an isolated test app.

### 3.4 Verification

| Check                                                     | Result                                                    | By      |
| --------------------------------------------------------- | --------------------------------------------------------- | ------- |
| 41 HTTP cases before and after the error refactor         | Identical status and normalized body                      | Agent   |
| 19 checks in an isolated app (rejections, sanitized 500s) | Passed                                                    | Agent   |
| Read of two excluded and three allowed files              | Two denied, three readable                                | Agent   |
| Typechecks, client lint, builds                           | Passed before and after                                   | Agent   |
| Browser checks                                            | Passed                                                    | Student |
| `CLAUDE.md` size                                          | 10,954 → 6,442 → 7,685 bytes (the first measured as CRLF) | Agent   |

**Limits:** no automated browser tests existed yet, and token savings were
never measured, only estimated from file size.

## 4. Case study 2: Lab 8, auto-healing CI and the reservation conflict

Commits `3c71bf5`, `10e744e`, `d7b60af`, `67b850c`; record:
`docs/lab8-auto-heal.md`.

### 4.1 Initial prompt and its effect

The Part 2 prompt set ten requirements, most of them limits on the AI repair
(2026-11-16):

> Accept only edits to application source under src/. Reject changes to tests,
> configuration, dependencies, workflows, and files outside src/. Do not
> execute model-provided commands. Limit this lab implementation to one repair
> attempt per run.

The agent turned this into `scripts/auto-heal/policy.ts` with nine tests, and
simulated the whole flow locally with a canned model answer. The prompt also
asked it to "Clearly distinguish simulated checks from a real end-to-end run",
and its report listed what had not run on GitHub.

### 4.2 Timeline of failures

| Event                                                                                                                                                                                       | Corrected by                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| The first design sent the model the merge-commit log, installed tools from the PR's lockfile, did not check whether the PR had moved, and used a fallback model                             | **[Human]** A review prompt named these integration points and removed the fallback; the agent fixed each             |
| GitHub rejected the workflow file in `10e744e`: `runner.temp` is not available in job-level `env`. `actionlint` had not been run because it was not installed                               | **[Agent]** Read the error, fixed it in `d7b60af`; [run 44033196127][r1] passed                                       |
| The API key was saved as a plain repository variable instead of a secret. The agent found this, but printed the key into its own session while listing variables                            | **[Human]** Stored it as a secret. **[Agent]** Reported its mistake, advised revoking the key, then listed names only |
| First real repair ([run 44036646203][r2]): lint, typecheck, and Jest passed on the repaired code, but the pipeline's own scope check failed on a downloaded MongoDB binary in the workspace | **[Agent]** Excluded the cache folder in `67b850c` and started a new run                                              |
| Second run ([run 44037271897][r3])                                                                                                                                                          | Succeeded and opened PR #2                                                                                            |

[r1]: https://github.com/Haridhar-Pulivarthy/campushub-backend/actions/runs/44033196127
[r2]: https://github.com/Haridhar-Pulivarthy/campushub-backend/actions/runs/44036646203
[r3]: https://github.com/Haridhar-Pulivarthy/campushub-backend/actions/runs/44037271897

### 4.3 The planted conflict bug and its repair

PR #1 (`66ec6ac`) deliberately broke the overlap check. Jest failed 3 of 43
tests while lint and typecheck passed. The model's repair (`816e3af`, PR #2)
was one line:

```diff
-    endTime: { $gt: end },
+    endTime: { $gt: start },
```

The auto-heal job then passed lint, typecheck, and 43 of 43 tests. The student
reviewed the diff and accepted it on 2026-11-16 **[Human]**. Both PRs were kept
unmerged as evidence and closed on 2026-12-14; `main` never contained the bug.

**What this shows:** the pipeline can detect a failure, limit an AI edit, verify
it, and hand it to a person. **What it does not show:** general repair ability.
It was one planted bug with failing tests pointing at it, and the repair exactly
restored the earlier code.

### 4.4 The conflict the tests did not catch

| Lab | What happened                                                                                                                                                                                                                                                     |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4   | **[Human]** Asked for a review of the overlap query against a written business rule, then for two corrections, with "Do not introduce transactions, locking, or new dependencies"                                                                                 |
| 7   | **[Agent]** Suspected from reading the code that simultaneous requests could both succeed; a probe then double-booked 23 of 25 times while all 43 tests passed. **[Human]** Chose to "leave the reservation write logic as it stands" and document it (`782a86f`) |
| 10  | **[Agent]** Rated it High (CH-06; 10 parallel requests stored 7 to 9 bookings) and offered a database transaction (recommended) or insert-then-verify. **[Human]** Rejected both for a per-resource lock in one process                                           |
| 10+ | 25 rounds of 10 simultaneous requests give exactly one booking each (`concurrency.routes.test.ts`). In Lab 12 the same held against the production container                                                                                                      |

The remaining limit follows from that decision: the lock protects one process,
so the app must run as a single instance.

### 4.5 Later hardening

The student asked for the Lab 8 scripts to be included in the Lab 10 audit. It
found that inline ESLint configuration comments bypassed the repair policy
(CH-14, confirmed), that the API key shared a job with PR code (CH-15), that the
AI could edit security middleware (CH-16), and that model text was printed raw
to the log (CH-17). All four were fixed in `8f28820`. The split into four jobs
has been tested locally, but **no repair has run on GitHub since then**: the
jobs have only been skipped, correctly, on healthy commits.

## 5. Steering in the other labs

| Lab | Event                                                                                                                                                               | Corrected by                                                                                                                                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The agent said a TypeScript downgrade would make `ts-node` work. It did not                                                                                         | **[Agent]** Tested it and withdrew the claim. **[Human]** Chose compile-then-run and removed `ts-node`                                       |
| 2   | To satisfy an OpenAPI linter, the agent added bearer authentication the API did not have, plus an MIT license, without being asked; it did say it was assuming this | **[Human]** "Woah, let's slow down for a sec." Then: "the OpenAPI doc is now claiming something that isn't true"; replaced by `security: []` |
| 4   | A test script printed `ALL PASSED` but exited with code 127                                                                                                         | **[Agent]** Fixed the script's shutdown; `docs/lab4-steering-log.md` records that there was no remediation prompt                            |
| 7   | Jest could not connect to the in-memory MongoDB; the agent isolated the cause but found no known fix                                                                | **[Human]** Supplied the workaround from MongoDB ticket NODE-7832                                                                            |
| 9   | A WebKit click timed out in 2 of 28 runs                                                                                                                            | **[Agent]** Offered three options and recommended documenting it. **[Human]** Chose that, leaving the test unchanged                         |
| 12  | The audit found that a 250-request test could exceed Jest's 5 s default on a busy computer, and that new advisories broke the dependency audit                      | **[Agent]** Gave that test its own time limit and upgraded the package. **[Human]** Accepted the limit because the assertions were unchanged |

## 6. What made prompts effective

1. **Audit before change.** Read-only first steps in Labs 4, 6, 10, and 12
   found problems that a direct "implement" prompt would have built on.
2. **Name what must not change.** Listing exact codes, messages, and validation
   order made the Lab 6 refactor testable.
3. **Say what counts as proof.** Asking for simulated and real results
   separately kept "passes locally" from being reported as "works on GitHub".
4. **Rules the agent may not bend.** Requiring approval for packages and
   reporting of conflicts led to real questions in Labs 3 and 8.
5. **Weak spot: unstated assumptions.** The Lab 2 mistake came from running a
   command without saying what was wanted. The agent filled the gap itself.

## 7. Gaps in the evidence

- **Transcripts are local only.** They are not in Git and may be deleted, so
  this report's quotes cannot be verified from the repository.
- **The Lab 4 steering log has one incident**, and it was resolved without a
  human prompt. It is not evidence of human steering.
- **The `/init` draft** of `CLAUDE.md` was never committed.
- **Scratch probes were deleted**: the 41-case comparison, the 19-check app, the
  23-of-25 race probe, and the Lab 10 attack probes. Only their recorded results
  remain. The race now has a permanent test.
- **Manual browser checks** in Labs 5 and 6 rest on the student's report.
- **No measurements** of token use, time, or cost were recorded.
- **Attribution is limited.** Commits carry a co-author line for Claude but do
  not separate human from agent lines, and the origin of pasted prompts is
  unknown.
- **Lab 11** was optional and skipped, so there is nothing to report for it.
- **Production:** at the time of writing the app is not deployed, so this report
  makes no claim about it.

## 8. Agentic SDLC Reflection

> **DRAFT, awaiting the student's review.** The agent wrote this text from the
> session records, in the student's voice. Remove this note once the student has
> approved or revised it.

I started CampusHub by writing rules, not code. My first real prompt turned a
generated CLAUDE.md into four categories of course constraints, and that made
later steering cheaper. In Lab 3 I asked for controllers to format their own
errors. The agent pointed out that this contradicted the file and asked me to
decide. In Lab 6 I reversed that decision and centralized error handling. The
rules were useful because they could change, but only deliberately.

My best prompts were staged: audit first, change one thing, preserve named
behavior, and report what was not verified. When I left a gap, the agent filled
it. In Lab 2 it satisfied a linter by documenting authentication that my API did
not have, and I had that change undone before continuing. A passing check can still describe something
false.

Lab 8 showed that verification has layers. Local simulation passed, yet GitHub
rejected the first workflow, and the pipeline's own scope check blocked the
first real repair. The successful run fixed a bug I had planted, so it proves
the pipeline, not general repair ability. I also stored an API key as a plain
variable, and the agent printed it while checking. Neither of us was a
sufficient safeguard alone.

The booking race mattered most. In Lab 7 every test passed while simultaneous
requests double-booked 23 of 25 times. I first accepted it as a documented
limitation. In Lab 10 I rejected both fixes the agent offered and chose a simpler
per-resource lock, knowing that it protects only one process.

Over the project my role moved from requesting code to setting boundaries,
choosing between trade-offs, and asking for evidence. The agent worked very quickly
and often caught its own mistakes, but not always. Deciding what mattered, and what counted as
proof, remained my responsibility.
