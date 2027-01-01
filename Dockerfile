FROM node:24-bookworm-slim@sha256:2fe369e969550cde8e867afc3fe370b260140cab4a23d467074295b42163d553 AS builder

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps

ENV npm_config_ignore_scripts=true
RUN npm ci

# Bake the offline IP->city dataset into the image at build time (apps/web/src/rate-limit/
# ip-location.ts never fetches it at request time). ILA_LICENSE_KEY=redist (ip-location-api's own
# default when unset — set explicitly here so the choice is visible, not implicit) downloads
# MaxMind's GeoLite2 database from the node-geolite2-redist community mirror, needing no MaxMind
# account/license key of our own. This is the always-present fallback dataset; a self-hoster or
# corporate deployer with their own MaxMind account can instead set MAXMIND_LICENSE_KEY at
# container runtime to fetch a fresh copy directly from MaxMind into a separate, persistent
# location (see deploy/docker-entrypoint.sh and deploy/README.md) - no image rebuild needed.
# ILA_FIELDS=country,region1_name,city is what actually selects the City edition of the database
# over the lighter Country-only one — country alone (this project's previous default) resolves to
# the ~7MB Country edition regardless of ILA_LICENSE_KEY. region1_name (a state or voivodeship) is
# what a registration request keeps of where it came from; the City edition carries it already,
# so it adds well under 100 KB. The same list must be in the production stage below, in
# deploy/docker-entrypoint.sh (MAXMIND_FIELDS) and in apps/web/.env.example: ip-location-api
# keeps each field list in its own data directory, so data baked with another list is not found.
# These ENV vars are re-declared in the production stage below so the running container reads the
# same, already-baked data instead of re-fetching it.
ENV ILA_LICENSE_KEY=redist
ENV ILA_FIELDS=country,region1_name,city
ENV ILA_DATA_DIR=/app/data/geoip
ENV ILA_AUTO_UPDATE=false
# ip-location-api downloads about 400 MB (a zip and the CSV files unpacked from it) to build the
# dataset. By default it keeps them in node_modules/ip-location-api/tmp, and the production stage
# copies node_modules as a whole, so they would travel into the image although the running app
# never reads them (#1853). They go outside node_modules, and the library deletes them once the
# dataset is built (ILA_DOWNLOAD_TYPE=false); the check after the prefetch fails the build if
# anything is left. Only the dataset in ILA_DATA_DIR is copied into the production stage.
ENV ILA_TMP_DATA_DIR=/tmp/geoip-download
ENV ILA_DOWNLOAD_TYPE=false
# The dataset is downloaded from a public GitHub Release. The host can refuse for a few minutes
# (#2204), so wait 15, 30, 45 and 60 seconds between five tries, and still fail after the last one.
RUN for attempt in 1 2 3 4 5; do \
      if node apps/web/scripts/prefetch-geo-db.mjs; then exit 0; fi; \
      if [ "$attempt" -lt 5 ]; then \
        echo "GeoIP prefetch attempt $attempt failed; retrying in $((attempt * 15)) seconds..."; \
        sleep "$((attempt * 15))"; \
      fi; \
    done; \
    exit 1
# Fail here, where the cause is obvious, instead of shipping the download files in node_modules.
RUN if [ -n "$(ls -A "$ILA_TMP_DATA_DIR" 2>/dev/null)" ] \
      || [ -n "$(find node_modules/ip-location-api \( -name '*.csv' -o -name '*.zip' \) -print -quit)" ]; then \
      echo "GeoIP download files were left behind by the prefetch (see ILA_TMP_DATA_DIR above)" >&2; \
      exit 1; \
    fi

RUN npx prisma generate --schema packages/db/prisma/schema.prisma --config packages/db/prisma.config.ts

# No .git dir is copied into the build context — publish-container.yml passes the real commit
# it just checked out; the admin SPA build (apps/admin/vite.config.ts) reads it from here.
ARG GIT_COMMIT=unknown
ENV GIT_COMMIT=$GIT_COMMIT
# publish-container.yml also passes the version of the tag it publishes. package.json changes only in
# the release commit, so a pre-release (0.x.y-beta.1) would show the last release without it. The admin
# SPA build (apps/admin/build-meta.ts) reads it from here; empty means the package.json version.
ARG APP_VERSION=
ENV APP_VERSION=$APP_VERSION
RUN npm run build

# docker-entrypoint.sh needs the Prisma CLI at container startup to run migrate status/deploy, so
# packages/db/package.json declares "prisma" as a runtime dependency (not devDependency); npm
# prune keeps it and its resolved transitive tree (prisma.config.ts -> @prisma/config ->
# c12/jiti/etc.) automatically, same as any other production dependency.
RUN npm prune --omit=dev

FROM node:24-bookworm-slim@sha256:2fe369e969550cde8e867afc3fe370b260140cab4a23d467074295b42163d553 AS production

# Global npm is unused at runtime (Prisma/app invoked via node directly).
# Removes bundled picomatch 4.0.3 flagged by Trivy (CVE-2026-33671).
# fontconfig + fonts-dejavu-core: debian-slim ships no fonts at all, so sharp's SVG compositor
# (apps/web/src/maps/static-map.ts, font-family "DejaVu Sans, Arial, Helvetica, sans-serif") has
# nothing to resolve glyphs against and draws the static-map attribution/placeholder text as tofu.
# `apt-get upgrade` pulls in Debian's own bookworm-security point-fixes for whatever the base
# image already shipped (e.g. libpcre2-8-0, CVE-2026-86145) - the base image tag itself only gets
# rebuilt on its own schedule, so without this an already-fixed-upstream package can still ship
# stale in our image between those rebuilds. GIT_COMMIT (already passed as a build-arg on every
# release build, publish-container.yml) is referenced in the RUN command below purely to bust
# BuildKit's own GHA layer cache (cache-from/cache-to: type=gha) on every release - a RUN
# instruction's cache key only changes when an ARG it actually references changes, so without
# this the whole line would replay verbatim from a prior release's cache whenever the Dockerfile
# and base image digest are unchanged, silently skipping both apt-get update and upgrade on every
# release after the first (bot review; see Docker's own docs on RUN cache invalidation).
ARG GIT_COMMIT=unknown
RUN echo "cache-bust for commit ${GIT_COMMIT}" \
  && apt-get update \
  && apt-get upgrade -y \
  && apt-get install -y --no-install-recommends ca-certificates fontconfig fonts-dejavu-core openssl wget \
  && apt-get autoremove -y \
  && rm -rf /var/lib/apt/lists/* \
  && rm -rf /usr/local/lib/node_modules/npm \
  && rm -f /usr/local/bin/npm /usr/local/bin/npx

WORKDIR /app

# Make the application root writable before dropping privileges; every copied path below is
# owned at copy time, avoiding a second full copy of node_modules from a recursive chown layer.
RUN chown node:node /app

COPY --chown=node:node LICENSE NOTICE THIRD-PARTY-NOTICES.md ./
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node packages/shared/package.json packages/shared/
COPY --chown=node:node packages/crypto/package.json packages/crypto/
COPY --chown=node:node packages/storage/package.json packages/storage/
COPY --chown=node:node packages/location/package.json packages/location/
COPY --chown=node:node packages/db/package.json packages/db/
COPY --chown=node:node packages/tickets/package.json packages/tickets/
COPY --chown=node:node packages/wallet/package.json packages/wallet/
COPY --chown=node:node packages/auth/package.json packages/auth/
COPY --chown=node:node packages/mailer/package.json packages/mailer/
COPY --chown=node:node packages/mailer-config/package.json packages/mailer-config/
COPY --chown=node:node packages/mail-templates/package.json packages/mail-templates/
COPY --chown=node:node packages/mail-delivery/package.json packages/mail-delivery/
COPY --chown=node:node packages/notifications/package.json packages/notifications/
COPY --chown=node:node packages/import/package.json packages/import/
COPY --chown=node:node packages/ui/package.json packages/ui/
COPY --chown=node:node apps/admin/package.json apps/admin/
COPY --chown=node:node apps/web/package.json apps/web/
COPY --chown=node:node apps/cli/package.json apps/cli/

COPY --chown=node:node --from=builder /app/node_modules ./node_modules

COPY --chown=node:node --from=builder /app/apps/web/dist ./apps/web/dist
COPY --chown=node:node --from=builder /app/apps/admin/dist ./apps/admin/dist
COPY --chown=node:node --from=builder /app/apps/cli/dist ./apps/cli/dist
COPY --chown=node:node --from=builder /app/packages/ui/dist ./packages/ui/dist
COPY --chown=node:node --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --chown=node:node --from=builder /app/packages/crypto/dist ./packages/crypto/dist
COPY --chown=node:node --from=builder /app/packages/storage/dist ./packages/storage/dist
COPY --chown=node:node --from=builder /app/packages/location/dist ./packages/location/dist
COPY --chown=node:node --from=builder /app/packages/db/dist ./packages/db/dist
COPY --chown=node:node --from=builder /app/packages/db/prisma ./packages/db/prisma
COPY --chown=node:node --from=builder /app/packages/db/prisma.config.ts ./packages/db/prisma.config.ts
COPY --chown=node:node --from=builder /app/packages/tickets/dist ./packages/tickets/dist
COPY --chown=node:node --from=builder /app/packages/wallet/dist ./packages/wallet/dist
COPY --chown=node:node --from=builder /app/packages/auth/dist ./packages/auth/dist
COPY --chown=node:node --from=builder /app/packages/mailer/dist ./packages/mailer/dist
COPY --chown=node:node --from=builder /app/packages/mailer-config/dist ./packages/mailer-config/dist
COPY --chown=node:node --from=builder /app/packages/mail-templates/dist ./packages/mail-templates/dist
COPY --chown=node:node --from=builder /app/packages/mail-delivery/dist ./packages/mail-delivery/dist
COPY --chown=node:node --from=builder /app/packages/notifications/dist ./packages/notifications/dist
COPY --chown=node:node --from=builder /app/packages/import/dist ./packages/import/dist
COPY --chown=node:node --from=builder /app/data/geoip ./data/geoip
# Raw source, not dist - reused at container startup (not just image build time) by
# docker-entrypoint.sh's "serve" branch, when MAXMIND_LICENSE_KEY is set. Only imports
# ip-location-api (already in node_modules above), so it runs standalone without a build step.
COPY --chown=node:node --from=builder /app/apps/web/scripts/prefetch-geo-db.mjs ./apps/web/scripts/prefetch-geo-db.mjs

COPY --chmod=755 deploy/docker-entrypoint.sh ./deploy/docker-entrypoint.sh

# Non-root always — no compose service (app or worker) runs as root (ADR 0043).
USER node

ENV NODE_ENV=production
# The server (apps/web/src/ops/product-version.ts) shows the same version as the admin build above.
ARG APP_VERSION=
ENV APP_VERSION=$APP_VERSION
# Read-only offline dataset baked in above (builder stage) — never re-fetched at runtime
# (ILA_AUTO_UPDATE=false below), so ILA_LICENSE_KEY isn't needed here regardless of which source
# the builder stage actually used. ILA_FIELDS must still match the builder stage exactly, since
# ip-location-api's own fieldDir-hashing (src/setting.mjs) resolves a different data directory
# than the one actually baked in and finds nothing there otherwise.
ENV ILA_FIELDS=country,region1_name,city
ENV ILA_DATA_DIR=/app/data/geoip
ENV ILA_AUTO_UPDATE=false
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1

ENTRYPOINT ["/app/deploy/docker-entrypoint.sh"]
