/** Text helpers shared by the auto-heal scripts. */
import { randomUUID } from "node:crypto";

// Built with the RegExp constructor because a regex literal containing the
// ESC control character trips ESLint's no-control-regex; the pattern is a
// constant, not input.
// eslint-disable-next-line security/detect-non-literal-regexp -- constant pattern built from a fixed character code; no input reaches it
const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

/** Removes terminal color codes (Jest colors its output in CI). */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE, "");
}

/**
 * Escapes a value for the data part of a GitHub Actions workflow command
 * (`::error title=…::<data>`), as documented by GitHub: `%`, CR, and LF.
 * The value can then never start a new line, so it cannot inject a command.
 */
export function escapeCommandData(value: string): string {
  return value.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}

/**
 * Prints untrusted text (model output, file names from a patch) so the
 * Actions runner treats all of it as plain log text (CH-17). Workflow
 * command processing is paused with `::stop-commands::<token>` and resumed
 * with `::<token>::`. The token is random per call, so the text cannot
 * contain it and cannot end the pause early.
 */
export function logUntrusted(
  label: string,
  text: string,
  write: (line: string) => void = console.log,
): void {
  const token = randomUUID().replace(/-/g, "");
  write(`::stop-commands::${token}`);
  write(`${label}: ${text}`);
  write(`::${token}::`);
}
