# Admitto deployment (Docker)

Production-oriented compose: **app + PostgreSQL + Redis + nginx reverse proxy**.

Dev/CI database stack remains in [`../infra/docker-compose.yml`](../infra/docker-compose.yml) - do not use dev creds here.

- [Deployment model](#deployment-model)
- [Minimum to boot (read this first)](#minimum-to-boot-read-this-first)
- [Edge proxy: two variants](#edge-proxy-two-variants)
- [Container registries (ghcr.io / docker.io)](#container-registries-ghcrio--dockerio)
- [Platform and image architecture](#platform-and-image-architecture)
- [Memory for the app container](#memory-for-the-app-container)
- [Quick start](#quick-start)
- [Upgrading](#upgrading)
- [Self-hosted SMTP on a private address](#self-hosted-smtp-on-a-private-address)
- [Self-hosted identity provider (SSO) on a private address](#self-hosted-identity-provider-sso-on-a-private-address)
- [GeoIP dataset: your own MaxMind license key (optional)](#geoip-dataset-your-own-maxmind-license-key-optional)
- [Container startup (entrypoint)](#container-startup-entrypoint)
- [Optional container hardening](#optional-container-hardening)
- [Container logs (what to expect where)](#container-logs-what-to-expect-where)
- [First superadmin](#first-superadmin)
- [Emergency CLI (event-day failover)](#emergency-cli-event-day-failover)
- [Nginx Proxy Manager (deep notes)](#nginx-proxy-manager-deep-notes)
- [Cloudflare and WireGuard](#cloudflare-and-wireguard)
- [Admitto worker (mail, import/export, bounce, retention)](#admitto-worker-mail-importexport-bounce-retention)
- [PostgreSQL backups (ADR 0012, ADR 0027)](#postgresql-backups-adr-0012-adr-0027)
- [Rollback runbook](#rollback-runbook)
- [Uptime Kuma (observability)](#uptime-kuma-observability)
- [TLS notes](#tls-notes)
- [Verify deployment](#verify-deployment)
- [Stop](#stop)

## Deployment model

Admitto is **self-hosted**: you run it on infrastructure you control (VPS, on-prem server, NAS with Docker, etc.). We do **not** ship a managed cloud service.

The **only supported production path** in this repo is a **Docker Compose stack**. You need **Docker Engine** (or Docker Desktop for local smoke tests) on the host; everything else runs inside containers.

Not supported:

- Bare-metal installs (Node/Postgres directly on the host)
- Kubernetes/Helm
- Serverless hosts like Vercel

What you get in `deploy/`:

| Piece | Role |
|-------|------|
| root `Dockerfile` (repo root, one level above `deploy/`) | Builds the `app` image (Node monorepo → production runtime) |
| `docker-compose.yml` | Orchestrates `app` (which also applies the migrations), `worker`, Postgres, Redis, backups, and an internal nginx proxy |
| `.env` (from `.env.example`) | Secrets and config - never committed |
| [`ENV.md`](./ENV.md) | Generated env dictionary (boot vs UI, who reads what) - regenerate with `npm run docs:env` |
| [`env-catalog.json`](./env-catalog.json) | Human summaries for that dictionary (source of truth for descriptions) |
| [`dockerhub-readme.md`](./dockerhub-readme.md) | Synced to the Docker Hub repository description on every release - not GitHub-facing docs |
| **ghcr.io image** | `ghcr.io/solarssk/admitto:X.Y.Z` - published automatically on each git tag `vX.Y.Z` |
| **docker.io image** | `docker.io/solarssk/admitto:X.Y.Z` - same image, mirrored to Docker Hub on the same tag |

TLS termination and public DNS usually sit **in front** of this stack (e.g. Nginx Proxy Manager, Cloudflare). Prefer forwarding to the compose nginx on port **8080** (Variant A below). Portainer stacks that publish the app port directly are Variant B.

## Minimum to boot (read this first)

Without these, containers exit or Health stays red. **None of them are set from the admin UI.**

| What | Where | Notes |
|------|--------|--------|
| `BASE_URL` | `.env` / stack env | Public `https://...` origin (no trailing slash). Recommended in production: without it (and without an Instance URL in Settings → General) ticket and mail links fail, and the Setup checklist stays red. |
| `ENCRYPTION_KEY` | `.env` | `openssl rand -base64 32`. Losing it loses encrypted mail/OIDC secrets. |
| `POSTGRES_*` + `DATABASE_URL` | `.env` | Passwords must match. |
| `REDIS_PASSWORD` | `.env` | Compose builds `REDIS_URL` for app and worker from this password. The `.env` URL is reference / smoke only. |
| `/backups` on **db-backup** | volume | Nightly SQL dumps (`migration_backups`). Not mounted on `app`. |
| `/app/uploads` writable by uid **1000** | volume | Branding storage. Health → file storage `not_writable` if wrong ownership. |
| `worker` service | compose | Mail drain, import/export, bounce, retention, wallet sync, event-wide wallet clean-up and wallet pass expiry. One replica. |

Copy `.env.example` → `.env`, fill the table above, then:

```bash
cd deploy
./validate-env.sh
docker compose up -d
curl -sf http://127.0.0.1:8080/healthz   # Variant A (with compose nginx)
```

Full dictionary (every known deploy var, generated from code + catalog): **[ENV.md](./ENV.md)**.

### Boot vs Settings UI

| Set in environment (boot) | Configure later in UI |
|---------------------------|------------------------|
| `BASE_URL`, encryption, DB, Redis | Organisation mail (SMTP/Graph/PA) |
| Proxy trust (`TRUST_PROXY`, `TRUSTED_PROXY_CIDRS`) | Branding, theme, support contact |
| Nightly backup dir / retention (`MIGRATION_BACKUP_DIR`, `NIGHTLY_BACKUP_*`) | OIDC / Cloudflare Access (unless env-locked) |
| Upload / emergency-export paths | Event location, weather, maps toggles |
| `OPS_HEALTH_TOKEN` (optional) | Bounce IMAP per event |

Mail can be seeded from `.env`, but most operators configure it under **Organisation settings → Mail** after `/setup`.

## Edge proxy: two variants

### Variant A - recommended (NPM → compose nginx `:8080`)

Keep the compose `proxy` service. NPM (or any TLS terminator) forwards **only** to:

```text
http://<docker-host>:8080
```

Do **not** forward NPM to `app:3000` in this variant.

In NPM:

- **SSL**: request a certificate, enable **Force SSL**.
- **Details**: scheme `http`, websockets on, block common exploits on.

In NPM **Advanced**:

```nginx
proxy_set_header Host $host;
proxy_set_header X-Forwarded-Host $host;
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-Forwarded-Proto $scheme;
```

Do **not** use `$proxy_add_x_forwarded_for` (clients could pick the first hop).

Set in `.env` (already aligned with compose in `.env.example`):

```env
TRUST_PROXY=true
TRUSTED_PROXY_CIDRS=172.28.238.0/24
BASE_URL=https://tickets.example.com
```

Optional check-in SSE (long-lived stream):

```nginx
location ~ ^/api/checkin/events/[^/]+/stream$ {
  proxy_buffering off;
  proxy_read_timeout 3600s;
  proxy_http_version 1.1;
  proxy_set_header Connection "";
  proxy_pass http://admitto_app;
}
```

(When the location is on NPM facing the published `:8080` port, `proxy_pass` should target that upstream the same way your other locations do - often `http://127.0.0.1:8080` with the path preserved.)

### Variant B - Portainer / NAS without compose nginx

Some hosts publish the app directly (e.g. `62100:3000`) and terminate TLS only in NPM. This works, but the trust boundary is thinner:

- NPM talks straight to `app`.
- So `TRUSTED_PROXY_CIDRS` must list **only** the TCP source address NPM uses, not every private Docker network on the host.

Checklist:

1. Publish **hostPort:3000** (app listens on 3000 inside).
2. NPM → `http://127.0.0.1:<hostPort>` with the same four `proxy_set_header` lines and Force SSL. A proxy of your own must accept request bodies of at least 6 MB (the bundled nginx of variant A does), or imports and font uploads end with a 413 there.
3. Env:

```env
BASE_URL=https://your.public.hostname
TRUST_PROXY=true
# NPM's actual source as seen by the app container - often the Docker bridge gateway on /32
# (e.g. 172.17.0.1/32) when NPM is in Docker, or 127.0.0.1/32 when NPM runs on the host and
# forwards to localhost. Do NOT use 172.16.0.0/12: any other container on the host's Docker
# networks could then spoof X-Forwarded-For / Host / Proto for rate limits and CSRF checks.
TRUSTED_PROXY_CIDRS=172.17.0.1/32
```

Find the right CIDR: from the app container, log or inspect the peer address of a request that came through NPM (`docker inspect <npm-container> --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}'`), or use your platform docs for host→published-port routing.

4. Keep the `db-backup` volume for nightly dumps; make uploads, emergency-exports and geoip-data writable by uid 1000 (`./scripts/init-host-dirs.sh`).
5. Run **worker** with the same secrets as `app`.
6. Prefer Variant A when you can; Variant B is for stacks that intentionally omit compose nginx.

Self-hosted LAN SMTP that resolves to RFC1918 is blocked when `NODE_ENV=production`. Opening SMTP on the public WAN is usually the wrong fix.

To allow it, list the hostname in `MAIL_PRIVATE_DESTINATION_ALLOWLIST` on **app** and **worker** (see [ENV.md](./ENV.md)).

Lab-only: stacks can instead set `ALLOW_PRIVATE_MAIL_DESTINATIONS=true` when `NODE_ENV` is not production.

---

## Container registries (ghcr.io / docker.io)

Each release tag `vX.Y.Z` triggers [`.github/workflows/publish-container.yml`](../.github/workflows/publish-container.yml). It pushes the same multi-arch image (`linux/amd64` + `linux/arm64`, one digest) to two registries. One Trivy CRITICAL gate per platform runs before the tags are published. The tags are:

```text
ghcr.io/solarssk/admitto:X.Y.Z      docker.io/solarssk/admitto:X.Y.Z
ghcr.io/solarssk/admitto:X.Y        docker.io/solarssk/admitto:X.Y      # minor line (e.g. 0.3)
```

A pre-release tag such as `vX.Y.Z-beta.1` is published under its own tag only (`X.Y.Z-beta.1`), with no `X.Y` line. See [VERSIONING.md](../VERSIONING.md#pre-releases-beta-and-rc).

- `ghcr.io` is the primary/documented registry below.
- `docker.io` is an equivalent alternative, useful where Docker Hub is easier to reach or already allowlisted (e.g. some `docker login`-free NAS UIs default to it).

Pick one, pin `ADMITTO_IMAGE` to it, and pull:

```bash
cd deploy
cp .env.example .env
# Set secrets, then pin the release image (version without leading v). Either registry works:
# ADMITTO_IMAGE=ghcr.io/solarssk/admitto:X.Y.Z
# ADMITTO_IMAGE=docker.io/solarssk/admitto:X.Y.Z

docker compose pull app
docker compose up -d --no-build
```

`docker.io` is a public repo, no login needed to pull. For `ghcr.io`, only log in if the package is **private**:

```bash
echo "$GITHUB_PAT" | docker login ghcr.io -u YOUR_GITHUB_USER --password-stdin
# PAT needs read:packages
```

Public repo → package is usually public; private repo → configure package visibility under GitHub **Packages**.

### Build on the server (alternative)

Omit `ADMITTO_IMAGE` or leave the default `ghcr.io/solarssk/admitto:local` - compose builds and tags locally:

```bash
docker compose up -d --build
```

## Platform and image architecture

**Target runtime:** Linux containers. Official base images (`node:24-bookworm-slim`, `postgres:16`, `redis:7`, `nginx`) are multi-arch, but the **`app` image must match the CPU of the machine that runs it**.

| Build where | Image CPU | Typical use |
|-------------|-----------|---------------|
| GitHub Actions, `main` push (`docker-build` job in `ci.yml`) | `linux/amd64` | CVE drift check only, not published |
| GitHub Actions, release tag (`publish-container.yml`) | `linux/amd64` **+** `linux/arm64` (multi-arch manifest) | **Published ghcr.io / docker.io releases** - Docker pulls the matching one automatically |
| Your production server (`docker compose build` on the host) | Same as the host | First deploy or air-gapped |
| Apple Silicon Mac (`docker compose build` locally) | `linux/arm64` | Dev/smoke only - **do not** push that image to an amd64 VPS |

**Why it matters:** `prisma generate` runs at image build time and embeds a native query-engine binary for the build platform. An `arm64` image on an `amd64` server (or the reverse) will fail at startup.

**Practical rule:** build on the server you deploy to, or cross-build explicitly:

```bash
docker build --platform linux/amd64 -f ../Dockerfile -t admitto-app ..
```

We have not tested or documented Synology ARM vs Intel paths separately - pick the platform flag that matches your NAS/CPU.

### Image size

Two sizes are quoted for the image, and they are not the same thing. **On disk** (`docker image inspect`, the unpacked size) is what the image takes on the host.

**Pulled** (compressed) is what a `docker pull` transfers, and Docker does not pull a layer the host already has, so an upgrade usually transfers far less than the full image. The two platforms (`linux/amd64`, `linux/arm64`) are measured on their own and are never compared with each other.

Each release build prints both sizes of both platforms in the job summary of `publish-container.yml`, and refuses an image that still holds the GeoIP download files.

### Why the Prisma tooling stays in the one image

`app` and `worker` run the same image on purpose, and `app` applies the migrations itself. The migration step needs the Prisma CLI (`node_modules/prisma`, about 41 MiB), its schema engine (`@prisma/engines`, 24 MiB) and two packages the CLI loads at start (`@prisma/dev`, 19 MiB, and `@prisma/studio-core`, 43 MiB). Together with the packages only those pull in, the CLI side is about 160 MiB of the 1.6 GB on disk.

A separate migration image would save that in the app image, but every host would pull a second image of the same size and the two tags would have to stay in step at each upgrade. The migration and the app would no longer be one tested unit. Measured on a release image, that costs more than it saves, so the split is not made.

Only three packages can go without breaking `migrate status` and `migrate deploy`: `@electric-sql/pglite`, `@prisma/streams-local` and `@prisma/query-plan-executor`, about 34 MiB in all (checked on a fresh database). They are not removed, because deleting folders from `node_modules` breaks silently when a Prisma update starts to load one of them. `@prisma/dev` and `@prisma/studio-core` cannot go: the CLI fails to start without them. Revisit this when Prisma makes them optional.

## Memory for the app container

**Give `app` at least 1 GB of memory. 2 GB is comfortable, and worth it if you import big attendee files.**

The compose file sets no memory limit, so `app` can use all the memory of the host. To set a limit, use `mem_limit` in the compose file or the memory setting of a container manager such as Portainer.

| What | Memory | Source |
|---|---|---|
| `app` doing nothing | about 0.37 GB | one lab run in a 640 MiB container (reported) |
| Reading an XLSX file with 50,000 rows and 5 columns | adds about 0.3 to 0.4 GB | a test (measured) |
| `app` during such an import | about 0.55 GB in total | the same lab run (reported) |

- An import is limited to 50,000 data rows and 5 MB. A file with more columns needs more memory.
- Excel files are read one at a time, in a separate process that is held to a fixed amount of memory.
  - Reading a file takes at most about 0.5 GB more than `app` uses otherwise.
  - A file that would need more is refused (with the "too many rows" answer) instead of being read, so it cannot take `app` down.
- A file over the limits is refused before it is read in full, but it is still opened far enough to be counted.
- Only `app` reads Excel files. `worker`, `db` and `redis` do not. The memory of `worker` was not measured.
- `app` has `restart: unless-stopped`. If it runs out of memory and stops, Docker starts it again. A request that was running at that moment fails and has to be repeated.

### How much memory Node.js uses for its heap

Node.js keeps its working data in a heap.

- It sets the heap limit to about 55 percent of the memory it may use, and never more than about 2.2 GB.
- Without a limit, it counts the memory of the host.

Measured with the official Node 24 image:

| Memory limit of the container | Heap limit |
|---|---|
| 640 MB | 368 MiB |
| 1 GB | 560 MiB |
| 2 GB | 1120 MiB |
| 4 GB or more | 2240 MiB |

## Quick start

1. Copy the example file:

   ```bash
   cd deploy
   cp .env.example .env
   ```

2. Edit `.env`:

   - `POSTGRES_PASSWORD`: generate it with `openssl rand -hex 32`.
   - `REDIS_PASSWORD`: generate it with `openssl rand -hex 32`. Compose sets `REDIS_URL` for app and worker.
   - `ENCRYPTION_KEY`: generate it with `openssl rand -base64 32`.
   - `DATABASE_URL`: use the same password as `POSTGRES_PASSWORD`.
   - `BASE_URL`: `https://tickets.example.com` in production, `http://127.0.0.1:8080` for a local smoke test.
   - `EMAIL_PROVIDER`: one of `smtp`, `graph`, `powerautomate` (the production paths). Populate only the mail section for that provider.

   About `export_only`:

   - It is a dev/test dry run only, and it requires a runtime `exportSink`; `npm run dev` wires one automatically.
   - A production deploy must use a real provider (default in `.env.example`: `smtp`).
   - If `EMAIL_PROVIDER=export_only` slips into production anyway, boot logs a warning but does not exit. Mail sends fail at runtime until a real provider is configured.

3. Validate the configuration:

   ```bash
   ./validate-env.sh
   ```

4. Prepare the host directories:

   ```bash
   ./scripts/init-host-dirs.sh
   ```

5. Start the stack:

   ```bash
   docker compose up -d --build
   ```

6. Check that the app answers:

   ```bash
   curl -sf http://127.0.0.1:8080/healthz
   ```

The app listens on port 3000 **inside** the compose network only. Use the proxy on `127.0.0.1:8080`.

## Upgrading

Before every upgrade, take a **manual database backup** (see [PostgreSQL backups](#postgresql-backups-adr-0012-adr-0027)). Then:

```bash
cd deploy
./validate-env.sh
docker compose pull app worker           # or set ADMITTO_IMAGE to the new tag
docker compose up -d
docker compose logs app                  # check what schema changes / backfills this upgrade applied
curl -sf http://127.0.0.1:8080/healthz
```

Migrations apply in the `app` container, before it starts the web server. `docker compose up -d` waits until `app` is healthy (or fails), and `worker` starts only after that, so the migration log is already available by the time the command returns. Check it every upgrade, not just when something looks wrong:

- `app` and `worker` are the only application containers. The image and the database schema always move together: a new `app` never serves on a schema its own migrations have not reached.
- The migration step runs again on every start of `app`. When nothing is pending it does nothing, and it ends with `migrate: startup tasks complete`. A long upgrade can keep `app` in `starting` for a few minutes (`start_period` is 300 s).
- There is **no** automatic pre-migration dump anymore; the nightly `db-backup` service is the automated baseline only, not a substitute for the manual backup above.
- **Guest registration and a rollback.** The quick way to stop taking registrations is to turn the registration mode of each event off: the guest form then answers the one 404 and nothing is lost.
  - A roll back to an older image is Case A of the [Rollback runbook](#rollback-runbook): the old app runs on the newer schema, but it has no guest form and does not read the registrations already taken. Going back to a backup (Case B) loses the registrations taken after it.
  - Backups hold registrations, also of guests who were never accepted, like any other attendee data.
- If the log says `failed migrations detected`, a migration stopped halfway. See [After a P3009 error](#after-a-p3009-error).

`validate-env.sh` checks:

- placeholders,
- secret lengths,
- `BASE_URL` (`https://` on production hosts), and
- `DATABASE_URL` / `POSTGRES_PASSWORD` consistency.

Two more things to know:

- A missing, passwordless or stale reference `REDIS_URL` produces a warning, because Compose overrides it from `REDIS_PASSWORD` for app and worker.
- The app container also fails fast at boot if `REDIS_URL`, `ENCRYPTION_KEY`, or `BASE_URL` are misconfigured.

### After a P3009 error

Prisma is the tool that changes the database in each release. It records every migration in the `_prisma_migrations` table. If a migration stops halfway, Prisma keeps it as unfinished and refuses to run anything else. Then the migration step in `app` fails, and `app` exits and restarts in a loop without serving; `worker` is not started.

**What you see**

- `docker compose logs app` says `failed migrations detected` and lists the migration (`Following migration have failed`).
- Running `prisma migrate deploy` by hand prints the error code **P3009**.

One way to get here is to run more than one migration at the same moment, for example a second `app` on the same database (see [Container startup](#container-startup-entrypoint)).

**Use the steps below only in this case**

- The failed migration is `20260807110000_add_webauthn_credential_columns`.
- Its unique index, `UserMfaMethod_webauthn_credential_id_key`, was left invalid.

This is the one case seen in a lab test. The steps worked once there. The automated tests do not cover them. The steps change the database by hand, so **take a backup first** (see [PostgreSQL backups](#postgresql-backups-adr-0012-adr-0027)).

```mermaid
flowchart TD
    A["app stops with<br/>'failed migrations detected'"] --> B{"Is the failed migration<br/>20260807110000?"}
    B -- no --> R["Do not use these steps.<br/>Go back to your backup<br/>and the previous image"]
    B -- yes --> C{"Does step 1 list<br/>an invalid index?"}
    C -- no --> R
    C -- yes --> D["Do steps 2 to 4"]
```

If you are not in this case, go back to your backup and the previous image instead ([Rollback runbook](#rollback-runbook), case B).

1. **Check the state.** Both commands only read. The log names `20260807110000_add_webauthn_credential_columns`, and the query lists `UserMfaMethod_webauthn_credential_id_key`.

   ```bash
   cd deploy
   docker compose logs app | tail -n 40
   docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
   SELECT c.relname AS invalid_index
   FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
   WHERE NOT i.indisvalid;
   SQL
   ```

2. **Build the index again by hand.** Send the two statements one at a time, as below. One `-c "...; ..."` string with both would fail, because PostgreSQL does not allow `CONCURRENTLY` inside a transaction block.

   ```bash
   docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' <<'SQL'
   DROP INDEX CONCURRENTLY "UserMfaMethod_webauthn_credential_id_key";
   CREATE UNIQUE INDEX CONCURRENTLY "UserMfaMethod_webauthn_credential_id_key"
     ON "UserMfaMethod" ("webauthn_credential_id");
   SQL
   ```

3. **Tell Prisma that the migration is done.**

   ```bash
   docker compose run --rm --no-deps app node node_modules/prisma/build/index.js migrate resolve \
     --applied 20260807110000_add_webauthn_credential_columns \
     --schema packages/db/prisma/schema.prisma --config packages/db/prisma.config.ts
   ```

4. **Start `app` again.** It applies the migrations that are still pending and then serves. The log shows `migrate: startup tasks complete`.

   ```bash
   docker compose up -d
   docker compose logs app | tail -n 5
   ```

## Self-hosted SMTP on a private address

Mail destinations (SMTP host, Power Automate URL host, bounce IMAP host) are blocked when they are
or resolve to loopback / RFC1918 / link-local / carrier-grade NAT (100.64.0.0/10, including
Tailscale) / cloud-metadata addresses. That protects production
from SSRF via Settings UI.

If your MTA is only reachable on the LAN (for example AdGuard rewrites `mail.example.lan` to
`192.168.x.x`), set an explicit allowlist on **both** `app` and `worker`:

```bash
# deploy/.env - exact hostnames or IP literals, comma-separated
MAIL_PRIVATE_DESTINATION_ALLOWLIST=mail.example.lan
```

Then configure that same hostname in Organisation / Event mail settings. Do **not** set
`ALLOW_PRIVATE_MAIL_DESTINATIONS=true` in production (it is ignored when `NODE_ENV=production`).

Connecting through your public WAN IP from inside Docker often fails (no hairpin / port closed);
prefer the LAN hostname on the allowlist instead of opening SMTP on the internet.

## Self-hosted identity provider (SSO) on a private address

Outbound OIDC Discover / Test / login / JWKS (and later SAML metadata fetches that share the same
guard) block private / loopback / link-local destinations in production. If your IdP is only on
the LAN (for example AdGuard rewrites `auth.example.lan` to `192.168.x.x`), allowlist every
distinct hostname used by Issuer and endpoints on **app**:

```bash
# deploy/.env - exact hostnames or IP literals, comma-separated (all SSO providers share this list)
SSO_PRIVATE_DESTINATION_ALLOWLIST=auth.example.lan
```

HTTPS is still required. Register the Redirect URI after the first provider save
(`https://<Instance URL>/api/auth/oidc/<provider-id>/callback`). See [ENV.md](./ENV.md) and the
Wiki Identity and SSO page.

## GeoIP dataset: your own MaxMind license key (optional)

Admitto resolves IP addresses to a country and city (Logs & Audit, Active sessions, new-location sign-in alerts) using MaxMind's GeoLite2 database.

**Default.** The database is baked into the image at build time from the [node-geolite2-redist](https://github.com/sapics/node-geolite2-redist) community mirror. No MaxMind account is needed, whether you pull the published `ghcr.io`/`docker.io` image or build your own.

**With your own license key.** If you have a MaxMind GeoLite2 license key (a real, auditable license relationship with MaxMind - useful where your organisation's compliance process expects that over a community mirror), set `MAXMIND_LICENSE_KEY` in `deploy/.env` and restart the stack. No image rebuild is needed, and it works with the published image too:

```bash
# deploy/.env
MAXMIND_LICENSE_KEY=YOUR_MAXMIND_LICENSE_KEY
```

```bash
docker compose up -d
```

**What happens at startup.**

- `docker-entrypoint.sh` fetches a fresh GeoLite2 City database directly from MaxMind into `./geoip-data` (a bind mount, initialised by `./scripts/init-host-dirs.sh` like `uploads`/`emergency-exports` above) and caches it there.
- A later restart with the same key reuses that download instead of re-fetching it.
- While it fetches, the container needs about 400 MB of free space for the files the download unpacks to. They are kept in the container's own storage, not in `./geoip-data`, and are deleted when the fetch ends, whether it worked or not.
- After an upgrade that changes which fields the dataset keeps (0.8 adds the region), the first start fetches the database again once, even with an unchanged key, because the app only finds data of its own field list. Later restarts reuse the new download.
- A failed fetch (bad key, network issue) falls back to the last good download rather than breaking startup. On a first-ever failed fetch, with no earlier download, it falls back to the built-in community-mirror dataset.
- Remove `MAXMIND_LICENSE_KEY` and restart to go back to the default community-mirror dataset.

**In Portainer.** Add `MAXMIND_LICENSE_KEY` under the stack's **Environment variables**, then **Update the stack**. It is the same flow as any other setting here: no build-secret or compose-file editing needed.

## Container startup (entrypoint)

`app` applies the migrations itself, then serves. `worker` runs the same image (`deploy/docker-entrypoint.sh`, different `command:`) and starts only once `app` is healthy, so it never runs on an old schema.

**Run one `app` at a time.**

The compose file has one `app` service, and that is the supported setup. Every start of `app` runs the migration step.

Do not start several `app` containers, or any other container that runs the migration step, on the same database at the same moment. Examples:

- scaling `app` to more than one replica
- two stacks that share one database
- a CI step that runs twice

In a lab test on a fresh database, running the migration step several times at once went wrong:

- **2 at once:** one of them failed with a deadlock. The database was still complete.
- **3 at once:** migration `20260807110000_add_webauthn_credential_columns` failed. It ends with `CREATE UNIQUE INDEX CONCURRENTLY`. Prisma kept it as unfinished and the index stayed invalid, so every later run stopped at that migration (Prisma error P3009).

This comes from one lab test. The automated tests do not cover it. If it happens to you, see [After a P3009 error](#after-a-p3009-error).

**Why the migrations run in `app`.** The image and the schema are one unit: a new `app` cannot start on a schema its own migrations have not reached, even when something replaces only the `app` container (an updater, a Portainer redeploy).

The price is that `app` needs the database rights to change the schema, and that the stack supports one `app` replica.

A setup that needs a separate, restricted database role for the web server, or several replicas, should run `docker compose run --rm --no-deps app migrate` as its own step before the rollout.

**Every service runs as the unprivileged `node` user** (UID 1000 in the official Node image).

**Before the first `docker compose up`**, prepare host bind mounts. Compose creates missing paths as
**root-owned**, which breaks emergency CLI export and branding uploads until ownership is fixed:

```bash
cd deploy
./scripts/init-host-dirs.sh
# or manually: mkdir -p emergency-exports uploads geoip-data && chown 1000:1000 emergency-exports uploads geoip-data && chmod 700 emergency-exports
```

**The migration step** runs **fail-fast** at the start of `app` (any step fails → `app` exits nonzero, restarts and never serves). The same steps run alone with `docker compose run --rm --no-deps app migrate`:

1. `prisma migrate status` - detect pending migrations (text parse; connection errors abort with a clear log)
2. `prisma migrate deploy` - idempotent schema migrations (automatic; operators never run this by hand)
3. Idempotent backfills (safe to re-run; throw if DB/schema incompatible)

- **`app`** runs the migration step above, then execs `node apps/web/dist/src/index.js`.
  - It runs no retention on boot.
  - It has no filesystem access to backup dumps.
  - Before it execs, when `MAXMIND_LICENSE_KEY` is set, the entrypoint refreshes the GeoIP dataset (see [GeoIP dataset](#geoip-dataset-your-own-maxmind-license-key-optional)).
- **`worker`** (same image, `command: ["worker"]` → `admitto worker`) runs:
  - product retention (auth sessions and trusted devices, mail delivery snapshots, security audit log, in-app notification history);
  - bounce ingest and mail drain;
  - import/export jobs;
  - the wallet jobs (bulk push, wallet messages, Remove from provider clean-up, status refresh, registration sync, expiry sweep).
- Keep exactly one worker replica. The process uses session advisory locks, so a mistaken second replica skips overlapping jobs rather than double-running them.
- `DATABASE_URL` must use direct PostgreSQL or a session-mode pooler that pins each connection to one backend. Transaction/statement-mode pooling does not support the session locks used by worker jobs and per-delivery ownership. See [Delivery ownership](../packages/mail-delivery/README.md#delivery-ownership).

Operator upgrade procedure: see [Upgrading](#upgrading) above.

Schema change policy (expand-contract, CI guard): [packages/db/README.md](../packages/db/README.md#schema-change-policy).

For one-off CLI commands (bootstrap, MFA reset, emergency export):

- The entrypoint passes through `node …` after checking that `EMERGENCY_EXPORT_DIR` is writable (see below).
- `npm`/`npx` are not available in the production image.

## Optional container hardening

For a deployment that faces the internet, you can make the `app` container stricter. This is optional. The shipped compose file does not do it.

Add these keys to the `app` service of your stack, or put them in a `docker-compose.override.yml` next to `docker-compose.yml`:

```yaml
services:
  app:
    read_only: true
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    tmpfs:
      - /tmp
```

**Tried once**

- `read_only: true`, `cap_drop: [ALL]` and `no-new-privileges:true`
- `tmpfs` for `/tmp`, `/app/emergency-exports`, `/app/uploads` and `/app/data/geoip-custom` (the test had no volumes and no `MAXMIND_LICENSE_KEY`)
- Result: the container stayed healthy. `/healthz`, password sign-in, the staff app and the worker loops worked.

**Not tried**

- the migration step that `app` runs at start (the test was made before it moved there)
- uploading a branding image (it uses the `sharp` library)
- exports written to real volumes

**Different from the test.** In the shipped compose file, those three directories are bind mounts. A read-only root filesystem leaves bind mounts writable, so the example does not list them as `tmpfs`. That combination was not tried either.

**With your own MaxMind key, `read_only: true` stops the app as is**

- When `MAXMIND_LICENSE_KEY` is new or changed, the entrypoint downloads the dataset into `/app/data/geoip-custom.staging`. That directory sits next to the bind mount `/app/data/geoip-custom`, and its parent `/app/data` is part of the read-only filesystem. So `mkdir` fails and the container exits (the entrypoint uses `set -e`).
- This happens on a first start with a key and after every key change. A restart with the same key, when the dataset is already in the mount, writes nothing there and works.
- It was reproduced by running the entrypoint's own function in a read-only container: `mkdir: can't create directory '/app/data/geoip-custom.staging': Read-only file system`, exit code 1.
- Choose one:
  - Leave `read_only: true` out.
  - Put the live and the staging directory under one writable mount. Replace the `./geoip-data:/app/data/geoip-custom` line of the `app` service with `./geoip-data:/app/geoip`, and set `MAXMIND_DATA_DIR=/app/geoip/live`.
    - The staging directory is always `$MAXMIND_DATA_DIR.staging`, so it becomes `/app/geoip/live.staging`, inside the same mount. The files the download unpacks to (`$MAXMIND_DATA_DIR.download`, about 400 MB while a fetch runs) sit there too, so keep that much room on the mount. In the same test, `mkdir` then worked in a read-only container.
    - A real download with a key was not tried.

Test it on a stack that is not in production first. After the first start, read `docker compose logs app`.

## Container logs (what to expect where)

Per-container stdout, by design (SECURITY-CONTROLS: logs are operational - no PII, secrets, or tokens; no built-in SIEM):

| Container | What its logs show |
|-----------|--------------------|
| `app` | The migration log first (ends with `migrate: startup tasks complete`), then `Admitto web running at …`, then the JSON access log (see below), plus sparse JSON events (import, upload, `/readyz` auth failure, SPA client errors) |
| `worker` | `[worker:<job>] <timestamp> …` lines for heartbeat, mail drain, registration mail (`registration_mail`, counts only), import/export jobs, bounce ingest, and retention (boot + ~24h) |
| `proxy` | Nginx access/error log (image default) - includes client IPs; rotate/limit via Docker logging options if kept long-term |
| `db-backup` | `[db-backup] …` prefixed lines per nightly dump |
| `db` / `redis` | Image defaults (Postgres startup/checkpoints, Redis notices) |

**The `app` access log** is one JSON line per request: method, redacted path, status, `duration_ms`, client `ip`, plus a `ref` hash for ticket/QR paths. It is written when `LOG_HTTP_REQUESTS=1` (compose default).

**Decision (issue #237):** the `app` access log is the supported way to see request activity in Portainer/`docker logs`. It deliberately trades some detail for privacy:

- **Excludes** user agents, cookies, and query strings.
- **Includes** the client IP on every request, staff or anonymous, since the app already reads it to key its rate limiter on the same routes (see [DATA-PROTECTION.md](../DATA-PROTECTION.md) for the exact rule and retention).
- **Redacts** ticket/QR paths as `/t/[redacted]` and `/q/[redacted]` so tokens never reach stdout, alongside a short one-way `ref` hash so repeated hits on the same participant's link are recognizable across lines.
- **Leaves** the event slug in `/r/<slug>` as it is: a slug is public (it is in the link a guest gets). The confirmation link `/r/<slug>/confirm/<id>.<signature>` is redacted to `[redacted]` and carries a short `ref` hash.
- **Skips** successful `/healthz`/`/readyz` probes (Docker healthcheck fires every 10s); failing probes are logged.
- **Omits** attribution: request-level *attribution* (who did what) stays in the DB audit log, not here.

Disable with `LOG_HTTP_REQUESTS=0` in `deploy/.env`.

## First superadmin

On a **fresh database** (no users), open the app URL - you are redirected to **`/setup`**
automatically (`/`, `/login`, and other staff paths send you there until the first account exists).

Create the break-glass superadmin in the browser: email, display name, and password (min. 12
characters). After submit you enroll MFA, then the in-app setup wizard runs (mail, branding, first
event).

**CLI bootstrap** remains for break-glass recovery when the web UI is unavailable:

```bash
docker compose run --rm app node packages/auth/dist/cli.js bootstrap-superadmin \
  --email admin@example.com
```

Additional instance superadmins can be assigned in the admin UI (Users) or via OIDC group mappings.
Before demoting a superadmin in your IdP, ensure at least one other **active** instance superadmin
remains - see the OIDC offboarding runbook in [SECURITY-CONTROLS.md](../docs/security/SECURITY-CONTROLS.md).

## Upgrading stored secrets to purpose-bound encryption

Existing mail credentials, event wallet API keys, the bounce-mailbox IMAP password and the
notification webhook URL keep working after an upgrade and are re-encrypted when saved again. To
upgrade all of them at once, run the one-off command (preview first; it exits 1 if a value cannot be
decrypted, and leaves such values untouched):

```bash
docker compose run --rm app node packages/db/dist/scripts/rebind-secret-contexts.js --dry-run
docker compose run --rm app node packages/db/dist/scripts/rebind-secret-contexts.js
```

Take a database backup first and do not roll back to an older release afterwards: upgraded values
cannot be read by it.

## Emergency CLI (event-day failover)

When the admin SPA or scanner is down, use the unified emergency binary (same production `app` image - `npm`/`npx` are not available):

```bash
docker compose run --rm app node apps/cli/dist/index.js --help
```

### Look up and admit

```bash
# Manual lookup + admit (staging drill before the event)
docker compose run --rm app node apps/cli/dist/index.js checkin lookup --event <eventId> --query "jan kowal"
docker compose run --rm app node apps/cli/dist/index.js checkin admit --event <eventId> --attendee-id <attendeeId>
```

**Pre-event drill:** on staging, admit at least three test attendees using only `checkin lookup` → `checkin admit` and verify `AttendeeActionLog` / admitted status in admin.

### Paper backup list (CSV)

- Use `EMERGENCY_EXPORT_DIR` (a node-writable bind mount), **not** `/app/uploads` or `/backups`. (`/uploads/*` is served without auth; `/backups` is only on the `db-backup` sidecar volume.)
- Run `./scripts/init-host-dirs.sh` on the host first if a fresh deploy created root-owned `emergency-exports/`.
- The file lands on the host at `deploy/emergency-exports/` (bind mount, not web-accessible). The CLI writes mode 0600.

```bash
docker compose run --rm app node apps/cli/dist/index.js attendees export --event <eventId> --out /app/emergency-exports/emergency-attendees-<eventId>.csv --operator-email super@example.com
```

### Privacy request: erase personal data

Use this while the admin UI/API is down: find the ids first, preview with `--dry-run`, then run it for real.

- `attendees find` only reads. It lists up to 20 people in every event (add `--event <eventId>` for one) with the event id and the attendee id. It also works for an archived event (`checkin lookup` does not).
- `attendees erase` asks you to type yes. It exits 2 when a wallet pass is still at the provider (run it again to retry).

```bash
docker compose run --rm app node apps/cli/dist/index.js attendees find --query "<name or email>"
docker compose run --rm app node apps/cli/dist/index.js attendees erase --event <eventId> --attendee-ids <attendeeId>[,<attendeeId>...] --operator-email super@example.com --dry-run
docker compose run --rm app node apps/cli/dist/index.js attendees erase --event <eventId> --attendee-ids <attendeeId>[,<attendeeId>...] --operator-email super@example.com
```

### Retry failed mail

```bash
docker compose run --rm app node apps/cli/dist/index.js mail retry-failed --event <eventId>
```

### Session break-glass

These are destructive. They require confirmation or `--yes`, and `--operator-email` for audit.

```bash
docker compose run --rm app node apps/cli/dist/index.js sessions revoke --user admin@example.com --operator-email super@example.com
docker compose run --rm app node apps/cli/dist/index.js sessions purge --all --yes --operator-email super@example.com
```

### Auth break-glass and retention

`reset-mfa` and `generate-emergency-recovery` accept only a `superadmin@instance` account and prompt for its password on stdin (use a terminal or pipe it in; never pass it on argv).

```bash
docker compose run --rm app node apps/cli/dist/index.js auth reset-mfa --email super@example.com
docker compose run --rm app node apps/cli/dist/index.js auth generate-emergency-recovery --email super@example.com
docker compose run --rm app node apps/cli/dist/index.js retention run --operator-email super@example.com
```

### Orphaned branding uploads (dry run first)

```bash
docker compose run --rm app node apps/cli/dist/index.js storage gc --operator-email super@example.com --dry-run
```

### Legacy per-package CLIs

- `packages/auth/dist/cli.js` and `packages/mail-delivery/dist/cli.js` remain for bootstrap and low-level retention.
- Product-automated retention runs on the Admitto **worker**.
- `admitto retention run` combines auth + mail snapshot + security audit log + notification + export/import job file cleanup + erased wallet pass retry in one audited command for manual/on-demand use.

## Nginx Proxy Manager (deep notes)

Start with **[Edge proxy: two variants](#edge-proxy-two-variants)** above (headers, SSL, Portainer) to configure NPM. This section is the trust-model detail behind those steps for Variant A - why each header/CIDR rule exists, in case something doesn't add up:

- **NPM must overwrite `X-Forwarded-For`** with the real client IP, never append (`$proxy_add_x_forwarded_for` would let a client spoof an earlier hop). Compose nginx (`deploy/nginx/default.conf`) uses `real_ip` from loopback/docker peers, then forwards a **single** `$remote_addr` to the app.
- **Use `$http_host`, not `$host`,** when the public URL uses a non-default port (e.g. local smoke on `:8080`), so the CSRF origin check matches the browser's `Origin` header.
- **Admitto takes the rightmost `X-Forwarded-For` hop that is not inside `TRUSTED_PROXY_CIDRS`** ([`client-ip.ts`](../apps/web/src/rate-limit/client-ip.ts)) when `TRUST_PROXY=true`.
  - Entries to its left were supplied by the client, so an appended chain cannot make a client pick its own rate-limit bucket.
  - With a single-hop header (the overwriting setups above) that is simply the one hop.
  - A chain of several trusted proxies works as long as each of them is listed in `TRUSTED_PROXY_CIDRS`. A proxy missing from it is taken for the client, and everyone behind it shares one rate-limit bucket.
  - If any hop isn't a valid IP, the app falls back to the TCP remote address (see [SECURITY-CONTROLS.md](../docs/security/SECURITY-CONTROLS.md)).
- **Compose nginx trusts only two RealIP peers,** `127.0.0.1` (NPM on the host → `127.0.0.1:8080`) and `172.17.0.1` (the default Docker bridge gateway, for NPM running in Docker), set in `deploy/nginx/default.conf`.
  - If NPM reaches the host through a different address, add that one address there - never widen it to a whole RFC1918 range.
- **The app itself only honours `X-Forwarded-*`** when the direct TCP peer is inside `TRUSTED_PROXY_CIDRS` ([`trust-proxy.ts`](../apps/web/src/rate-limit/trust-proxy.ts)): the compose `internal` subnet for Variant A, or NPM's exact source `/32` for Variant B (never a broad Docker RFC1918 range).
- **`$scheme` is `https`** on the public NPM vhost; compose nginx forwards that value so CSRF checks see HTTPS.

## Cloudflare and WireGuard

Key points for this deployment model:

- Path classification (what stays bypass vs Access-protected)
- Origin invariant: reachable only via Cloudflare or WireGuard tunnel
- Pre-linking staff identities and selecting the direct OIDC source before enabling `CF_ACCESS_ENABLED`

Public attendee and guest paths must stay bypassed at Cloudflare: `/t/*`, `/q/*`, `/legal/*`, the guest registration pages `/r/*`, and, when guests sign in with the company's identity provider, `/sso/callback`. That last one is the single return address of the instance, outside `/r/`: the provider sends the guest's browser there, so an Access policy on it stops the sign-in.

**Upgrading to 0.8 behind Cloudflare Access:** add `/r/*`, `/legal/*` and `/sso/callback` to the bypass before you turn registration on. Without it a guest is sent to the identity provider's sign-in and the form is unreachable, and Admitto shows no error.

Every path an anonymous caller reaches, in one table (everything else stays behind Access):

| Path | Why it is public |
|------|------------------|
| `/t/*`, `/q/*`, `/m/*` | Ticket page, QR image, images in mail |
| `/r/*` (GET and POST) | The guest form, its confirmation link and its company sign-in start |
| `/sso/callback` | The return address of the company sign-in |
| `/legal/*` | The legal texts of an event |
| `/assets/*`, `/uploads/*`, `/vendor/*`, `/favicon*`, `/apple-touch-icon*` | Files the public pages load |
| `/api/wallet/webhook/passcreator/*` | Callbacks of the wallet provider (signature checked by Admitto) |
| `/healthz` | Liveness probe (`/readyz` is token-gated and may be bypassed too) |

**The visitor's address.** Admitto keys its limits on the client IP and sends it to Turnstile. It takes the rightmost `X-Forwarded-For` hop that is not in `TRUSTED_PROXY_CIDRS`, and it does not read Cloudflare's `CF-Connecting-IP`. With Cloudflare in front, the proxy next to Admitto must put the visitor's address into `X-Forwarded-For` (not the address of a Cloudflare edge), or every guest behind one edge shares one limit. Check it in the access log (`ip`) from a known address.

## An event's own address for guests (checklist for IT)

A superadmin can give an event an address on the organisation's own domain, such as `summit.example.com`. Guests then get every link on that name, and the panel is not reachable there. Admitto does not issue the certificate, change DNS or send traffic to the name before it is checked. These steps are yours.

**Start only when the superadmin has saved the address** (Event settings, **General** tab, card **Address for guests**). Then do the steps in order and ask the superadmin to select **Check now**.

1. **DNS.** Create a CNAME from the event address to the address of the instance (`instance_host` in the registration settings answer, the same host the panel uses).
2. **HTTPS.** Serve a valid certificate for exactly this name on your edge or proxy. The proxy passes the original host on: `Host`, or `X-Forwarded-Host` when `TRUST_PROXY=true` and the proxy is listed in `TRUSTED_PROXY_CIDRS`. The nginx of the compose stack already sets `X-Forwarded-Host`.
3. **Gateway or Cloudflare Access.** The guest address needs a bypass (no sign-in) for these paths:

   | Path | What it is |
   |------|------------|
   | `/` (the root, exactly) | The address on its own: it sends the guest on to the form of the event |
   | `/r/*` | The form, its company sign-in and the confirmation link |
   | `/sso/callback` | The return address of the company sign-in |
   | `/legal/*` | The legal texts of the event |
   | `/t/*`, `/q/*`, `/m/*` | The ticket page, the QR image, the images in mail |
   | `/assets/*`, `/uploads/*`, `/vendor/*` | Page files and uploaded branding |
   | `/favicon*`, `/apple-touch-icon*` | Icon files |
   | `/.well-known/admitto-domain-check` | The proof the check asks for |

   Everything else on the guest address, apart from the paths above, answers the same public 404: the panel, `/login` and `/api/*` are not served there. On the main address of the instance, `/r/*` and `/sso/callback` must be public too, because older links and the sign-in of events without an own address use them.
4. **Company sign-in (identity provider).** List `https://<instance host>/sso/callback` and one `https://<event address>/sso/callback` for each event address that uses the company sign-in among the provider's allowed redirects. It is one entry per address, never one per event, and never `/r/<slug>/sso/callback`. The superadmin's sign-in settings screen shows the full list (`redirect_uris`), addresses that are not verified yet included. A sign-in begun before the change fails closed and the guest starts again (state lives 10 minutes).
5. **Turnstile.** Add the event address to the hostnames of the Turnstile widget. Without it guests on that address fail the challenge.
   - This applies to events whose way in is the link or the password, and not when a Superadmin switched the bot check off in Organisation settings (then there is no widget and no call to Cloudflare, and this step and the egress rule below do not apply).
   - The `app` container also needs outbound HTTPS to `challenges.cloudflare.com` (the server-side check of every submit): where a firewall filters egress, allow that host, or the form answers 503.
6. **Check.** The check reaches `https://<event address>/.well-known/admitto-domain-check` from the server. Its result is one of `ok`, `dns_failed`, `tls_failed`, `wrong_target`, `unreachable` or `not_verifiable_from_server`; what each means and what to do is in [Registration access](../docs/wiki/14-Registration-Access.md). Admitto repeats the check every day. The first `ok` turns guest links on the address on. A later failure only warns (a warning on **Event settings → Registration** and the Health row **Event addresses**); guests are not sent back to the main address.
7. **HSTS.** The application is the only owner of `Strict-Transport-Security`: the nginx of the compose stack adds none. On the instance's address the application sends `max-age=31536000; includeSubDomains`; on a guest address it sends `max-age=31536000` without `includeSubDomains`, because the name belongs to your domain tree and a page of ours must not pin HTTPS for all of it.
   - Do not add an HSTS header with `includeSubDomains` in a proxy or CDN for guest addresses. An answer the proxy makes itself (for example a 502 while the app restarts) carries no HSTS.
   - Before you turn a verified address on, read the response headers (an error too) of the guest address and of the instance: `curl -sI https://<event address>/r/<slug>` and `curl -sI https://<event address>/nothing-here` must show `Strict-Transport-Security: max-age=31536000` once, and the same on the instance's address must end in `; includeSubDomains`.

8. **Place the address on a domain you control end to end.** Guest cookies are host-only, but a taken-over sibling subdomain can set a cookie for the parent domain ("cookie tossing") and so get around the login CSRF protection of the company sign-in. Put the event address on a domain whose sibling subdomains you trust.
9. **Company sign-in: map `claim_email` to an attribute the directory administrator controls.** If it maps to an attribute users can edit themselves (not verified), someone can give another person's address as their contact address, take that address's place in the event and receive the ticket.
   - Admitto refuses `email_verified: false` and accepts a missing `email_verified` claim (Microsoft Entra ID does not send it). Map the claim to a managed attribute and limit who may sign in to an event with an event claim, for example `tid` or a group.
10. **Sensitive answers are not encrypted by the application.** Answers to sensitive questions (for example health) are stored in the database as they are. Require disk and database encryption and restrict access to backups.
11. **Path rules and backslashes.** Admitto 0.8 with `@hono/node-server` 2.1.6 or newer answers 400 to a request with a raw backslash in the path. Older versions read `\` as `/`, so a path rule on a proxy that passes the backslash on unchanged (nginx does) could be bypassed. Do not downgrade this version.
12. **Let the proxy accept only your own host names.** Admitto does not reject an unknown `Host`: a request for a name it does not know is answered like a request for the instance's own address.
    - Nothing in the answer repeats the host and links in mail never take it from the request, but the panel's sign-in page would then be reachable under any name that points at your proxy.
    - List the instance host and the event addresses in the `server_name` of the edge or proxy (or in its allow list) and refuse the rest.
13. **Raise the sign-up limits if many guests share one address.** One internet address may send 120 sign-ups a minute, and one event takes 600 a minute in all (`registration:submit` and `registration:event`). A company that sends its people out through one address, or an event that opens at a fixed minute, can reach them. Retune them with `RATE_LIMIT_OVERRIDES` (see [ENV.md](ENV.md)) and recreate the container.
14. **Keep the database close to the application.** An event takes sign-ups one at a time, and each one holds the event for several database round trips.
    - With the database on the same machine, 500 guests in a minute are all accepted. At a round trip of about 10 ms, the same minute can answer about half of the guests "try again" (nothing is saved for them and nobody is registered twice).
    - Place the database in the same network as the application, not across a slow link.

Do not attach a certificate, DNS change or bypass to an address the superadmin has not entered: only a superadmin sets or changes it.

## Admitto worker (mail, import/export, bounce, retention)

Compose runs a dedicated **`worker`** service (same image as `app`, `command: ["worker"]`). It:

- Records a `BackgroundWorkerHeartbeat` (Settings → Health → Background worker)
- Drains the mail queue
- Runs async import/export `AdminJob`s
- Drains the wallet `AdminJob`s (bulk push, wallet messages, Remove from provider clean-up, status refresh), runs the wallet registration sync and the wallet expiry sweep
- Polls enabled bounce mailboxes
- Runs product retention (including in-app notification history) on boot plus about every 24 hours

```bash
docker compose logs -f worker
```

Local development (without compose worker): `npm run worker` from the repo root.

Manual one-off retention (audited CLI; not required when the worker is healthy):

```bash
docker compose exec app node apps/cli/dist/index.js retention run --operator-email super@example.com
```

Or the per-package CLIs:

```bash
docker compose exec app node packages/auth/dist/cli.js purge-auth-retention
docker compose exec app node packages/mail-delivery/dist/cli.js nullify-delivery-snapshots
docker compose exec app node packages/auth/dist/cli.js purge-security-audit-log
```

`purge-security-audit-log` defaults to a 30-day window; override with
`SECURITY_AUDIT_LOG_RETENTION_DAYS` (see `.env.example`).

Failed worker job ticks log `FAILED` but do not stop the loop - check `docker compose logs worker`
after deploy. Without a running worker, bulk mail stays queued and bounce/retention do not run.

## PostgreSQL backups (ADR 0012, ADR 0027)

**Before every upgrade (required):** the stack does not dump the database before `migrate deploy`.
Take your own restore point immediately before pulling a new image:

```bash
cd deploy
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' \
  | gzip > "../backup-pre-upgrade-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
```

Copy upgrade backups offsite when possible (ADR 0023). Practice restore on a non-production database
before the first large event.

**Automatic (nightly):** the `db-backup` sidecar writes `nightly-<UTC>.sql.gz` to the
`migration_backups` volume (14-day retention via `find -mtime`). Verify after first deploy:

```bash
docker compose logs db-backup
docker compose exec db-backup sh -c 'ls -la /backups/nightly-*.sql.gz'
docker compose exec db-backup sh -c 'gzip -t /backups/nightly-*.sql.gz'
```

**Bounce ingest:**

- **Where it runs:** inside the **`worker`** (not a separate sidecar).
- **Timing:** the worker wakes on a short tick; per-event **Check every**
  (`poll_interval_minutes`) decides when each enabled event is due. Soft Settings → Health treats
  a successful run as stale after the larger of 2× Check every and 2× the worker tick (floored at
  15 minutes).
- **What it writes:** each run writes `last_run_*` for the Event settings card and that Health
  row.
- **Health-token routing:** when `OPS_HEALTH_TOKEN` is set, compose also points
  `BOUNCE_INGEST_APP_URL=http://app:3000` (or `ADMITTO_INTERNAL_URL`) so each run can append
  `mail_bounce_ingest_*` lines to Settings → Logs (mail).
- **`/readyz` gauges:** exposes soft `bounce_ingest_*` gauges (never alone a 503).
- **Liveness check:** worker liveness for operators is the Settings → Health **Background
  worker** row (DB heartbeat), not a bounce-only container HEALTHCHECK.

Nightly dumps on the host volume are **not** a full disaster-recovery strategy - copy offsite per
ADR 0023 (S3, rsync, or your backup tool). The offsite copy is yours to set up.

**Manual (ops milestones):** run from the `deploy/` directory. Postgres credentials come from the **db container env** (compose `.env`), not your host shell - use `sh -c` so `$POSTGRES_USER` / `$POSTGRES_DB` expand inside the container:

```bash
# Pre-import
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > backup-pre-import.sql

# Post-import
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > backup-post-import.sql

# Post-send (after mail batch)
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > backup-post-send.sql

# Post-event
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > backup-post-event.sql
```

Test a restore on a non-production database before the first large event.

## Rollback runbook

`prisma migrate deploy` is forward-only - the database always rolls **forward**.
App rollback is a separate operation and covers the vast majority of incidents.
If the migration step in `app` stopped with a failed migration, see [After a P3009 error](#after-a-p3009-error).

### Case A - bad app code, schema is fine (the common case)

Additive migrations keep the new schema backward-compatible with the previous app image.
Roll back by pointing at the previous image tag - **no DB operation needed, no data loss, ~30 seconds**.

**Portainer:** Stack → edit image tag → redeploy.

**CLI:**

```bash
# in deploy/.env: set ADMITTO_IMAGE to the previous tag, e.g. ghcr.io/solarssk/admitto:X.Y.Z
docker compose pull app && docker compose up -d app
```

This works for any number of skipped versions - all intermediate migrations are additive
(enforced by CI), so the old app runs safely against a newer schema.

### Case B - a bad migration destroyed or corrupted data (disaster only)

Stop the app and worker, **empty the target database**, restore from your **pre-upgrade backup** or a
**nightly dump** on the `migration_backups` volume, then redeploy the previous image.

- Nightly dumps and the manual `pg_dump` shown above are plain SQL (no `--clean`).
- Replaying into a database that already ran the bad migration will hit existing tables/types and can leave a **partial** schema. That is not a true rollback.
- So you must drop and recreate the application database first.

```bash
docker compose stop app worker

# List nightly dumps on the migration_backups volume (or use your host backup-pre-upgrade-*.sql.gz)
docker compose exec db-backup sh -c 'ls -lt /backups/nightly-*.sql.gz'

# Empty target DB (credentials from the db container env - same pattern as manual backups above)
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1 \
  -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '\''$POSTGRES_DB'\'' AND pid <> pg_backend_pid()" \
  -c "DROP DATABASE IF EXISTS \"$POSTGRES_DB\"" \
  -c "CREATE DATABASE \"$POSTGRES_DB\" OWNER \"$POSTGRES_USER\""'

# Replay a nightly dump (replace timestamp; or pipe backup-pre-upgrade-*.sql.gz from the host instead)
docker compose exec -T db-backup sh -c 'gunzip -c /backups/nightly-<UTC>.sql.gz' \
  | docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1'

# in deploy/.env: set ADMITTO_IMAGE to the previous tag, e.g. ghcr.io/solarssk/admitto:X.Y.Z
docker compose pull app && docker compose up -d app worker
```

- Without a pre-upgrade or nightly dump you cannot roll the database back. Case A (image-only rollback) still works when the schema change was additive and the old app tolerates the new schema.
- Practice this on a non-production database before the first large event.

### Case C - the schema needs fixing after a bad migration

Do **not** reverse the migration. Ship a new corrective (additive) migration in the next release.

### Invariant

Every app release must run correctly against **both** the previous and the new schema (expand-contract).
That is what makes Case A - image rollback without touching the DB - safe by default.

## Uptime Kuma (observability)

Set `OPS_HEALTH_TOKEN` (at least 32 characters, for example `openssl rand -hex 32`) in `deploy/.env` (see `.env.example`).

- `/readyz` is **disabled** (404) until a valid token is set.
- A wrong token gets 401.
- `/readyz` allows 10 requests per minute per client IP (429 above that), so poll it no faster than every 10 seconds per monitor.

| Monitor | URL | Notes |
|---------|-----|-------|
| Basic up/down | `GET /healthz` | Expect HTTP 200 and body keyword `ok` (no auth). Rate-limited (120/min per IP) - do not poll faster from a single monitor source. |
| Critical readiness | `GET /readyz` | Header `Authorization: Bearer $OPS_HEALTH_TOKEN` or `X-Ops-Token: $OPS_HEALTH_TOKEN`; HTTP **503** = critical failure |
| DB | same `/readyz` | JSON-query: `$.checks.database.status == "ok"` |
| Redis | same `/readyz` | JSON-query: `$.checks.redis.status == "ok"` (or `disabled` when Redis not configured) |
| Mail queue | same `/readyz` | JSON-query: `$.gauges.email_deliveries_failed_retryable < 50` (adjust threshold) |

`/readyz` may sit on the Cloudflare Access bypass list - it is token-gated, not CF-protected. Docker `HEALTHCHECK` stays on `/healthz` only.

## TLS notes

- **Cloudflare public:** CF terminates TLS; origin can use HTTP on the internal/docker path (Full strict with origin cert is also supported).
- **WireGuard on-site:** trusted network path; local Admitto login still enforces admin TOTP.
- Compose nginx listens on HTTP `:8080` bound to loopback by default.

## Verify deployment

```bash
curl -sf http://127.0.0.1:8080/healthz    # expect {"status":"ok"}
curl -sf http://127.0.0.1:8080/login -o /dev/null -w '%{http_code}\n'  # expect 200
# POST /login through the proxy must not return 403 (CSRF); wrong credentials → 401 + error copy
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:8080/login \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  -H 'Origin: http://127.0.0.1:8080' \
  -d 'email=nobody@example.com&password=wrong'   # expect 401, not 403
# Port 3000 must NOT respond on the host (stop local `npm run dev` first if it binds :3000):
curl --connect-timeout 2 http://127.0.0.1:3000/healthz && echo unexpected || echo ok
```

## Stop

```bash
docker compose down
# docker compose down -v   # destroys postgres volume
```
