// Reads the JSON a Claude Code PreToolUse hook gets on stdin and prints "yes" when its Bash command runs `git push`: also
// with global options (`git -C "my dir" push`), leading whitespace, and after `&&`, `;`, `|` or a new line. Used by
// .claude/hooks/pr-ready.sh.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const OPTION_VALUE = String.raw`(?:\s+(?:"[^"]*"|'[^']*'|[^\s-]\S*))?`;
const GIT_PUSH = new RegExp(String.raw`(?:^|[;&|\n(])\s*git(?:\s+-\S+${OPTION_VALUE})*\s+push(?![\w-])`);

/** True when a shell command line runs `git push`. */
export function isGitPush(command) {
  return GIT_PUSH.test(command);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const command = JSON.parse(readFileSync(0, "utf8")).tool_input?.command ?? "";
    if (isGitPush(command)) process.stdout.write("yes");
  } catch {
    // Not a hook payload: nothing to check.
  }
}
