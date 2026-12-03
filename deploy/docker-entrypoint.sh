#!/bin/sh
set -eu

SCHEMA="packages/db/prisma/schema.prisma"
CONFIG="packages/db/prisma.config.ts"

log() {
  printf '%s\n' "$*" >&2
}

# Every service runs as the unprivileged `node` user (UID 1000). Compose creates missing bind-mount
# paths as root-owned; validate (or create when the parent allows) before emergency CLI export runs.
ensure_emergency_export_dir_writable() {
  export_dir="${EMERGENCY_EXPORT_DIR:-/app/emergency-exports}"
  if [ ! -d "$export_dir" ] && ! mkdir -p "$export_dir" 2>/dev/null; then
    log "error: emergency export directory does not exist and could not be created: $export_dir"
    log "hint: on the Docker host run: cd deploy && ./scripts/init-host-dirs.sh"
    log "hint: or: mkdir -p emergency-exports uploads && chown 1000:1000 emergency-exports uploads && chmod 700 emergency-exports"
    exit 1
  fi
  if [ ! -w "$export_dir" ]; then
    log "error: emergency export directory is not writable by the app user: $export_dir"
    log "hint: on the Docker host run: cd deploy && ./scripts/init-host-dirs.sh"
    log "hint: or: chown 1000:1000 emergency-exports && chmod 700 emergency-exports"
    exit 1
  fi
}

# A corporate/self-hosted deployment with its own MaxMind GeoLite2 license key can set
# MAXMIND_LICENSE_KEY to fetch a fresh copy directly from MaxMind, without rebuilding the image
# (deploy/README.md). Downloaded into a SEPARATE directory from the image's own baked-in
# node-geolite2-redist dataset (/app/data/geoip) - never bind-mount over that path directly: an
# empty host directory there would shadow the baked-in data for everyone who hasn't set a key,
# which is the common case. The marker file avoids re-downloading ~60MB on every restart when the
# key hasn't changed; a failed fetch falls back to the last good download (or, on a first-ever
# failed fetch, to the image's baked-in dataset) rather than breaking app startup.
# MAXMIND_DATA_DIR is overridable (same convention as EMERGENCY_EXPORT_DIR/UPLOAD_DIR above) so
# scripts/test-geoip-entrypoint.sh can point it at a throwaway directory instead of /app/data.
MAXMIND_DATA_DIR="${MAXMIND_DATA_DIR:-/app/data/geoip-custom}"
MAXMIND_STAGING_DIR="${MAXMIND_DATA_DIR}.staging"
# Where ip-location-api puts the zip and the CSV files it downloads to build the dataset (about
# 400 MB). Its own default is inside node_modules, where they would stay in the container for as
# long as it lives; here they sit next to the staging directory and are removed in both outcomes of
# a fetch (#1853).
MAXMIND_DOWNLOAD_DIR="${MAXMIND_DATA_DIR}.download"
MAXMIND_KEY_MARKER="$MAXMIND_DATA_DIR/.maxmind-key-sha256"
# The ip-location-api field list the dataset is fetched with. It must equal ILA_FIELDS in the
# Dockerfile (both stages) and apps/web/.env.example: ip-location-api keeps each field list in its
# own directory under ILA_DATA_DIR, so a dataset fetched with another list is not found by the app,
# which then starts a blocking download at every start.
MAXMIND_FIELDS="country,region1_name,city"
MAXMIND_FIELDS_MARKER="$MAXMIND_DATA_DIR/.maxmind-fields"

# Was the dataset in $MAXMIND_DATA_DIR fetched with the field list this image reads? A dataset left
# by an older image (no marker, or another list) is not usable even when the key is unchanged, so
# every place that reuses the cache asks this as well as the key marker and 4-1.dat.
maxmind_fields_current() {
  [ -f "$MAXMIND_FIELDS_MARKER" ] && [ "$(cat "$MAXMIND_FIELDS_MARKER")" = "$MAXMIND_FIELDS" ]
}

maybe_refresh_geoip_from_maxmind() {
  key="${MAXMIND_LICENSE_KEY:-}"
  [ -n "$key" ] || return 0
  key_hash="$(printf '%s' "$key" | sha256sum | cut -d' ' -f1)"
  # 4-1.dat: the same file ip-location-api's own sync reload checks for existence before deciding
  # whether to (re-)download (node_modules/ip-location-api/src/main.mjs's `dataFiles.v41`). The
  # marker alone isn't enough - it only proves a download once succeeded for this key, not that
  # the actual dataset is still there (an operator's `rm geoip-data/*` leaves this dotfile marker
  # untouched while deleting every real data file, since a bare `*` glob skips dotfiles). The same
  # goes for the field list: a download made by an image that read other fields is not found by
  # this one, so it is fetched again once (maxmind_fields_current).
  if [ -f "$MAXMIND_KEY_MARKER" ] && [ "$(cat "$MAXMIND_KEY_MARKER")" = "$key_hash" ] && maxmind_fields_current && [ -f "$MAXMIND_DATA_DIR/4-1.dat" ]; then
    log "geoip: MAXMIND_LICENSE_KEY unchanged - reusing the already-downloaded dataset"
    export ILA_DATA_DIR="$MAXMIND_DATA_DIR"
    return 0
  fi
  log "geoip: MAXMIND_LICENSE_KEY set (new, changed, or fetched with other fields) - fetching the GeoLite2 City database from MaxMind"
  # Fetch into a fresh staging directory, never $MAXMIND_DATA_DIR directly: ip-location-api's own
  # sync reload only re-downloads when its data files are absent (existence check, not by which
  # key produced them - see node_modules/ip-location-api/src/main.mjs's `reload`), so reusing the
  # live directory across a key rotation would silently keep serving the previous key's dataset
  # forever, while this function's own marker claimed the new key was in effect. Staging also
  # means a failed fetch can never destroy an already-working dataset - only a verified-good
  # download ever replaces it.
  rm -rf "$MAXMIND_STAGING_DIR" "$MAXMIND_DOWNLOAD_DIR"
  mkdir -p "$MAXMIND_STAGING_DIR"
  if ILA_LICENSE_KEY="$key" ILA_FIELDS="$MAXMIND_FIELDS" ILA_DATA_DIR="$MAXMIND_STAGING_DIR" \
      ILA_TMP_DATA_DIR="$MAXMIND_DOWNLOAD_DIR" ILA_DOWNLOAD_TYPE=false ILA_AUTO_UPDATE=false \
      node apps/web/scripts/prefetch-geo-db.mjs; then
    # ILA_DOWNLOAD_TYPE=false makes the library delete the download directory itself; this makes
    # sure of it whatever the library did, so no zip and CSV files stay behind in the container.
    rm -rf "$MAXMIND_DOWNLOAD_DIR"
    # $MAXMIND_DATA_DIR is a Docker bind-mount root when MAXMIND_LICENSE_KEY is used through the
    # shipped Compose stack (docker-compose.yml) - `rm -rf` can empty a mount point's contents but
    # the kernel refuses to remove the mount point itself ("Resource busy"), which `set -e` would
    # then treat as a fatal error and crash-loop the container. Clear its contents and move the
    # staged files in instead of replacing the directory wholesale. mkdir -p first: on a first-ever
    # run without a prior bind mount populated, this path may not exist yet at all.
    mkdir -p "$MAXMIND_DATA_DIR"
    find "$MAXMIND_DATA_DIR" -mindepth 1 -delete
    mv "$MAXMIND_STAGING_DIR"/* "$MAXMIND_DATA_DIR"/
    rmdir "$MAXMIND_STAGING_DIR"
    printf '%s' "$key_hash" >"$MAXMIND_KEY_MARKER"
    printf '%s' "$MAXMIND_FIELDS" >"$MAXMIND_FIELDS_MARKER"
    export ILA_DATA_DIR="$MAXMIND_DATA_DIR"
    log "geoip: MaxMind dataset ready"
  else
    rm -rf "$MAXMIND_STAGING_DIR" "$MAXMIND_DOWNLOAD_DIR"
    # Same 4-1.dat check as the fast path above - a marker alone doesn't prove the last-good
    # dataset is still actually there (it could have been deleted since, the exact scenario that
    # got us into this failed-refetch branch in the first place). And the last-good dataset must
    # have been fetched with this image's field list too: one from an older image is not found by
    # the app, so the built-in dataset (baked with the right fields) is the better fallback.
    if [ -f "$MAXMIND_KEY_MARKER" ] && maxmind_fields_current && [ -f "$MAXMIND_DATA_DIR/4-1.dat" ]; then
      log "geoip: warning: MaxMind fetch failed - reusing the last known-good dataset"
      export ILA_DATA_DIR="$MAXMIND_DATA_DIR"
    else
      log "geoip: warning: MaxMind fetch failed and no usable prior dataset exists - falling back to the built-in community-mirror dataset"
    fi
  fi
}

run_as_node() {
  if [ "$(id -u)" = "0" ]; then
    # Argv goes to `su` as positional args after `--`, not spliced into the -c string, so no
    # argument content is ever re-parsed by a shell (a JSON.stringify-escaped arg containing a
    # literal $(...) or ${...} would otherwise be command-substituted inside the double-quoted
    # -c string this used to build). `-c`'s command runs as `sh -c 'exec "$0" "$@"' "$@"`, so $0
    # is the program and "$@" is the rest - same as directly invoking "$@" below.
    exec su -s /bin/sh node -c 'exec "$0" "$@"' -- "$@"
  fi
  exec "$@"
}

run_as_node_cmd() {
  if [ "$(id -u)" = "0" ]; then
    su -s /bin/sh node -c 'exec "$0" "$@"' -- "$@"
  else
    "$@"
  fi
}

migration_status_output() {
  # --config: WORKDIR here is /app, not packages/db/ where prisma.config.ts lives — auto-discovery
  # only looks in CWD, so this must be explicit (Prisma v7 prisma.config.ts monorepo resolution).
  run_as_node_cmd node node_modules/prisma/build/index.js migrate status --schema "$SCHEMA" --config "$CONFIG" 2>&1
}

is_connection_error() {
  check_output="$1"
  printf '%s' "$check_output" | grep -qiE 'P1001|Can.t reach database|ECONNREFUSED|connection refused|authentication failed|password authentication failed|no pg_hba'
}

has_pending_migrations() {
  check_output="$1"
  printf '%s' "$check_output" | grep -q 'have not yet been applied'
}

has_failed_migrations() {
  check_output="$1"
  printf '%s' "$check_output" | grep -q 'have failed'
}

is_schema_up_to_date() {
  check_output="$1"
  printf '%s' "$check_output" | grep -q 'Database schema is up to date'
}

# Schema migrations and backfills. Fail-fast: any step that fails exits the container nonzero, so
# `app` never serves on a schema this image does not know. `serve` runs it before the server starts;
# `migrate` runs it alone (a one-off `docker compose run --rm app migrate`, or an init container).
run_migrations() {
  set +e
  status_out="$(migration_status_output)"
  status_exit=$?
  set -e

  if is_connection_error "$status_out"; then
    log "error: database unreachable — cannot check migration status or migrate"
    log "$status_out"
    exit 1
  fi

  if has_failed_migrations "$status_out"; then
    log "error: failed migrations detected — resolve before restart (fail-closed)"
    log "$status_out"
    exit 1
  fi

  # has_pending_migrations / is_schema_up_to_date are the only two known-good states; anything else
  # with a nonzero exit is an unrecognized `migrate status` output — fail-closed rather than deploy
  # against a schema state we don't understand. Backup is the operator's responsibility (ADR 0043),
  # not a step here — both branches proceed straight to `migrate deploy`.
  if has_pending_migrations "$status_out" || is_schema_up_to_date "$status_out"; then
    : # known state — proceed
  elif [ "$status_exit" -ne 0 ]; then
    log "error: prisma migrate status failed with unknown output — aborting (fail-closed)"
    log "$status_out"
    exit 1
  fi

  run_as_node_cmd node node_modules/prisma/build/index.js migrate deploy --schema "$SCHEMA" --config "$CONFIG"
  log "running agency public_ref backfill with 120s timeout"
  run_as_node_cmd timeout 120 node packages/db/dist/scripts/backfill-public-ref.js
  log "running event custom-field registry backfill with 120s timeout"
  run_as_node_cmd timeout 120 node packages/db/dist/scripts/backfill-event-custom-fields.js
  log "running ticket-type catalog backfill with 120s timeout"
  run_as_node_cmd timeout 120 node packages/db/dist/scripts/backfill-ticket-types.js
  log "running check-in session-id backfill with 120s timeout"
  run_as_node_cmd timeout 120 node packages/db/dist/scripts/backfill-checkin-session-id.js
  log "running event actor-attribution backfill with 120s timeout"
  run_as_node_cmd timeout 120 node packages/db/dist/scripts/backfill-event-actor-attribution.js
  log "running email delivery template-label-snapshot backfill with 120s timeout"
  run_as_node_cmd timeout 120 node packages/db/dist/scripts/backfill-email-delivery-template-label-snapshot.js
  log "running email delivery had-wallet-cta backfill with 120s timeout"
  run_as_node_cmd timeout 120 node packages/db/dist/scripts/backfill-email-delivery-had-wallet-cta.js
  log "running email delivery template-id-snapshot backfill with 120s timeout"
  run_as_node_cmd timeout 120 node packages/db/dist/scripts/backfill-email-delivery-template-id-snapshot.js
  log "running JIT password-hash backfill with 120s timeout"
  run_as_node_cmd timeout 120 node packages/db/dist/scripts/backfill-jit-password-hash.js

  log "migrate: startup tasks complete"
}

# docker compose run --rm app node packages/auth/dist/cli.js bootstrap-superadmin
if [ "${1:-}" = "npm" ] || [ "${1:-}" = "npx" ]; then
  log "npm/npx are not available in the production image. Use: node <script> ..."
  exit 64
fi

if [ "${1:-}" = "node" ]; then
  ensure_emergency_export_dir_writable
  run_as_node "$@"
fi

# "serve": the app service. It applies pending migrations and the idempotent backfills first, then
# starts the server, so the image and the schema can never be out of step. Retention runs only on
# the Admitto worker (ADR 0042), not on every app start.
if [ "${1:-}" = "serve" ]; then
  run_migrations
  maybe_refresh_geoip_from_maxmind
  exec node apps/web/dist/src/index.js
fi

# "worker": background jobs (mail drain, import/export, bounce, retention). Same image as app.
if [ "${1:-}" = "worker" ]; then
  exec node apps/cli/dist/index.js worker
fi

if [ "${1:-}" != "migrate" ]; then
  log "usage: docker-entrypoint.sh migrate|serve|worker|node <script> ..."
  exit 64
fi

run_migrations
