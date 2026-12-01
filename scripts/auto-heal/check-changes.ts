/**
 * Verifies the working tree contains only allowed repair edits: modified,
 * tracked application source under src/ whose new content passes the same
 * content policy as repair.ts (see policy.ts). Anything else - new, deleted,
 * renamed, or type-changed files, protected paths, or added suppression
 * directives - fails. Runs in the repair job (before packaging), the verify
 * job (before any project code), and the publish job (after applying the
 * patch), always from base-branch tools.
 *
 * Usage: node scripts/auto-heal/check-changes.ts [--require-changes]
 */
import { readFile } from "node:fs/promises";

import { git, splitNul } from "./git.ts";
import { checkRepairContent, checkRepairPath } from "./policy.ts";
import { escapeCommandData, logUntrusted } from "./text.ts";

const MODIFIED_STATES: ReadonlySet<string> = new Set([" M", "M ", "MM"]);

async function main(): Promise<void> {
  const requireChanges = process.argv.includes("--require-changes");
  const entries = splitNul(
    await git(["status", "--porcelain=v1", "-z", "--untracked-files=all"]),
  );

  const changed: string[] = [];
  const problems: string[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    // eslint-disable-next-line security/detect-object-injection -- numeric index into an array built from git output, bounded by the loop condition
    const entry = entries[i] ?? "";
    const state = entry.slice(0, 2);
    const file = entry.slice(3);
    const where = JSON.stringify(file);
    if (state.includes("R") || state.includes("C")) {
      i += 1; // the next entry is the rename/copy source
      problems.push(`${where}: renamed or copied (${state})`);
      continue;
    }
    if (!MODIFIED_STATES.has(state)) {
      problems.push(
        `${where}: only modifications are allowed (${state.trim()})`,
      );
      continue;
    }
    const pathCheck = checkRepairPath(file);
    if (!pathCheck.ok) {
      problems.push(`${where}: ${pathCheck.reason}`);
      continue;
    }
    const original = await git(["show", `HEAD:${file}`]);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- file passed checkRepairPath and is a tracked, modified regular file reported by git status
    const updated = await readFile(file, "utf8");
    const contentCheck = checkRepairContent(original, updated);
    if (!contentCheck.ok) {
      problems.push(`${where}: ${contentCheck.reason}`);
      continue;
    }
    changed.push(file);
  }

  for (const file of changed) {
    logUntrusted("allowed", file);
  }
  for (const problem of problems) {
    console.log(
      `::error title=Disallowed change::${escapeCommandData(problem)}`,
    );
  }
  if (problems.length > 0) {
    process.exitCode = 1;
  } else if (requireChanges && changed.length === 0) {
    console.log("::error::No allowed source changes to publish");
    process.exitCode = 1;
  }
}

try {
  await main();
} catch (error: unknown) {
  console.error(
    `::error::${escapeCommandData(error instanceof Error ? error.message : String(error))}`,
  );
  process.exitCode = 1;
}
