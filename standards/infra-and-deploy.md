# Docker, entrypoint and deploy gotchas

Read when a change touches the Dockerfile, `deploy/`, the entrypoint, GeoIP data or a new runtime package.

---

**Do not "fix" `docker:S8431` ("Specify either version tag or digest for image") on the root `Dockerfile`'s two `FROM node:24-bookworm-slim@sha256:...` lines by dropping the tag.** The tag+digest combination is deliberate. It comes from the OpenSSF Scorecard Pinned-Dependencies hardening (#1345/commit `00b289a7`) and matches Docker's documented recommendation.

- Dependabot's Docker updater can only resolve and bump a new digest when a tag is also present (`image:tag@digest`). A bare `image@digest` has no mutable reference for Dependabot to poll, so the pin would silently freeze forever instead of getting patch-version bumps via the `docker` ecosystem entry for `/` in `.github/dependabot.yml`.
- `.clusterfuzzlite/Dockerfile`'s digest-only `FROM` (no tag) is not a counter-example. That image is intentionally never auto-updated (see the comment above its `FROM` line). It has its own Dependabot entry for `/.clusterfuzzlite` for the rare manual bump.

SonarSource shipped a fix for this conflict, confirmed by reading the raw Discourse API response (not a summarized or fetched version) for [this community thread](https://community.sonarsource.com/t/docker-s8431-makes-dependabot-upgrades-harder-to-read-and-limits-its-features/183693). A 2026-09-08 official reply says "We've updated S8431 so tag-and-digest references no longer trigger the rule during scanner analysis in projects that contain a supported Dependabot or Renovate configuration file. SonarQube for IDE support and tag/digest consistency validation are not included in this change."

**This project still does not benefit from it as of a fresh 2026-09-18 scan.** `docker:S8431` was still open on PR #1378 at the same 2 lines, 10 days after the fix, although `.github/dependabot.yml` has a `docker` ecosystem entry for `/`.

Two dead ends were ruled out empirically:

1. It is **not** an Automatic-Analysis-vs-CI-scanner rule-engine gap. `Administration > Analysis Method` in the SonarCloud dashboard shows Automatic Analysis **off** for this project.
2. It is **not** two conflicting analyses racing each other. An earlier commit showed a second "SonarCloud Code Analysis" check (app `SonarQubeCloud`) next to the CI-based `sonarcloud` job (app `GitHub Actions`), which looked like Automatic Analysis in parallel. A fresh commit analyzed with only the CI-based job running (confirmed via the GitHub checks API, no second check present) **still** showed both `docker:S8431` findings open.

So the September 8 fix does not apply to this project's scans, for a reason not yet identified. Possible causes: how our `.github/dependabot.yml` is structured, a scanner-engine version pinned by `SonarSource/sonarqube-scan-action`'s action SHA lagging the fix, or something else.

- Do not assume either prior theory without re-verifying via `api/issues/search?componentKeys=solarssk_admitto&pullRequest=<N>&rules=docker:S8431` against a fresh scan.
- The Quality Gate passes regardless (2 code smells, non-blocking).
- Docker's SonarCloud analyzer has no inline suppression mechanism. There is no `NOSONAR`, because Dockerfile instructions cannot carry trailing comments the analyzer reads. The only way to silence it is a manual Won't Fix/False Positive action in the SonarCloud dashboard. That needs a human with access, not a PR.

**A "trust this cache marker" check needs the same validation everywhere the marker is trusted, not only on the obvious fast path.** `deploy/docker-entrypoint.sh`'s `MAXMIND_LICENSE_KEY` handling has two places that decide whether to reuse the cached GeoIP dataset instead of fetching: the unchanged-key fast path, and the fallback when a re-fetch itself fails.

- A bot review caught the fast path trusting a stale `.maxmind-key-sha256` marker without checking that the dataset file (`4-1.dat`) still existed. An operator's `rm geoip-data/*` deletes the data but leaves the dotfile marker, because a bare `*` glob skips dotfiles. Fixed by also checking `4-1.dat` there.
- A second review round caught the *second* place with the same marker-only check. The first pass missed it because nobody thinks of it first.
- When fixing "don't trust X without also checking Y", grep for every place X is checked, not only the one the report pointed at.

**`rm -rf` on a Docker bind-mount ROOT directory (not its contents) fails with "Resource busy" and crashes any entrypoint running under `set -e`.** The kernel refuses to `rmdir` an active mount point even after everything inside it is deleted.

- Confirmed with `docker run -v host:/mnt alpine sh -c 'rm -rf /mnt'` → `rm: can't remove '/mnt': Resource busy`. Confirmed also against the real `deploy/docker-entrypoint.sh` with a real bind mount, which crashed on the first successful `MAXMIND_LICENSE_KEY` fetch, not only on a rotation.
- A plain temp-directory unit test cannot catch this. `scripts/test-geoip-entrypoint.sh`'s Scenario G exists for that reason: Scenarios A-F, using an ordinary tmpdir, all passed against the broken code.
- When an entrypoint must replace a directory that a Compose `volumes:` entry might bind-mount, clear its *contents* (`find "$dir" -mindepth 1 -delete`) and move the new files in. This is not atomic: for a short time the directory is empty or holds only part of the files. Never `rm -rf` or rename over the directory itself.

**Do not document an `ip-location-api` `ILA_*` env var as something a self-hoster can set at runtime on the *published* image to change which dataset it uses.**

- The GeoIP setup bakes the dataset in at build time so the app never needs outbound network access to resolve it. `apps/web/src/rate-limit/ip-location.ts` never fetches at request time.
- `ip-location-api`'s sync `reload()` only re-downloads when no data exists at the computed path. That path is a function of `ILA_DATA_DIR`+`ILA_FIELDS` alone, not of `ILA_LICENSE_KEY` or `ILA_IP_LOCATION_DB` (confirmed in `node_modules/ip-location-api/src/setting.mjs`'s `fieldDir` computation).
- Confirmed both ways: setting `ILA_IP_LOCATION_DB=user` against an already-baked path with unchanged `ILA_FIELDS` is a **silent no-op**. It keeps using the baked MaxMind data, ignores the override and raises no error.
- Setting it against a path with no matching data (for example also changing `ILA_FIELDS` to match the country-only "user" dataset, the sensible-looking next step) triggers a **real, blocking network fetch** at every container start. That can hang indefinitely in an egress-restricted deployment.
- Put any `ILA_*` knob that changes which dataset gets used in the Dockerfile, as a build-time choice (like `ILA_LICENSE_KEY=redist` already is). Do not put it in `deploy/.env` or `deploy/README.md` as something to flip on a running container.
- `MAXMIND_LICENSE_KEY` (see `deploy/docker-entrypoint.sh`) is the one deliberate exception. It works because it fetches into its own separate directory before the app process starts, not because `ip-location-api` supports live reconfiguration safely.

**Never bind-mount a host directory directly over a path the image already bakes data into.** A bind mount to an empty (or not-yet-populated) host directory *replaces* what the image put there, for every container that starts before that host directory is first populated. Docker does not auto-copy the image's files into a bind mount the way it can for a brand-new named volume.

- The GeoIP dataset (`/app/data/geoip`) is baked in at build time from the community mirror (see `deploy/docker-entrypoint.sh`'s `MAXMIND_LICENSE_KEY` handling).
- Its optional, user-supplied MaxMind download mounts to a *different* path (`/app/data/geoip-custom`). So a deployment that never sets `MAXMIND_LICENSE_KEY`, the common case, keeps reading the baked-in data undisturbed.
- Reusing the baked-in path for a new bind mount would silently break geolocation for every self-hoster who has not opted into a custom key.

**New runtime workspace package:** the Dockerfile production stage is an explicit allowlist.

- Copy both `packages/<name>/package.json` and `--from=builder …/packages/<name>/dist` (same pattern as crypto/location/…).
- The builder already has all of `packages/`. Omitting the production COPY lines yields `ERR_MODULE_NOT_FOUND` when the container starts (CI `migration-safety`).

**An image size is quoted with its platform and its kind (unpacked or compressed), and a baseline is set only from a measured release.** `scripts/image-size-report.sh` (run by `publish-container.yml` for each platform) prints both and warns past the budget of `deploy/image-size-baseline.json`; it fails only on GeoIP build leftovers (`ip-location-api/tmp`, `GeoLite2-*.csv` or `.zip` under `/app`). Never compare an amd64 number with an arm64 one, or a compressed one with an unpacked one (a Docker Desktop arm64 build of the same commit is about 100 MB larger than the amd64 image on a NAS). To set a baseline, copy the unpacked bytes of a release from the job summary into `baselines` under the platform name, in the pull request that explains why; do not invent one.

**Schema migrations run in the `app` entrypoint (`serve`), not in a separate compose service, and the stack supports one `app` replica.** The image and the schema are one unit: a service that only some updaters (Watchtower, a Portainer redeploy) recreate must never leave new code on an old schema. `deploy/docker-entrypoint.sh` `run_migrations` is fail-fast and runs on every `app` start (a no-op when nothing is pending); `worker` waits for `app` to be healthy (`depends_on: condition: service_healthy`), and the `app` healthcheck keeps a long `start_period` so a slow backfill is not "unhealthy". Do not add a second `app` replica, an init container that runs it too, or a `migrate` service back: Prisma's advisory lock times out, and three runs at once left an invalid index (P3009, `deploy/README.md`). A deployment that needs a restricted database role or several replicas runs `docker compose run --rm --no-deps app migrate` as its own step. `scripts/test-migrate-entrypoint.sh` covers the order, a restart and a failed backfill.
**A library that only the staff SPA (`apps/admin`) imports goes in its `devDependencies`, not `dependencies`.** Vite bundles it into `apps/admin/dist`, so the production image has no use for it, but the image runs `npm prune --omit=dev` and keeps everything listed as a dependency (about 120 MiB of React, Recharts, ZXing, Leaflet, TipTap and CodeMirror before this rule). Only a package the server also loads at runtime (`@tabler/icons-webfont`, served by `apps/web/src/vendor-assets.ts`) stays in `dependencies`. Check with the reachability of server imports, not by guessing: a package the server loads but only `apps/admin` declares would be pruned and fail at start. The same holds for what the workspace packages the server loads import: `@admitto/ui` lists `react` and `react-dom` as peer and dev dependencies, which the prune does not count, so `apps/web` lists them itself (`apps/web/test/runtime-dependencies.test.ts` fails when such a peer dependency is missing).
