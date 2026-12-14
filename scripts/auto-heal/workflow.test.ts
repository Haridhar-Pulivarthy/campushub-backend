/**
 * Structural checks on .github/workflows/ci.yml (Lab 10, CH-15 and CI
 * security scanning). These read the workflow text; they do not run GitHub
 * Actions. Run: npm run test:scripts.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

const WORKFLOW_URL = new URL("../../.github/workflows/ci.yml", import.meta.url);

/** The workflow text split into top-level jobs (two-space-indented keys). */
async function readJobs(): Promise<{
  text: string;
  jobs: Map<string, string>;
}> {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- fixed path to this repository's workflow file, resolved from this module
  const text = (await readFile(WORKFLOW_URL, "utf8")).replace(/\r\n/g, "\n");
  const jobsStart = text.indexOf("\njobs:\n");
  assert.ok(jobsStart >= 0, "workflow has a jobs section");
  const jobs = new Map<string, string>();
  const parts = text
    .slice(jobsStart + "\njobs:\n".length)
    .split(/^ {2}(?=[a-z0-9-]+:\s*$)/m);
  for (const part of parts) {
    const name = /^([a-z0-9-]+):/.exec(part)?.[1];
    if (name !== undefined) {
      jobs.set(name, part);
    }
  }
  return { text, jobs };
}

function job(jobs: Map<string, string>, name: string): string {
  const body = jobs.get(name);
  assert.ok(body !== undefined, `job ${name} exists`);
  return body;
}

describe("ci.yml", (): void => {
  it("defines the expected jobs", async (): Promise<void> => {
    const { jobs } = await readJobs();
    assert.deepEqual(
      [...jobs.keys()],
      [
        "backend",
        "client",
        "security",
        "full-test",
        "auto-heal",
        "auto-heal-repair",
        "auto-heal-verify",
        "auto-heal-publish",
      ],
    );
  });

  it("runs the aggregate npm test only in full-test, which auto-heal ignores (Lab 12)", async (): Promise<void> => {
    const { jobs } = await readJobs();
    for (const [name, body] of jobs) {
      assert.equal(
        /^[^#\n]*\bnpm test\b/m.test(body),
        name === "full-test",
        name,
      );
      assert.ok(!/needs:[^\n]*full-test/.test(body), name);
    }
    const fullTest = job(jobs, "full-test");
    assert.match(fullTest, /run: npm test\n/);
    assert.ok(!fullTest.includes("test_outcome"));
    // Auto-heal's trigger, reproduction, and verification are Jest only.
    for (const name of ["backend", "auto-heal", "auto-heal-verify"]) {
      const body = job(jobs, name);
      assert.match(body, /npm run (?:--if-present )?test:unit -- --ci/, name);
      assert.ok(!/playwright|test:e2e|test:coverage/.test(body), name);
    }
  });

  it("never uses pull_request_target and defaults to a read-only token", async (): Promise<void> => {
    const { text } = await readJobs();
    assert.ok(!text.includes("pull_request_target"));
    assert.match(text, /^permissions:\n {2}contents: read$/m);
  });

  it("exposes the API key to exactly one step, in the repair job", async (): Promise<void> => {
    const { text, jobs } = await readJobs();
    assert.equal(text.match(/secrets\./g)?.length, 1);
    assert.match(
      job(jobs, "auto-heal-repair"),
      /ANTHROPIC_API_KEY: \$\{\{ secrets\.ANTHROPIC_API_KEY \}\}/,
    );
  });

  it("runs no project code in the secret-bearing repair job (CH-15)", async (): Promise<void> => {
    const { jobs } = await readJobs();
    const repair = job(jobs, "auto-heal-repair");
    // The only install is the base-branch tools, without lifecycle scripts.
    const installs = repair.match(/npm ci[^\n]*/g) ?? [];
    assert.deepEqual(installs, [
      "npm ci --ignore-scripts --no-audit --no-fund",
    ]);
    assert.match(
      repair,
      /working-directory: tools\n\s+run: npm ci --ignore-scripts/,
    );
    for (const forbidden of ["npm test", "npm run", "npx ", "npm install"]) {
      assert.ok(!repair.includes(forbidden), forbidden);
    }
    // PR tree and tools are separate directories.
    assert.match(repair, /path: pr\n/);
    assert.match(repair, /path: tools\n/);
    assert.match(
      repair,
      /run: node \.\.\/tools\/scripts\/auto-heal\/repair\.ts/,
    );
  });

  it("gives write access only to the publish job", async (): Promise<void> => {
    const { jobs } = await readJobs();
    for (const [name, body] of jobs) {
      assert.equal(
        body.includes("contents: write"),
        name === "auto-heal-publish",
        name,
      );
    }
  });

  it("never persists Git credentials where PR or model code runs", async (): Promise<void> => {
    const { jobs } = await readJobs();
    for (const name of [
      "security",
      "full-test",
      "auto-heal",
      "auto-heal-repair",
      "auto-heal-verify",
    ]) {
      const body = job(jobs, name);
      const checkouts = body.match(/uses: actions\/checkout@v\d+/g) ?? [];
      const disabled = body.match(/persist-credentials: false/g) ?? [];
      assert.equal(disabled.length, checkouts.length, name);
    }
  });

  it("verifies the patch hash and scope before any project code in verify, and again in publish", async (): Promise<void> => {
    const { jobs } = await readJobs();
    const verify = job(jobs, "auto-heal-verify");
    const check = verify.indexOf("sha256sum --check --strict");
    const scope = verify.indexOf("check-changes.ts --require-changes");
    const install = verify.indexOf("run: npm ci");
    assert.ok(check >= 0 && scope > check && install > scope);
    assert.match(verify, /npm run lint:security/);

    const publish = job(jobs, "auto-heal-publish");
    assert.match(publish, /sha256sum --check --strict/);
    assert.match(publish, /check-changes\.ts --require-changes/);
    assert.match(publish, /security_lint == 'success'/);
    for (const forbidden of ["npm ci", "npm test", "npm run", "npx "]) {
      assert.ok(!publish.includes(forbidden), forbidden);
    }
  });

  it("starts auto-heal only from a Jest failure, never from the security job", async (): Promise<void> => {
    const { jobs } = await readJobs();
    const autoHeal = job(jobs, "auto-heal");
    assert.match(autoHeal, /needs: backend\n/);
    assert.match(
      autoHeal,
      /needs\.backend\.outputs\.test_outcome == 'failure'/,
    );
    for (const [name, body] of jobs) {
      assert.ok(!/needs:[^\n]*security/.test(body), name);
    }
  });

  it("scans dependencies (high threshold) and runs the static security scan", async (): Promise<void> => {
    const { jobs } = await readJobs();
    const security = job(jobs, "security");
    assert.equal(security.match(/run: npm run audit:ci/g)?.length, 2);
    assert.match(
      security,
      /working-directory: client\n\s+run: npm run audit:ci/,
    );
    assert.match(security, /run: npm run lint:security/);
  });
});
