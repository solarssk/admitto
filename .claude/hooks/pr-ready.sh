#!/bin/sh
# PreToolUse hook for Bash: before `git push`, check that the open pull request of this branch is ready for review
# (scripts/check-pr-ready.mjs). A branch with no pull request yet passes. Exit 2 blocks the push and shows the list.
# Only a `git push` (also with global options such as `git -C dir push`, and after `&&`, `;`, `|` or a new line) is checked.
matches=$(cat | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const c=JSON.parse(s).tool_input?.command??"";process.stdout.write(/(^|[;&|\n(]\s*)git(\s+-\S+(\s+[^\s-]\S*)?)*\s+push(?![\w-])/.test(c)?"yes":"")}catch{}})')
[ "$matches" = "yes" ] || exit 0
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
out=$(node scripts/check-pr-ready.mjs 2>&1)
status=$?
[ "$status" -eq 0 ] && exit 0
echo "$out" >&2
if [ "$status" -eq 1 ]; then
  echo "Fix the list above (labels, assignee, milestone, body sections, CHANGELOG), then push again." >&2
  exit 2
fi
# The pull request could not be read (no login, no network): say so, but do not stop the push.
exit 0
