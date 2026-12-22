#!/usr/bin/env bash
# Dependency audit gate: fails on any high or critical advisory that has no unexpired entry in
# scripts/audit-exceptions.json. Tests override AUDIT_REPORT (a saved `npm audit --json`
# report), AUDIT_EXCEPTIONS and AUDIT_TODAY (YYYY-MM-DD).
set -uo pipefail

exceptions="${AUDIT_EXCEPTIONS:-$(dirname "${BASH_SOURCE[0]}")/audit-exceptions.json}"
today="${AUDIT_TODAY:-$(date -u +%F)}"
report="${AUDIT_REPORT:-}"
if [[ -z "$report" ]]; then
  report="$(mktemp)"
  npm audit --package-lock-only --json > "$report" || true
fi

if ! jq -e 'has("vulnerabilities")' "$report" > /dev/null 2>&1; then
  echo "::error::npm audit returned no report:"
  cat "$report"
  exit 1
fi

if ! jq -e 'type == "array" and all(.[];
    ((.id // "") | startswith("GHSA-")) and
    ((.expires // "") | test("^[0-9]{4}-[0-9]{2}-[0-9]{2}$")) and
    ((.reason // "") | length > 0))' "$exceptions" > /dev/null 2>&1; then
  echo "::error::$exceptions must be an array of {id, expires (YYYY-MM-DD), reason}."
  exit 1
fi

# Only advisory objects count; `via` strings are transitive links to another package's advisory.
blocking=$(jq -r --arg today "$today" --slurpfile exceptions "$exceptions" '
  [.vulnerabilities[].via[] | select(type == "object" and (.severity == "high" or .severity == "critical"))]
  | unique_by(.url // .title)[]
  | . as $a
  | ($a.url // "") as $url
  | [$exceptions[0][] | select(.id as $id | $url | endswith("/" + $id))] as $match
  | select(($match | any(.expires >= $today)) | not)
  | "\($a.name): \($a.title) (\($url))"
    + (if ($match | length) > 0 then " - exception expired on \($match[0].expires)" else "" end)
' "$report")
if [[ -n "$blocking" ]]; then
  echo "::error::npm audit found high or critical advisories:"
  echo "$blocking"
  exit 1
fi

jq -r --slurpfile report "$report" '
  [$report[0].vulnerabilities[].via[] | select(type == "object") | .url // ""] as $urls
  | .[] | .id as $id | select(any($urls[]; endswith("/" + $id)) | not)
  | "::notice::\($id) is gone from the audit: remove it from scripts/audit-exceptions.json."
' "$exceptions"
echo "npm audit gate passed."
