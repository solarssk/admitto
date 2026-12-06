# @admitto/web

HTTP server for Admitto - Hono on Node. Wires domain packages (`@admitto/auth`, `@admitto/tickets`, `@admitto/mail-delivery`, …) into routes, cookies, rate limits, and server-rendered HTML.

Production runs from the Docker image built at the monorepo root (`Dockerfile` → `deploy/`). Local dev uses this package directly.

## Prerequisites

- Postgres (+ optional Redis) via [`infra/docker-compose.yml`](../../infra/docker-compose.yml)
- `apps/web/.env` (copy from [`.env.example`](.env.example)) with `DATABASE_URL`, `ENCRYPTION_KEY`, `BASE_URL` and the mail provider vars.
  - `npm run dev` passes `--env-file=.env`, so it requires this file (Node exits with "not found" without it) and reads no other.
  - `packages/db/.env` only serves the db scripts (`db:migrate`, `db:seed`).

## Dev

```bash
# from repo root, after db:migrate + db:seed
npm run dev -w @admitto/web
# default http://localhost:3000
```

## Build and run (without Docker)

```bash
npm run build -w @admitto/web
npm run start -w @admitto/web
```

`npm run start` loads no `.env` file at all, so export the variables first (or use the Docker image).

## Route map (high level)

| Prefix | Auth | Purpose |
|--------|------|---------|
| `/healthz` | none | Liveness + DB ping (rate-limited; Docker healthcheck) |
| `/readyz` | `OPS_HEALTH_TOKEN` (Bearer or `X-Ops-Token`; at least 32 characters) | Detailed readiness + gauges (rate-limited; disabled when the token is unset or shorter) |
| `/t/*`, `/q/*` | none | Attendee ticket page + hosted QR PNG (rate-limited); agency (Mode B) tickets use `/t/:eventSlug/a/:ref` and `/q/:eventSlug/a/:ref.png`, addressed by `public_ref` |
| `/m/:filename`, `/uploads/*` | none | Bundled mail assets (rate-limited) and uploaded branding files |
| `/r/:eventSlug` | none | Guest registration form of an event: server-rendered, one script under a per-response nonce, Cloudflare Turnstile, no cookie, rate-limited (`registration:page`). Silent until an event turns registration on: an unknown event, registration off, an archived event, an event whose access method is the password and that has none, the company sign-in while no identity provider is chosen for guests or the chosen one is off, or an event that is not ready all answer the same 404. An event whose access method is the password shows a password screen first, with the form behind it. An event whose access method is the company sign-in shows a sign-in button to a guest who has not signed in (no form, no script, no widget) and the form, with the address the provider gave locked and no Turnstile, to one who has (it reads the signed cookie of the sign-in, only for such an event). Once the event is over it says registration is closed. The slug is in the address, so it is not a secret. The page's own script sends the form as JSON (contract in `src/registration/form-contract.ts`); that request is not an API for other clients |
| `POST /r/:eventSlug` | none (Cloudflare Turnstile token in the body, cross-site check) | The registration form, sent. Limits per IP and per event (`registration:submit`, `registration:event`), a 64 KB body, `application/json` only. It judges the fields (422 with a fixed sentence per field), and the guest's companion when the event takes one (`companions`, one `{ name, answers }`; a body that has them for an event that takes none is a 400 like any body the page did not send), stores the registration and queues its mail in one transaction, and answers `200 {"ok":true}` whether the address is new or known. For an event whose access method is the password the body carries `password`, checked after the bot challenge and counted in two budgets (`registration:password` per client, `registration:password-event` per event); one that is wrong, missing or too long is `403 {"error":"access_denied"}`, whoever the guest is. A form that is not open answers the same 404 as the page; `409 full`, `429`, `503 try_again` (a lock is held) and the page's other answers are in `src/registration/submit-route.ts` |
| `/r/:eventSlug/confirm/:token` | none (the token is the credential: a registration id and its signature) | The link in the confirmation mail of a guest registration. `GET` shows a page with a button and changes nothing, because mail scanners open links; `POST`, the button, confirms the address and answers with where the registration stands (cross-site check, `registration:confirm` per IP, a 1 KB body that is never read). A token that is not signed for its registration answers the same 404 as an unknown event, before anything is read. Event over: the closed page. Contract and answers in `src/registration/confirm-route.ts` and `confirm-page.ts` |
| `GET /r/:eventSlug/sso/start`, `GET /sso/callback` (one address for the instance) | none (the flow cookie binds the callback to the browser that began it) | A guest's company sign-in (D-C4): `start` writes a row of state and sends the guest to the identity provider chosen for guests; `callback` spends the state once, validates the ID token, judges it (`sub`, the restriction to one company, the address) and sets the signed sign-in cookie. It creates no account, session or permission of staff. Rate-limited per IP (`registration:sso`), `no-store`, a redirect to the page and never to an address from the request. Any event that is not open with the company sign-in is the same 404. Order, cookies and answers in `src/registration/sso-routes.ts` and `sso-session.ts` |
| `/legal/:eventSlug/:text` | none | Published legal text of an event (privacy notice, terms, extra consent), static and rate-limited. A draft, an unknown event and an unknown text all answer the same 404 |
| `/setup`, `/change-password` | none until the first superadmin exists / session (forced change) | First-run setup, server-rendered forced password change |
| `/login`, `/mfa/*`, `/logout` | session / partial | Staff local login + MFA (TOTP, passkeys, backup codes) |
| `/api/auth/*` | varies | JSON auth API |
| `/api/auth/oidc/*` | public start/callback | OIDC login |
| `/operator`, `/operator/*` | operator session + check-in access | Operator check-in SPA (scanner, lookup, admit) |
| `/api/checkin/*` | operator | Scan validation + history |
| `/admin`, `/admin/*`, `/api/admin/*` | admin session (or verified Cloudflare Access JWT) | Staff admin SPA and its JSON API (events, attendees, mail, wallet, reports, users; superadmin-only Settings including Identity & SSO) |
| `/account`, `/api/account/*` | session | Own profile, password, sessions, MFA, notifications |
| `/api/wallet/webhook/passcreator/:eventId` (+ `/voided`, `/first-confirmed`) | signature verified against the provider's public key | PassCreator callbacks (rate-limited) |
| `/api/ops/system-logs` | `OPS_HEALTH_TOKEN` | System log ingest from the worker |

The public registration routes (`/r/*`, `/legal/*`, `/sso/callback`) serve a browser. The shape of their answers (status codes, the `error` names, the JSON of `POST /r/:eventSlug`) is not a stable contract for scripts or integrations, and it can change in a minor release.

Path classification for Cloudflare Access: [`deploy/README.md`](../../deploy/README.md#cloudflare-and-wireguard).

Staff entry smoke matrix (manual QA): [`deploy/staff-entry-smoke-matrix.md`](../../deploy/staff-entry-smoke-matrix.md).

**Rate limits and abuse controls** (full matrix for auditors): [`docs/security/controls/rate-limiting.md`](../../docs/security/controls/rate-limiting.md#rate-limiting).

## Guest page stylesheet

The guest pages (the registration form) are rendered on the server and have no bundler, so they carry a copy of the product's tokens and of the component rules they use: `src/registration/guest-page-css.generated.ts`, built from `packages/ui/src/styles`. After a change there, run `npm run guest-css -w @admitto/web` and commit the result. `test/registration/guest-page-css.test.ts` fails until you do. When a page starts to use another `at-` class, add it to `GUEST_PAGE_COMPONENT_CLASSES` in `src/scripts/guest-page-css.ts` first.

## Tests

See [`test/README.md`](test/README.md) and ADR 0015 (`test/ADR-0015-test-strategy.md`).

```bash
npm run db:test-setup   # from repo root
npm test -w @admitto/web
bash scripts/test-web-like-ci.sh   # before push when touching tests
```
