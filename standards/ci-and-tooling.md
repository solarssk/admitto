# CI, tests and tooling gotchas

Read when a change touches CI workflows, SonarCloud, ESLint, Vitest, workspace packages, `process.env` reads or the names in test data.

---

**SonarCloud runs CI-based analysis only.** The `sonarcloud` job in `.github/workflows/ci.yml` runs it, authenticated with a `SONAR_TOKEN` secret, and reads `sonar-project.properties`.

- Automatic Analysis (the GitHub App) is off and its config file, `.sonarcloud.properties`, has been removed. Do not recreate it. Do not assume Automatic-Analysis semantics (for example that `sonar-project.properties` is ignored) anywhere in this repo.
- The comments in `sonar-project.properties` document its gotchas directly above each property: `sonar.tests`, `sonar.exclusions`, wildcards unsupported, source/test path overlap fails the whole scan, `*.config.ts`/backfill-script coverage exclusions. Read those before editing it, not this file.
- Why Automatic Analysis could not stay, and the migration: [docs/dev/sonarcloud-ci-coverage-migration.md](../docs/dev/sonarcloud-ci-coverage-migration.md). It cannot ingest coverage at all. That is a removed product capability, not a config gap.


**The migration scan compares a pull request with its own base branch** (`MIGRATION_DIFF_BASE` in the `migration-safety` job of `ci.yml`), so a PR into a release branch checks only the migrations it adds. The release's PR into `main` has base `main`, scans all of them, and needs the label `migration-destructive-approved` for a drop.
**No production installs of unreleased feature work.** Admitto has no customer or staging deploy of WIP branches or unreleased milestone features until a tagged stable release ships.

- Do **not** invent "legacy cleanup", migration backfills, or compatibility shims for code that only ever existed on a PR branch.
- If a review says to delete dead "older builds" cleanup, delete it.

**New `process.env.X` reads must be registered in `deploy/env-catalog.json`, then regenerated.** CI's `wiki-docs` job runs `npm run docs:check`, which includes `generate-env-dictionary.mjs --check`. It scans source for env var references and fails the build if one is not in the catalog (or under its `scanIgnore`).

1. Add a catalog entry (`name`, `group`, `boot`, `consumers`, `secret`, `ui`, `summary`). Copy the shape of a sibling entry.
2. Run `npm run docs:env` to regenerate `deploy/ENV.md`.
3. Commit both files together. The check also fails if `ENV.md` is stale relative to the catalog, even when the catalog entry is present.

**A new AdminJob drain file mirroring an existing sibling (for example wallet_push → wallet_message) will likely trip SonarCloud's new-code duplication gate (max 3%).** Structural copies like `resolveEventWalletProvider` or the stale-job reclaim loop read as near-verbatim duplicates by line/token comparison, even when parallel by design.

- Extract shared pieces into their own small module (see `resolve-event-wallet-provider.ts`, `reclaim-stale-admin-jobs-by-type.ts`). Do not leave two inline copies.
- Check the SonarCloud PR dashboard (`new_duplicated_lines_density` condition). A passing local build proves nothing here, because `tsc` and vitest do not catch duplication.

**New workspace package (any kind, not only runtime): the `test-rest` job's "Run coverage" step in `.github/workflows/ci.yml` is an explicit `-w @admitto/<name>` allowlist, not a glob.**

- A package left off it never runs `vitest run --coverage` in CI. It contributes zero lines to the Codecov upload and to the SonarCloud scan's `coverage-rest` artifact.
- Its passing local suite then shows as 0% "Coverage on New Code" on every PR touching it. This looks like SonarCloud Automatic Analysis's inability to ingest coverage (`docs/dev/sonarcloud-ci-coverage-migration.md`), but the cause is different and unrelated.
- Why: on `packages/notifications`'s first PR (#1272) the package had 54 real tests and 95%+ local coverage, yet `new_coverage` showed 0%. `-w @admitto/notifications` was missing from that one `npm run coverage` command line.
- Fix: confirm locally that `npm run coverage -w @admitto/<name>` produces `packages/<name>/coverage/lcov.info`, then add the workspace flag to the list.

**GitHub Actions' `concurrency.queue: max` is not usable in this repo yet.**

- It is a real GitHub Actions feature. It lets more than one run wait `pending` in a concurrency group instead of the default `queue: single`.
- It would fix a workflow like `release.yml`, where `cancel-in-progress: false` alone does not stop a second rapid push from bumping the first push's already-queued run out of the group.
- But `actionlint` 1.7.12, the version the `actionlint` CI job pins (`.github/workflows/ci.yml`), does not recognize `queue` under `concurrency`. It fails with "unexpected key \"queue\"", a hard syntax-check failure, not a warning. No newer actionlint release exists yet.
- Before you retry: run `actionlint` against the changed workflow file (`actionlint -version` must print `1.7.12` to match the pin) and confirm it accepts `queue` as a key.

**A new column on a table that an upgrade test fills through the client fails that test in CI, and the local suite of `packages/db` cannot show it.**

- `packages/db/test/attendee-companion-migration.test.ts` builds a database at an old migration and creates rows with the current Prisma client.
- The client writes the default of every column of the current schema into the `INSERT`. A column that a later migration added fails with "The column ... does not exist", even when the test reads back only the id.
- Write such rows with SQL, as that test now does for the organisation. `Organization.guest_footer` was the first column to break it.
- Before you push a migration that adds a column, run `npx vitest run test/attendee-companion-migration.test.ts` in `packages/db`. It makes its own database, so the Prisma consent guard that stops the other suites of the package locally does not stop it.

**Renaming a Vitest project (`test.name`):** grep `package.json` scripts and CI workflows for `--project <old-name>` first. The filter is an anchored exact match, so a stale reference fails at startup ("No projects matched the filter").

**Names in tests, seeds and examples are invented.** A fixture that names a real company, venue, event or person can start a legal dispute, and a real attendee list is personal data.

- Take names from `@admitto/shared/synthetic-data`: companies, departments, people, venues and events, each keyed by a shape (one letter, 100 and 200 characters, quotes, a leading `=`, other scripts). `it.each(Object.entries(...))` puts the shape in the test title. Add a shape to the catalog rather than a one-off name.
- Microsoft's own fictional sample names (Contoso, Fabrikam, Northwind) are fine too.
- Anything you invent yourself needs a web search first. A name that looks invented can be a real brand or event.
- Email addresses and URLs use `example.com`, `example.org`, `example.net` or a subdomain of them. A service the code really calls (a sign-in provider, map tiles, a webhook) is listed with its reason in `SERVICE_HOSTS` of `packages/shared/test/fixtureAddresses.test.ts`, which fails on any other real-looking host in a test, end-to-end or seed file.
- A street, a postcode and a phone number are invented too. A real address stays recognisable after the name beside it is replaced, so replace both.
- Never copy a company, name or address from a real event, customer or acquaintance into a fixture, a comment, a screenshot or a pull request.

**Integration tests sharing a package's `*_test` database run one file at a time.** Their configs set `fileParallelism: false`.

- Cross-file failures there are leftover-state pollution, not concurrency races.
- Fix them with cleanup in the polluting file, not with `sequence.concurrent`. That option only affects tests within one file.

**After a `findBy*` that waits for a form to load, `await act(async () => {})` before typing into a date or time picker.** The picker mounts when a mocked fetch answers, outside `act()`, and on a busy runner the test resumes before its effects have run: the first `fireEvent.change` then runs them, and the picker's own effect writes its old text over what was typed. The field stays empty and the test fails ten seconds later for no bug. A picker mounted by `render` or by a click is flushed by `act` already. Proof: `openWith` in `apps/admin/test/attendees/AddAttendeeModal.test.tsx`.

**`eslint-disable-next-line` only covers the literal next line.** When the reason needs 2-3 lines of prose, put the plain `//` explanation lines first and the `eslint-disable-next-line` comment last, directly above the code it suppresses.

- Reversing that order, or splitting the explanation across lines *after* the directive, silences nothing: "next line" then points at another comment instead of the real target.
- If a lint warning appears on a line that already has a directive right above it, grep for `eslint-disable-next-line` in the middle of a multi-line comment block.

**`npm run lint` runs ESLint with an 8 GB heap on purpose** (`node --max-old-space-size=8192` in the root `package.json`).

- The type-aware rules load every package into one process and need a little over 4 GB, which is Node's default ceiling on a CI runner.
- A bump of `typescript-eslint` was enough to end the CI lint step with `FATAL ERROR: ... JavaScript heap out of memory` (exit code 134) and no lint message at all.
- If that happens again, raise the number (a public-repo runner has 16 GB). Do not split the lint or disable rules.

**SonarCloud's `NOSONAR` marker must be the first thing in its own comment on the flagged line.** Use `code // NOSONAR - reason`, or `// NOSONAR - reason` as a whole standalone comment.

- Appending ` // NOSONAR - reason` after an *already-open* `//` comment (for example after `// TODO: …`) suppresses nothing. The parser sees one comment token, but Sonar's marker only registers when NOSONAR leads it.
- Confirmed by re-checking the PR's issue list after pushing: the `role="presentation"` suppression a few lines away (NOSONAR leading its own comment) cleared, this trailing form did not.

**A comment explaining *why* two files share a deliberately-unextracted duplicate block can itself blow the `new_duplicated_lines_density` gate, even worded differently in each file.**

- SonarCloud's CPD match is computed on code tokens (comments are stripped for the comparison). The *reported* duplicate line range still includes any new line inside the matched block's span.
- So a new comment right above an already-flagged `vi.mock()`/`vi.hoisted()` block counts toward that file's "new duplicated lines", whether or not its text matches the sibling's comment.

Confirmed on two files sharing a near-identical 5-line explanation:

- Duplication density moved 19.8% → 1.4% → 3.1% as the comment was added (gate failed).
- Rewording the comment per file did not fix it (still 2.6%, most of the increase persisted).
- Trimming both comments to 1-2 lines did (down to 2.1%).

Keep any such comment as short as possible. Re-check the SonarCloud PR analysis after pushing: a comment is not free because it is not executable code.

**The dependency audit is `scripts/audit-gate.sh`, not a bare `npm audit`.** It fails on every high or critical advisory that has no unexpired entry in `scripts/audit-exceptions.json`. It runs daily (`dependency-audit.yml`, which opens an issue), on `release:` PRs and on pushes to `main`. Ordinary PRs are checked only for what they add (`dependency-review`).

- Accept an advisory only when no fix fits the dependency tree. Give the reason, including what input reaches the code if it ships in the image, and an expiry date at most one month ahead.
- Remove the entry when a fix exists. The script prints a `::notice::` once the advisory leaves the report.
- Run it locally with `bash scripts/audit-gate.sh`. Its test is `scripts/audit-gate.test.mjs`.
