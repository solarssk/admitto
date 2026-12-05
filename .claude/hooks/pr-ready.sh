#!/bin/sh
# PreToolUse hook for Bash: before `git push`, check that the open pull request of this branch is ready for review
# (scripts/check-pr-ready.mjs). A branch with no pull request yet passes. Exit 2 blocks the push and shows the list.
command=$(cat | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(JSON.parse(s).tool_input?.command??"")}catch{}})')
case "$command" in
  "git push"*|*"&& git push"*|*"; git push"*) ;;
  *) exit 0 ;;
esac
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
out=$(node scripts/check-pr-ready.mjs 2>&1) && exit 0
echo "$out" >&2
echo "Fix the list above (labels, assignee, milestone, body sections, CHANGELOG), then push again." >&2
exit 2
