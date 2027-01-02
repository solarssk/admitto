# Security controls: rate limiting

This page lists every request limit in Admitto by surface (public, operations probes, staff admin, superadmin), plus the body size caps. Security reviewers use it to check abuse protection. Developers use it to find the exact limit before they change a route.

Read this page when you need to:

- find the limit, window and key of one route;
- retune a limit, or understand why the per-IP limits are permissive;
- check how large a request body or an XLSX import can be.

[Back to the overview](../SECURITY-CONTROLS.md)

## Rate limiting

Application throttles use a fixed window (default **60 seconds** unless noted), and an exceeded limit answers HTTP **429**.

- Each bucket resets at a fixed boundary rather than rolling continuously. So a burst straddling a window edge can allow up to roughly 2x the stated limit in the worst case. This is a common, accepted trade-off against the extra cost of a true sliding window.
- Limits apply per bucket key.
- Structured audit event: `auth.rate_limit.exceeded` (see `packages/auth` audit helpers).

**Store: Redis.**

- `REDIS_URL` (with a password of at least 16 characters) is required outside development and test. The application refuses to boot without it, so limits are shared across replicas and survive restarts.
- Only development and test runs fall back to an in-memory store per process.
- If Redis becomes unreachable while running, the store falls back to an in-memory limiter per process and logs a warning. Limits keep being enforced (per process, not shared); no route fails open or closed on this.

**Retuning limits.**

- You can change every limit below, except the check-in stream limits, with the `RATE_LIMIT_OVERRIDES` environment variable: JSON keyed by limit name, for example `{"auth:login-ip":{"max":60}}` (see `deploy/ENV.md`).
- The application reads it at startup, so a change needs the container recreated, not a new release.
- Raise the per-IP limits (sign-in, OIDC, passkey sign-in, account) when many staff share one network address, such as venue Wi-Fi or a corporate NAT.
- Loosen the per-account protections (sign-in per email, MFA and password re-check buckets) with care. They are the real brute-force defence.
- The check-in stream has its own `CHECKIN_STREAM_*` variables instead.

**Why the per-IP limits are permissive.**

- Admitto's per-IP limits (30 sign-in, 30 passkey, 60 OIDC per minute) are permissive on purpose. A venue's staff share one address, and the real brute-force defence is the per-account counters.
- That follows the published guidance:
  - The OWASP Authentication Cheat Sheet says to count failures per account, not per IP, and warns that a lockout can be abused to lock others out.
  - NIST SP 800-63B allows at most 100 consecutive failed attempts per account, which is an upper bound, not a target.
- Stream reconnects follow the usual client practice of exponential backoff with a 30 s ceiling. The request budgets are far above what that schedule can produce.

### Public and authentication

These limits protect the routes that need no session, plus the sign-in and account routes.

| Surface | Bucket | Limit / window | Auth required |
|---------|--------|----------------|---------------|
| `POST /login`, `POST /api/auth/login` | client IP | 30 / 60 s | no |
| same | normalized email | 10 / 60 s | no (see the first note) |
| `POST /api/auth/mfa/verify`, `POST /mfa/verify`, TOTP confirm | session + IP; at sign-in also the account | 10 / 15 min per proof type (see the second note) | partial session |
| `POST /api/auth/mfa/webauthn/verify` (WebAuthn login-time step) | session + IP | 10 / 15 min | partial session |
| `POST /api/auth/mfa/totp/enroll`, `POST /mfa/enroll/start` | session + IP | 10 / 15 min | partial session (`enrollment_required`) |
| `GET /api/auth/oidc/*/start`, `*/callback` | client IP | 60 / 60 s | no |
| `POST /api/auth/login/webauthn/begin`, `POST /api/auth/login/webauthn/finish` (passkey sign-in) | client IP, one bucket each | 30 / 60 s | no |
| all `/api/account/*` routes except the notification unread-count poll (see the third note) | client IP | 30 / 60 s | no (checked before the session) |
| `/t/*` (ticket), `/q/*` (QR image), `/m/*` (event static map image) | client IP | 500 / 60 s | no |
| `POST /api/wallet/webhook/passcreator/:eventId` (+ `/voided`, `/first-confirmed`) | event; client IP | 120 / 60 s per event; 600 / 60 s per IP | no session (PassCreator signature required) |
| `GET /r/:slug` (public registration form) | client IP | 300 / 60 s | no |
| `GET /legal/:eventSlug/:text` (legal text of an event) | client IP, the same bucket as the registration form's page | 300 / 60 s | no |
| `POST /r/:slug` (registration submit) | client IP; then event, after the bot challenge | 120 / 60 s; 600 / 60 s per event | no |
| `GET`/`POST /r/:slug/confirm/:token` (address confirmation) | client IP | 120 / 60 s | no |
| `GET /r/:slug/sso/start`, `GET /sso/callback` (a guest's company sign-in) | client IP, one bucket for both | 240 / 60 s | no |
| registration password check (`POST /r/:slug`, after the bot challenge) | client IP; then event, by id | 30 / 15 min; 120 / 60 s per event | no |
| registration mail to one address | address (keyed hash), whole instance | 3 / 24 h | no |
| registration mail of one event | event, counted in the database | 1000 / 24 h, or 3 per seat if that is more | no |

Notes on the rows above:

- **Per-email sign-in limit.** It runs inside the handler. Every attempt is counted before the password is checked, so a correct password is refused too once the budget is spent.
- **MFA verification.** TOTP-shaped and recovery-code-shaped attempts are tracked on separate buckets, so the combined ceiling across both is up to 20 / 15 min. At sign-in the account also has one counter per user, across all sessions and addresses.
- **Account routes.** The notification unread-count poll has its own per-user bucket, 20 / 60 s.
- **Registration limits.** The `registration:page`, `registration:submit`, `registration:confirm`, `registration:password` and `registration:sso` policies, and the inline `registration:event`, `registration:mail-recipient-first`, `registration:mail-recipient` and `registration:mail-event` limits, exist before the routes that use them.
  - `registration:page` is in use on the form's page (`GET /r/:slug`) and on the legal text pages. `POST /r/:slug` uses `registration:submit`, `registration:event`, `registration:mail-recipient-first`, `registration:mail-recipient` and `registration:mail-event` (see [Guest registration submit](guest-registration-submit.md#guest-registration-submit)). `registration:confirm` is used by the two routes of the [address confirmation](guest-registration-submit.md#address-confirmation). `registration:sso` is used by the two routes of the [guest company sign-in](guest-access-methods.md#guest-company-sign-in).
  - `registration:password` and the inline `registration:password-event` are the two budgets of the tries at an event password, which `POST /r/:slug` spends after the bot challenge, for an event whose access method is the password (see [Guest registration submit](guest-registration-submit.md#guest-registration-submit)). While bot protection is "not used", they are the same budgets, and the only brake.
  - **Per IP, generous on purpose.** The audience is staff of one company, often behind one NAT, so the per-IP numbers are high (compare `/t`, 500 / 60 s) and an IPv6 client is keyed by its /64 network. The bot challenge and the per-address mail limit are the real brakes. Raise or lower them with `RATE_LIMIT_OVERRIDES`, for example `{"registration:submit":{"max":30}}`.
  - **No slug in any key.** The slug is a caller-chosen path segment, so a bucket per slug would let anyone starve an event and create unbounded keys. The per-event ceiling (`registration:event`) is keyed by event id and is counted only after the bot challenge has passed and the event is found.
  - **Quiet when exceeded.** Page, submit, confirm and password do not write an `auth.rate_limit.exceeded` entry, because anyone can trigger them and would flush the 1000-entry system-log buffer, and that entry carries the address of the client.
    - A spent budget of the tries at an event password is worth a trace, so the route writes one line of its own, at most one an hour for an event and a budget, with the id of the event and nothing of the client or the guest.
  - **Mail per address.** Counts only the queueing of a registration mail; the registrant gets the same answer either way.
    - The budget is spent by a mail that is queued, not by a request: an address that has a place already, a full event, a refused form and a request told to try again spend nothing.
    - The address enters the store only as a keyed hash, with a prefix of its own, so it never matches the test-send tag of the same address.
    - `registration:mail-recipient-first` (10 in 24 h) counts the first mail of a new registration. `registration:mail-recipient` (3 in 24 h) counts repeats: the link again and the "registered already" notice.
  - **Mail per event.** `registration:mail-event` is the base of a count of the event's mail rows queued in the last `windowMs` (24 h) for registrations created in that time, made in PostgreSQL under the registration queue, so a restart does not reset it and guests who submit at once cannot get past it.
    - The mail that staff queue by deciding on an older registration is not counted. The cap is the larger of the base and three per seat of the event.
    - A confirmation link sent again adds no row, so the resends of an event are counted apart, with the same cap and window, in the rate-limit store (a restart of a replica resets its share, and with Redis down the limit applies per process).
    - Retune the base with `RATE_LIMIT_OVERRIDES`, for example `{"registration:mail-event":{"max":3000}}`: it moves both.
  - **Redis unreachable.** The limits keep applying per process and a warning is logged (see **Store: Redis**). They neither fail open nor fail closed. With several app replicas the effective limit is multiplied by their number until Redis is back.

### Check-in live updates (SSE stream)

The check-in stream has its own connect limits and open-stream caps, set with `CHECKIN_STREAM_*` variables. `GET /api/checkin/events/:eventId/stream` is one long-lived connection per open Check-in, Overview or Reports page.

- An archived event opens none: its pages do not open the stream, and its requests are refused.
- Connects and reconnects are limited per operator per event and per operator overall.
- The number of simultaneously open streams is capped per application process.
- Admitto reads the defaults below once at startup from the `CHECKIN_STREAM_*` environment variables (see `deploy/ENV.md`). Admitto ignores a value that is not a positive whole number, uses the default and logs a warning at boot.
- Changing them needs the container recreated, not only restarted.

| Bucket | Default | Variable |
|--------|---------|----------|
| connects and reconnects, per operator per event | 120 per window | `CHECKIN_STREAM_RATE_LIMIT_PER_EVENT` |
| connects and reconnects, per operator across events | 240 per window | `CHECKIN_STREAM_RATE_LIMIT_PER_ACTOR` |
| window | 60 s | `CHECKIN_STREAM_RATE_LIMIT_WINDOW_MS` |
| open streams, per operator per event, per application process | 6 | `CHECKIN_STREAM_MAX_CONCURRENT_PER_EVENT` |
| open streams, per operator overall, per application process | 12 | `CHECKIN_STREAM_MAX_CONCURRENT_PER_ACTOR` |

- The connect and reconnect limits use the shared rate-limit store.
- The open-stream caps are counted in the memory of each application process, not in a shared store. So with several application replicas the effective ceiling is the figure above multiplied by the number of replicas (for example 12 and 24 with two).
- When the rate limit is hit, the check-in page shows "Live updates paused briefly (too many reconnects)" and retries after about a minute. Scanning itself is not affected.

### Operations probes

Health and log-bridge probes have their own limits, keyed by client IP.

| Surface | Bucket | Limit / window | Auth |
|---------|--------|----------------|------|
| `GET /healthz` | replica + client IP | 120 / 60 s | none (liveness; runs `SELECT 1`) |
| `GET /readyz` | client IP | 10 / 60 s | `OPS_HEALTH_TOKEN` (disabled when unset) |
| `POST /api/ops/system-logs` (worker to app log bridge) | client IP | 120 / 60 s | `OPS_HEALTH_TOKEN` |

- Docker `HEALTHCHECK` uses `/healthz` only.
- With shared Redis, the limit is scoped per process (`hostname`), so replica probes are not summed into one bucket.
- External monitors receive 429 only above 120 requests per minute per source IP (per replica). A poll every 10-30 seconds is well within the limit.

### Staff admin (authenticated)

Signed-in staff routes are limited per user, with the key shown in the Bucket column. Notes and the extra test-mail budget follow the table.

| Surface | Bucket | Limit / window | Role |
|---------|--------|----------------|------|
| `POST …/import/preview` | user + event | 10 / 60 s | event admin |
| `POST …/import/commit` | user + event | 5 / 60 s | event admin |
| `POST …/template/preview`, `…/templates/:id/preview`, `…/system-templates/:name/preview` | user + event | 20 / 60 s | event admin |
| `POST …/template/test-send`, `…/templates/:id/test-send`, `…/system-templates/:name/test-send` | user + event | 5 / 60 s burst, 20 / h sustained | event admin |
| `POST /api/admin/mail-settings/test` | user | 3 / 60 s burst, 10 / h sustained | superadmin |
| `POST …/events/:eventId/mail-settings/test` | user | 3 / 60 s burst, 10 / h sustained | superadmin |
| `GET …/attendees?q=...` (search) | user + event | 120 / 60 s | admin (operators search through the check-in lookup) |
| single-attendee wallet actions (void, restore, reissue, refresh status, delete, remove from provider) | user + event | 10 / 60 s | event admin |
| bulk-attendee mutations (erase, remove, check-in, revoke check-in/items/pass, ticket type, RSVP) | user + event | 20 / 60 s | event admin |
| bulk wallet actions (void, reissue, refresh status, delete, remove from provider for a selection) | user + event | 10 / 10 min | event admin |
| event-wide wallet jobs (Push updates, Refresh status, Void active passes, Remove inactive passes) | user + event | 10 / 10 min | event admin |
| polling a background job's status (`…/import/jobs/:jobId`, `…/wallet-push`, `…/wallet-message`, `…/wallet-refresh-status`, `…/wallet-cleanup/jobs/:jobId`) | user + event | 120 / 60 s per route | event admin |
| `PATCH …/attendees/:id` | user + attendee | 20 / 60 s | event admin |
| `PATCH` and `DELETE …/attendees/:id/companion` | user + attendee (the bucket of `PATCH …/attendees/:id`) | 20 / 60 s | event admin |
| `POST …/registrations/:id/reveal` and `POST …/attendees/:id/reveal-sensitive` (show sensitive answers) | user, one bucket for both routes | 20 / 60 s and 200 / h | event admin |
| `POST …/attendees/:id/resend` | user + attendee; and per user | 5 / 60 s; 30 / h | event admin |
| bulk resend / bulk send (real sends; dry-run exempt) | user | 3 / 10 min | event admin |
| `POST …/wallet-message/send` (real send; dry-run exempt) | user + event | 10 / 10 min | event admin |
| cancel a running bulk send | user + event | 30 / 60 s | event admin |
| `POST /api/admin/users/:id/revoke-sessions` | actor + target user | 10 / 60 s | admin |
| geocoding search / timezone lookup | user | 40 / 60 s; 60 / 60 s | admin |
| live health probes | user | 5 / 60 s | admin |
| check of an event's own address ("Check now") | user | 5 / 60 s | superadmin |
| check-in scan/history | per-route keys | see `apps/web/src/rate-limit/policies.ts` | operator / admin |
| attendee export, deliveries export, reports export | user + route | 10 / h | admin |
| audit-log export, security-audit-log export | user + route | 10 / h | superadmin |
| attendee PII export | user + route | 5 / h | superadmin |

Notes on the rows above:

- **Single-attendee wallet actions.** The same bucket also covers erase and remove of one attendee whenever the event has wallet configured.
- **Bulk wallet actions.** Bulk-erase, bulk-remove and bulk-revoke-pass share this bucket whenever the event has wallet configured. All of them are capped at 100 attendees per request in that case.
- **Event-wide wallet jobs.** One background job runs per event at a time, and there is no 100-attendee cap.

**Test mail to one address.** Every test-mail route above (the three template test sends and both `mail-settings/test` routes) also shares one extra budget, on top of its own per-user/event bucket.

- The budget is **5 / hour per recipient address, instance-wide**. It is not scoped to the calling user, the event, or the route that sent the mail.
- It bounds how much test mail any single external address can receive.
- It holds even if a compromised admin session rotates between routes, events or accounts to work around the per-user/event limits above.

Every route above that can reach PassCreator is additionally paced at the outbound-call layer, not only gated at the HTTP-route layer: see [Outbound HTTP](network-and-outbound.md#outbound-http-ssrf-mitigation).

### Superadmin (identity provider UI)

The identity provider discover and test actions are limited per user and provider.

| Surface | Bucket | Limit / window |
|---------|--------|----------------|
| `POST /api/admin/identity/providers/:id/discover` | user + provider | 10 / 60 s |
| `POST /api/admin/identity/providers/:id/test` | user + provider | 10 / 60 s |

### Body size caps

Body size caps are separate from rate limits. This section lists each cap, then the extra checks on XLSX imports.

- **Import uploads:** at most 5 MB.
- **Templates:** template JSON is sized for a body field of at most 200k characters.
- **Bulk-attendee-id requests** (the mutation and wallet routes above): at most 0.5 MB, with each attendee id itself capped at 128 characters. See `apps/web/src/admin/import-api-routes.ts`, `communication-api-routes.ts`, and `apps/web/src/app.ts` (`bulkAttendeeIdsBodyLimit`).
- **Pre-authentication routes** (`POST /login`, `/api/auth/login`, `/setup`, `/mfa/verify`, `/api/auth/mfa/verify`): at most 16 KB. The three wallet webhook routes: at most 64 KB (`preAuthBodyLimit`, `walletWebhookBodyLimit`). Where a route has an IP rate limit, it runs before the cap, so oversized requests are counted too.
- **`POST /r/:slug` (registration submit):** at most 64 KB (`MAX_REGISTRATION_BODY_BYTES`), answered with `413 request too large`.
  - The order is: cross-site check, IP limiter, body cap, then the content type (`application/json`, else 415) and parsing.
  - So a chunked body without `Content-Length` is capped too, and oversized requests are still counted.
  - The cross-site check only stops browsers posting from another site. The bot challenge and the limits are the defence against scripts.
- **`POST /r/:slug/confirm/:token` (address confirmation):** at most 1 KB (`MAX_CONFIRM_BODY_BYTES`), answered with `413 request too large`.
  - Admitto never reads the body, because the form of the page has no field.
  - The order is the same as for the submit: cross-site check, IP limiter, body cap.
- **`PUT …/events/:eventId/registration/password` (event password):** at most 4 KB, answered with `400 request too large`, after the cross-site check and the sign-in. The password itself is 8 to 128 characters.
- **`PUT …/legal-documents/:ref` (legal text):** at most 512 KB (`MAX_LEGAL_BODY_BYTES`), answered with `400 request too large`, after the cross-site check and the sign-in. The text itself is limited to 100 000 characters.
- **`PUT …/registration/settings` (registration settings of an event):** at most 4 KB (`MAX_REGISTRATION_SETTINGS_BODY_BYTES`), answered with `400 request too large`, after the cross-site check and the sign-in. The body is a handful of switches and at most ten short consent keys.
- **Check-in POST routes:** the six routes are capped at 32 KB (`MAX_CHECKIN_BODY_BYTES`, in `parseScanBodyMiddleware`, after the session or token, the same-site check and the rate limit).
- **`POST /api/ops/system-logs`:** at most 64 KB (`MAX_OPS_LOG_BODY_BYTES`, after the ops token check).
- The check-in routes and `POST /api/ops/system-logs` both answer `413 request too large`.

**XLSX imports** get more checks, before and while the workbook is read:

- Admitto checks the real unpacked size (inflated with a hard output cap), not the sizes the file declares.
- Admitto counts the `<row>` and `<c>` elements in the unpacked parts before it reads the workbook. The limit is the header plus 50,000 rows and an average of 20 cells for each, counted over all sheets.
- Admitto refuses the CSV text made from the first sheet while it is built, as soon as it passes the 10 MiB text limit, not after all of it exists.
- The import reads only what an attendee list needs from a worksheet: its data validation rules and column definitions are left out.
- The workbook is read in a child process of its own:
  - one at a time (four at most are held at once, a fifth is answered with the usual 429 `too many requests`);
  - with a fixed limit on its memory (384 MiB of heap) and on its time (60 s);
  - with an empty environment and with none of the node flags of the app, so that neither an `--env-file` flag of the dev scripts nor a heap-size flag can reach it.
- A workbook that passes the checks above and still needs more, or that makes the reader itself fail, is refused with the same answer. The app is not affected, and reading the workbook does not hold up other requests.
- The process bounds what a workbook can use. It is not a sandbox.
