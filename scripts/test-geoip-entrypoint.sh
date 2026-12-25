#!/usr/bin/env bash
# Unit tests for deploy/docker-entrypoint.sh's maybe_refresh_geoip_from_maxmind (the
# MAXMIND_LICENSE_KEY handling, deploy/README.md). Runs the real, unmodified entrypoint script's
# "serve" branch via `sh`, with a fake `node` (scripts/fixtures/fake-node-geoip) standing in for
# both the geoip prefetch script and the final app exec - no Docker, no network, no real DB/Redis
# needed, since this logic has no dependency on any of those.
#
# The fake prefetch deliberately mimics ip-location-api's real "skip download if data files
# already exist" behavior (node_modules/ip-location-api/src/main.mjs's `reload`), which is the
# actual mechanism behind the bug this test guards against: without a fresh staging directory per
# attempt, rotating MAXMIND_LICENSE_KEY would silently keep serving the previous key's dataset
# forever, while the entrypoint's own marker claimed the new key was in effect.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENTRYPOINT="$ROOT/deploy/docker-entrypoint.sh"
FAKEBIN="$ROOT/scripts/fixtures/fake-node-geoip"
PREFETCH_SCRIPT="prefetch-geo-db.mjs"
# The ILA_FIELDS of the Dockerfile's production stage, read from the file so that a change there that
# the entrypoint does not follow fails this test, instead of silently leaving the app without data.
IMAGE_FIELDS="$(sed -n 's/^ENV ILA_FIELDS=//p' "$ROOT/Dockerfile" | sort -u)"
if [[ -z "$IMAGE_FIELDS" || "$IMAGE_FIELDS" == *$'\n'* ]]; then
  echo "FAIL: the Dockerfile must set exactly one ILA_FIELDS list in both stages, found [$IMAGE_FIELDS]" >&2
  exit 1
fi
# Left to its defaults, ip-location-api keeps about 400 MB of zip and CSV files in
# node_modules/ip-location-api/tmp, and the production stage copies node_modules whole (#1853). The
# builder stage must name another directory and tell the library to delete the files.
IMAGE_TMP_DIR="$(sed -n 's/^ENV ILA_TMP_DATA_DIR=//p' "$ROOT/Dockerfile")"
IMAGE_DOWNLOAD_TYPE="$(sed -n 's/^ENV ILA_DOWNLOAD_TYPE=//p' "$ROOT/Dockerfile")"

chmod +x "$ENTRYPOINT" "$FAKEBIN/node"

tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT

run_serve() {
  local data_dir="$1" key="${2:-}" fail="${3:-0}" call_log="$4"
  PATH="$FAKEBIN:$PATH" \
  MAXMIND_DATA_DIR="$data_dir" \
  MAXMIND_LICENSE_KEY="$key" \
  FAKE_PREFETCH_FAIL="$fail" \
  FAKE_NODE_CALL_LOG="$call_log" \
  sh "$ENTRYPOINT" serve
}

assert_eq() {
  local actual="$1" expected="$2" label="$3"
  if [[ "$actual" != "$expected" ]]; then
    echo "FAIL: $label - expected [$expected], got [$actual]" >&2
    exit 1
  fi
  echo "ok: $label"
}

assert_file_missing() {
  local path="$1" label="$2"
  if [[ -e "$path" ]]; then
    echo "FAIL: $label - expected $path to not exist" >&2
    exit 1
  fi
  echo "ok: $label"
}

assert_file_exists() {
  local path="$1" label="$2"
  if [[ ! -e "$path" ]]; then
    echo "FAIL: $label - expected $path to exist" >&2
    exit 1
  fi
  echo "ok: $label"
}

echo "== Dockerfile: the GeoIP download files stay out of node_modules =="
assert_eq "$([[ "$IMAGE_TMP_DIR" == /* && "$IMAGE_TMP_DIR" != *node_modules* ]] && echo yes || echo no)" "yes" "the builder stage puts ILA_TMP_DATA_DIR outside node_modules, got [$IMAGE_TMP_DIR]"
assert_eq "$IMAGE_DOWNLOAD_TYPE" "false" "the builder stage makes the library delete its download files"

echo ""
echo "== Scenario A: first download writes fresh data and the key marker =="
data_dir="$tmpdir/a"
calls="$tmpdir/a-calls.log"
: >"$calls"
run_serve "$data_dir" "key-a" 0 "$calls"
assert_eq "$(cat "$data_dir/fake-dataset-key")" "key-a" "scenario A: dataset reflects key-a"
assert_eq "$(cat "$data_dir/.maxmind-key-sha256")" "$(printf '%s' key-a | sha256sum | cut -d' ' -f1)" "scenario A: marker hash matches key-a"
assert_eq "$(cat "$data_dir/fake-dataset-fields")" "$IMAGE_FIELDS" "scenario A: the fetch asks for the field list the image reads"
assert_eq "$(cat "$data_dir/.maxmind-fields")" "$IMAGE_FIELDS" "scenario A: fields marker records that list"
assert_eq "$(grep -c "$PREFETCH_SCRIPT" "$calls")" "1" "scenario A: prefetch called once"
deploy_line="$(grep -n "migrate deploy" "$calls" | head -1 | cut -d: -f1)"
serve_line="$(grep -n "apps/web/dist/src/index.js" "$calls" | head -1 | cut -d: -f1)"
if [[ -z "$deploy_line" || -z "$serve_line" || "$deploy_line" -ge "$serve_line" ]]; then
  echo "FAIL: scenario A: migrations must run before the server starts (deploy line [$deploy_line], server line [$serve_line])" >&2
  exit 1
fi
echo "ok: scenario A: migrations run before the server starts"
assert_file_missing "$tmpdir/a.staging" "scenario A: staging dir cleaned up"
assert_eq "$(cat "$data_dir/fake-dataset-tmp-dir")" "$tmpdir/a.download" "scenario A: the fetch keeps its download files next to the staging dir, not in node_modules"
assert_eq "$(cat "$data_dir/fake-dataset-download-type")" "false" "scenario A: the library is told to delete its download files"
assert_file_missing "$tmpdir/a.download" "scenario A: download dir cleaned up"

echo ""
echo "== Scenario B: unchanged key skips re-fetching entirely =="
calls="$tmpdir/b-calls.log"
: >"$calls"
run_serve "$data_dir" "key-a" 0 "$calls"
assert_eq "$(grep -c "$PREFETCH_SCRIPT" "$calls" || true)" "0" "scenario B: prefetch not called again for the same key"
assert_eq "$(cat "$data_dir/fake-dataset-key")" "key-a" "scenario B: dataset still reflects key-a"

echo ""
echo "== Scenario C: key rotation replaces the dataset (regression test for the reuse bug) =="
calls="$tmpdir/c-calls.log"
: >"$calls"
run_serve "$data_dir" "key-b" 0 "$calls"
assert_eq "$(cat "$data_dir/fake-dataset-key")" "key-b" "scenario C: dataset now reflects key-b, not stale key-a"
assert_eq "$(cat "$data_dir/.maxmind-key-sha256")" "$(printf '%s' key-b | sha256sum | cut -d' ' -f1)" "scenario C: marker hash matches key-b"

echo ""
echo "== Scenario D: failed fetch with no prior dataset falls back to the built-in one =="
data_dir="$tmpdir/d"
calls="$tmpdir/d-calls.log"
: >"$calls"
run_serve "$data_dir" "key-bad" 1 "$calls"
assert_file_missing "$data_dir/.maxmind-key-sha256" "scenario D: no marker written on first-ever failure"
assert_file_missing "$tmpdir/d.staging" "scenario D: staging dir cleaned up after failure"

echo ""
echo "== Scenario E: failed rotation preserves the last good dataset untouched =="
data_dir="$tmpdir/e"
calls="$tmpdir/e-calls.log"
: >"$calls"
run_serve "$data_dir" "key-good" 0 "$calls"
run_serve "$data_dir" "key-rotated-but-fails" 1 "$calls"
assert_eq "$(cat "$data_dir/fake-dataset-key")" "key-good" "scenario E: dataset still reflects the last good key"
assert_eq "$(cat "$data_dir/.maxmind-key-sha256")" "$(printf '%s' key-good | sha256sum | cut -d' ' -f1)" "scenario E: marker still matches the last good key, not the failed rotation"

echo ""
echo "== Scenario F: no MAXMIND_LICENSE_KEY set never touches the data dir =="
data_dir="$tmpdir/f"
calls="$tmpdir/f-calls.log"
: >"$calls"
run_serve "$data_dir" "" 0 "$calls"
assert_file_missing "$data_dir" "scenario F: data dir never created when no key is set"
assert_eq "$(grep -c "$PREFETCH_SCRIPT" "$calls" || true)" "0" "scenario F: prefetch never called when no key is set"

echo ""
echo "== Scenario G: MAXMIND_DATA_DIR as a real Docker bind mount survives a key rotation =="
# Scenarios A-F above use an ordinary temporary directory, which `rm -rf` can remove outright -
# they can't catch a bug that only manifests when MAXMIND_DATA_DIR is a genuine bind-mount root
# (as it is via the shipped docker-compose.yml): the kernel refuses to remove a mount point itself
# ("Resource busy"), even though `rm -rf` can still empty its contents first. Reproduce that here
# with a real container instead of a tmpdir.
if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  BASE_IMAGE="node:24-bookworm-slim@sha256:2fe369e969550cde8e867afc3fe370b260140cab4a23d467074295b42163d553"
  host_dir="$tmpdir/g-host"
  mkdir -p "$host_dir"
  run_serve_docker() {
    local key="$1" fail="$2"
    docker run --rm \
      -v "$host_dir:/mnt/geoip-custom" \
      -v "$ENTRYPOINT:/opt/entrypoint.sh:ro" \
      -v "$FAKEBIN/node:/usr/local/bin/node:ro" \
      -e MAXMIND_DATA_DIR=/mnt/geoip-custom \
      -e MAXMIND_LICENSE_KEY="$key" \
      -e FAKE_PREFETCH_FAIL="$fail" \
      -e FAKE_NODE_CALL_LOG=/tmp/calls.log \
      --entrypoint sh "$BASE_IMAGE" /opt/entrypoint.sh serve
  }
  run_serve_docker "key-a" 0
  run_serve_docker "key-b" 0
  assert_eq "$(cat "$host_dir/fake-dataset-key")" "key-b" "scenario G: dataset reflects key-b after rotation through a real bind mount"
else
  echo "skip: scenario G requires a running Docker daemon"
fi

echo ""
echo "== Scenario H: a stale marker with deleted dataset files forces a re-fetch =="
# Reproduces an operator running `rm geoip-data/*` on the host: a bare shell glob skips dotfiles,
# so the hidden .maxmind-key-sha256 marker survives while every real data file is deleted. The
# fast path must not trust the marker alone.
data_dir="$tmpdir/h"
calls="$tmpdir/h-calls.log"
: >"$calls"
run_serve "$data_dir" "key-a" 0 "$calls"
rm -f "$data_dir"/*
: >"$calls"
run_serve "$data_dir" "key-a" 0 "$calls"
assert_eq "$(grep -c "$PREFETCH_SCRIPT" "$calls" || true)" "1" "scenario H: prefetch re-run despite an unchanged, still-matching marker"
assert_eq "$(cat "$data_dir/fake-dataset-key")" "key-a" "scenario H: dataset re-populated for the same key"
assert_file_exists "$data_dir/4-1.dat" "scenario H: dataset file exists again"

echo ""
echo "== Scenario I: stale marker + deleted dataset + a failed refetch falls back to the built-in dataset =="
# Same setup as Scenario H (marker survives rm geoip-data/*), but this time the re-fetch attempt
# also fails (network down while the operator was mid-cleanup) - the failure branch must not trust
# the marker alone either, or it would export ILA_DATA_DIR at an unusable directory instead of
# falling back to the image's own baked-in dataset.
data_dir="$tmpdir/i"
calls="$tmpdir/i-calls.log"
output="$tmpdir/i-output.log"
: >"$calls"
run_serve "$data_dir" "key-a" 0 "$calls"
rm -f "$data_dir"/*
: >"$calls"
run_serve "$data_dir" "key-a" 1 "$calls" >"$output" 2>&1
assert_eq "$(grep -c 'ILA_DATA_DIR=unset' "$output" || true)" "1" "scenario I: falls back to the built-in dataset instead of an unusable directory"
assert_file_missing "$data_dir/4-1.dat" "scenario I: no dataset file left behind by the failed refetch"

echo ""
echo "== Scenario J: a download made by an older image (no fields marker) is fetched again once =="
# An image that read other fields (or none yet, as before this marker existed) left the key marker
# and the data behind. The app of this image looks in another directory of the same ILA_DATA_DIR and
# would find nothing, so an unchanged key is not enough to reuse the download.
data_dir="$tmpdir/j"
calls="$tmpdir/j-calls.log"
: >"$calls"
run_serve "$data_dir" "key-a" 0 "$calls"
rm -f "$data_dir/.maxmind-fields"
printf '%s' "country,city" >"$data_dir/fake-dataset-fields"
: >"$calls"
run_serve "$data_dir" "key-a" 0 "$calls"
assert_eq "$(grep -c "$PREFETCH_SCRIPT" "$calls" || true)" "1" "scenario J: prefetch re-run for an unchanged key without a fields marker"
assert_eq "$(cat "$data_dir/fake-dataset-fields")" "$IMAGE_FIELDS" "scenario J: dataset fetched again with the image's field list"
assert_eq "$(cat "$data_dir/.maxmind-fields")" "$IMAGE_FIELDS" "scenario J: fields marker written"
calls="$tmpdir/j2-calls.log"
: >"$calls"
run_serve "$data_dir" "key-a" 0 "$calls"
assert_eq "$(grep -c "$PREFETCH_SCRIPT" "$calls" || true)" "0" "scenario J: the next start reuses the new download"

echo ""
echo "== Scenario K: a download whose fields marker names another list is fetched again too =="
data_dir="$tmpdir/k"
calls="$tmpdir/k-calls.log"
: >"$calls"
run_serve "$data_dir" "key-a" 0 "$calls"
printf '%s' "country,city" >"$data_dir/.maxmind-fields"
: >"$calls"
run_serve "$data_dir" "key-a" 0 "$calls"
assert_eq "$(grep -c "$PREFETCH_SCRIPT" "$calls" || true)" "1" "scenario K: prefetch re-run when the marker names another list"
assert_eq "$(cat "$data_dir/.maxmind-fields")" "$IMAGE_FIELDS" "scenario K: fields marker names the image's list again"

echo ""
echo "== Scenario L: a failed refetch does not fall back to a download made with other fields =="
# Same trap as Scenario I from the other side: the key marker and 4-1.dat are fine, but the data
# sits in the directory of another field list. Exporting ILA_DATA_DIR at it would make the app try
# a blocking download at every start; the built-in dataset (baked with the right fields) is safe.
data_dir="$tmpdir/l"
calls="$tmpdir/l-calls.log"
output="$tmpdir/l-output.log"
: >"$calls"
run_serve "$data_dir" "key-a" 0 "$calls"
rm -f "$data_dir/.maxmind-fields"
: >"$calls"
run_serve "$data_dir" "key-a" 1 "$calls" >"$output" 2>&1
assert_eq "$(grep -c 'ILA_DATA_DIR=unset' "$output" || true)" "1" "scenario L: falls back to the built-in dataset, not to data of another field list"
assert_file_exists "$data_dir/4-1.dat" "scenario L: the old download stays in place for a later successful fetch"

echo ""
echo "== Scenario M: the download files of a fetch do not stay behind, even if the library keeps them =="
# ip-location-api keeps its zip and CSV files (about 400 MB) unless it is told to delete them. The
# entrypoint gives it a directory next to the staging one and removes that itself after a fetch, so
# nothing stays in the container whatever the library did (#1853). A directory left by an earlier,
# interrupted start must not reach the library either.
data_dir="$tmpdir/m"
calls="$tmpdir/m-calls.log"
: >"$calls"
mkdir -p "$tmpdir/m.download"
: >"$tmpdir/m.download/left-by-an-interrupted-start.zip"
FAKE_PREFETCH_KEEP_TMP=1 run_serve "$data_dir" "key-a" 0 "$calls"
assert_eq "$(cat "$data_dir/fake-tmp-at-start")" "absent" "scenario M: the library starts without the directory of an earlier start"
assert_file_missing "$tmpdir/m.download" "scenario M: download dir removed after a fetch although the library kept it"
assert_file_exists "$data_dir/4-1.dat" "scenario M: the dataset itself is in place"

echo ""
echo "== Scenario N: a failed fetch leaves no download files either =="
data_dir="$tmpdir/n"
calls="$tmpdir/n-calls.log"
: >"$calls"
run_serve "$data_dir" "key-bad" 1 "$calls"
assert_file_missing "$tmpdir/n.download" "scenario N: download dir removed after a failed fetch"
assert_file_missing "$tmpdir/n.staging" "scenario N: staging dir removed after a failed fetch"

echo ""
echo "test-geoip-entrypoint.sh: all passed"
