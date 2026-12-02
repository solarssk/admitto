#!/usr/bin/env bash
# Reports the size of one platform's production image and refuses an image that still carries GeoIP build leftovers.
#
# Inputs (environment): IMAGE_REF (the exact image to look at), PLATFORM (linux/amd64 or linux/arm64),
# BASELINE_FILE (default deploy/image-size-baseline.json), GITHUB_STEP_SUMMARY (the report goes there, else to stdout).
#
# Two sizes are told, and they are not interchangeable: the unpacked size is what `docker image inspect` says (what the
# image takes on a disk), the compressed size is the gzip of `docker save` (an estimate of what a pull transfers; layers
# the host already has are not pulled again). A platform is compared only with its own baseline, never with the other one.
# Growth past the budget is a warning, never a failure: only the leftovers check fails the job.
set -euo pipefail

: "${IMAGE_REF:?Set IMAGE_REF to the image to measure}"
: "${PLATFORM:?Set PLATFORM to linux/amd64 or linux/arm64}"
BASELINE_FILE="${BASELINE_FILE:-deploy/image-size-baseline.json}"
SUMMARY="${GITHUB_STEP_SUMMARY:-/dev/stdout}"

# The download cache and the extracted CSVs of ip-location-api are build inputs: they once made the image 414 MiB larger
# (#1852) and are of no use to the offline lookup, which reads /app/data/geoip.
leftovers="$(docker run --rm --entrypoint sh "$IMAGE_REF" -c '
  find /app -type f \( -name "GeoLite2-*.csv" -o -name "GeoLite2-*.zip" \) 2>/dev/null
  if [ -e /app/node_modules/ip-location-api/tmp ]; then echo /app/node_modules/ip-location-api/tmp; fi
')"
if [[ -n "$leftovers" ]]; then
  echo "::error::The image carries GeoIP build leftovers: $(echo "$leftovers" | tr '\n' ' ')"
  exit 1
fi

unpacked="$(docker image inspect --format '{{.Size}}' "$IMAGE_REF")"
compressed="$(docker save "$IMAGE_REF" | gzip -1 | wc -c | tr -d ' ')"

# The baseline of this platform, in bytes, and the budget in percent; both empty while none is set.
read -r baseline budget < <(node -e '
  const fs = require("node:fs");
  const [file, platform] = process.argv.slice(1);
  let data = {};
  try { data = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* no file: no baseline */ }
  const entry = (data.baselines ?? {})[platform];
  console.log([entry?.unpacked_bytes ?? "none", data.budget_percent ?? 10].join(" "));
' "$BASELINE_FILE" "$PLATFORM")

mib() { local bytes="$1"; awk -v b="$bytes" 'BEGIN { printf "%.1f", b / 1048576 }'; }

{
  echo "### Image size, ${PLATFORM}"
  echo
  echo "| Measure | Bytes | MiB |"
  echo "|:--|--:|--:|"
  echo "| Unpacked (\`docker image inspect\`) | ${unpacked} | $(mib "$unpacked") |"
  echo "| Compressed (gzip of \`docker save\`, an estimate of a pull) | ${compressed} | $(mib "$compressed") |"
  echo
  if [[ "$baseline" == "none" ]]; then
    echo "No baseline is set for ${PLATFORM} in \`${BASELINE_FILE}\`: nothing to compare with yet."
  else
    echo "Baseline for ${PLATFORM}: ${baseline} bytes, budget ${budget}%."
  fi
  echo
  echo "Unpacked and compressed sizes are different measures, and the two platforms are measured on their own runners: do not compare one with the other."
} >> "$SUMMARY"

if [[ "$baseline" != "none" ]]; then
  limit="$(awk -v b="$baseline" -v p="$budget" 'BEGIN { printf "%d", b * (1 + p / 100) }')"
  if [[ "$unpacked" -gt "$limit" ]]; then
    echo "::warning::The ${PLATFORM} image is ${unpacked} bytes unpacked, more than ${budget}% over its baseline of ${baseline} bytes. If the growth is deliberate, raise the baseline in ${BASELINE_FILE} in the same pull request and say why."
  fi
fi
