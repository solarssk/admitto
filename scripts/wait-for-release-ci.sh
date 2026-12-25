#!/usr/bin/env bash
set -euo pipefail

# Release and CI both start on a main push. Do not create a tag until the entire CI run
# for this exact commit has succeeded; otherwise tag-triggered publication can race CI.
#
# CI_EVENT picks the CI run that counts. A stable tag sits on a main commit and needs the run of the
# push to main (the default). A pre-release tag (v0.x.y-beta.1) sits on a release-branch commit, and
# CI runs on push for main only, so there the run of the pull request into main is the one to wait for.
: "${GITHUB_REPOSITORY:?}"
: "${GITHUB_SHA:?}"

ci_event="${CI_EVENT:-push}"
case "$ci_event" in
  push | pull_request) ;;
  *)
    echo "CI_EVENT must be push or pull_request, not '${ci_event}'." >&2
    exit 1
    ;;
esac
# ci_event is one of the two literals above, so it is safe inside the jq program.
jq_filter="[.workflow_runs[] | select(.name == \"CI\" and .event == \"${ci_event}\")] | sort_by(.created_at) | last | if . == null or .status != \"completed\" then \"pending\" else .conclusion end"

attempts="${CI_WAIT_ATTEMPTS:-180}"
interval="${CI_WAIT_INTERVAL:-15}"
for ((attempt = 1; attempt <= attempts; attempt++)); do
  result="$(gh api "repos/${GITHUB_REPOSITORY}/actions/runs?head_sha=${GITHUB_SHA}&event=${ci_event}&per_page=100" --jq "$jq_filter")"
  case "$result" in
    success)
      echo "CI passed for ${GITHUB_SHA}; release tag may be created."
      exit 0
      ;;
    pending)
      echo "CI for ${GITHUB_SHA} is not complete yet (${attempt}/${attempts})."
      ;;
    *)
      echo "CI for ${GITHUB_SHA} ended with '${result}'; refusing to create a release tag." >&2
      exit 1
      ;;
  esac
  if ((attempt < attempts)); then
    sleep "$interval"
  fi
done

echo "Timed out waiting for CI to pass for ${GITHUB_SHA}; refusing to create a release tag." >&2
exit 1
