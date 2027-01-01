# Security Controls (Application)

This page lists the security controls Admitto supports in typical self-hosted deployments, and who owns each one: the application, deployment configuration or your own operations. Privacy officers, security reviewers and operators at mid-size and enterprise organizations should read it first, then open the detail page for the topic they audit.

Read this page when you need to:

- check which controls Admitto has, and which ones your organization must provide;
- find the role model, the optional hardening layers or the operational data protection rules;
- list what is out of product scope, and the runbook for removing an elevated role.

For **repository CI** (SAST, secret scan, container scan, SBOM), see [SECURITY.md](../../SECURITY.md). For **hosting and data residency**, see [CORPORATE-DEPLOYMENT.md](CORPORATE-DEPLOYMENT.md).

> **How to read this:** rows describe what organizations commonly require and how Admitto can be configured. They are not a checklist of what any single deployment must enable. Your runbook and environment variables define the effective control set.
>
> **`Where` column:**
>
> - **App**: built into the application.
> - **Config**: available, but you must enable or tune it in deployment settings.
> - **Operator**: customer infrastructure or process (reverse proxy, disk encryption, perimeter, runbooks).

The summary below is the overview. The detail is on one page per topic:

| You need | Read |
|---|---|
| Roles, sessions, passwords, brute-force protection, SSO and two-factor authentication | [Authentication and access](controls/authentication-and-access.md) |
| The guest registration form: legal texts, submission, address confirmation, company sign-in, the gate, companions and sensitive answers | [Guest registration](controls/guest-registration.md) |
| Every request limit and body size cap | [Rate limiting](controls/rate-limiting.md) |
| How the client IP is read behind a proxy, and the outbound request (SSRF) rules | [Reverse proxy and outbound requests](controls/network-and-outbound.md) |
| Authorization, optional hardening, data protection in operations, known limits | This page, below |

## Control areas (summary)

The table maps each common enterprise expectation to what Admitto supports and who owns it. RBAC means role-based access control, ZTNA means zero-trust network access, and MFA means multi-factor authentication.

| Area | Typical enterprise expectation | Admitto support | Where |
|------|-------------------------------|-----------------|-------|
| Authentication | Staff sign-in before admin/operator actions | Local accounts and/or **OIDC** (OpenID Connect) | App · Config |
| Authorization | Least privilege by role and event/org scope | **RBAC** (admin, operator, platform roles) | App |
| Strong auth | MFA for privileged users | **TOTP** authenticator apps, and **WebAuthn passkeys/security keys** for elevated roles (see the notes below the table) | App · Config |
| Edge access (ZTNA) | Restrict staff URLs at the perimeter, so an unauthorized request never reaches the application at all | Optional ZTNA gateway in front of staff paths (see the notes below the table) | Operator |
| Session security | HttpOnly cookies, TLS, rotation | Configurable lifetime; server-side revocation | App · Config |
| CSRF | Protect state-changing browser requests | Same-origin checks on mutating requests (behind standard reverse proxy) | App |
| Abuse prevention | Rate limits on auth, public, ops, and admin surfaces | Per-route throttling (see **Rate limiting** below; shared Redis store, required in production) | App · Config |
| Browser hardening | Clickjacking, MIME sniffing, script injection, saved copies of API answers on a shared device | Baseline security headers, a Content-Security-Policy and `Cache-Control: no-store` on API answers (see the notes below the table) | App · Config |
| Outbound fetch safety | Block SSRF from OIDC / JWKS admin actions | Hostname blocklist + DNS resolve-before-connect on outbound HTTP | App |
| Secrets | No credentials in source code | Env / secret manager; integration secrets encrypted in DB | App · Operator |
| Data at rest | Protect tickets and integration secrets | Field-level encryption for sensitive data; **disk encryption** | App · Operator |
| Transport | TLS to users | Terminated at customer **reverse proxy, load balancer, or CDN** | Operator |
| Logging | Minimise personal data in logs | Redacted identifiers in audit output; no secrets in log lines; a superadmin-only live tail of recent activity (see **System logs** in [DATA-PROTECTION.md](../../DATA-PROTECTION.md)) | App |
| Supply chain | Scans on code and container image | Documented in [SECURITY.md](../../SECURITY.md) | App |

Notes on the rows above:

- **Strong auth.** WebAuthn means FIDO2 passkeys and security keys, for example Face ID, Windows Hello or YubiKey. They are usable for enrollment, sign-in and step-up. An SSO sign-in does not use them: the identity provider decides, see [SSO and two-factor authentication](controls/authentication-and-access.md#sso-and-two-factor-authentication).
- **Edge access (ZTNA).** For example **Cloudflare Access**. The gateway verifies identity (via the same OIDC provider or its own) and device posture before it proxies the request through. It complements, and does not replace, Admitto's own RBAC.
- **Browser hardening.** Baseline headers on responses: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`, HSTS with `includeSubDomains` (without it on a guest's own address), and `X-Robots-Tag: noindex, nofollow`.
  - The staff SPA and the auth pages also get a route-specific Content-Security-Policy, with extra trusted origins configurable by a superadmin (Settings → Security).
  - The public registration page gets its own policy: scripts only with a per-response nonce (no `unsafe-inline`), `connect-src` and `form-action` limited to the page's own origin, `Referrer-Policy: same-origin`, `Cache-Control: no-store`, and Cloudflare Turnstile allowed in `script-src` and `frame-src` only when the instance has Turnstile keys.
  - That policy ignores the configurable trusted origins, so a superadmin cannot widen the trust of a page that collects personal data. The not-found answer for an unknown link and for a closed event is the same page, with no branding loaded.
- **API answers are not stored.** Every answer the application sends under `/api/` carries `Cache-Control: no-store`, so browsers and proxies are told not to keep a copy. This matters on shared devices such as check-in tablets. The live check-in stream is the one exception and sends `no-cache`.

## Authorization (RBAC)

Admitto has three roles, each scoped to **instance**, **organization** or **event**, and it checks them on API routes and staff UI entry points.

| Role | Typical use |
|------|-------------|
| `superadmin` (instance) | System configuration, integrations, user management, break-glass |
| `admin` (organization) | Import, mail, exports, event configuration |
| `operator` (event) | Event-day scanning and lookup only |

## Optional hardening (customer choice)

Organizations with stricter policies often add controls **outside** the application. The table lists the layers and examples; all of them run on customer infrastructure.

| Layer | Examples (customer infrastructure) |
|-------|-------------------------------------|
| Edge / CDN | Cloudflare, Akamai, corporate CDN with WAF |
| Reverse proxy | nginx, **Nginx Proxy Manager**, HAProxy, F5, cloud load balancer |
| Network / ZTNA | Site-to-site VPN, private link to origin, or a zero-trust access gateway (see the first note below) |
| Identity (SSO) | Entra ID, Okta, Authentik, or another OIDC provider (Organisation Settings → Identity; see the second note below) |
| Mail | Microsoft 365 / Graph, corporate SMTP relay |
| Container runtime | A read-only root filesystem, no extra Linux capabilities and `no-new-privileges` on the `app` container (see the third note below) |

- **Cloudflare Access is natively supported** (Organisation Settings → Identity). Admitto validates its JWT directly, so staff can authenticate through the gateway without a separate Admitto login prompt.
- **SSO.** Staff sign in with their existing corporate account instead of a separate Admitto password. IdP group membership maps to Admitto roles.
- **Container hardening** is optional and not in the shipped compose file. Only part of it was tried: see [Optional container hardening](../../deploy/README.md#optional-container-hardening).

Admitto is designed to sit **behind** a trusted reverse proxy (`TRUST_PROXY` and forwarded headers are documented in [`deploy/README.md`](../../deploy/README.md)). The proxy must **overwrite** `X-Forwarded-For` with the real client IP. It must never append to a browser-supplied value.

## Data protection in operations

Admitto keeps personal data out of QR codes, redacts what it logs, encrypts integration credentials, and runs with limited privilege. Some records still hold personal data on purpose, such as staff email addresses in accountability events and client IP addresses in access logs. The list gives each rule.

- **Ticket / QR payload:** opaque random identifier - no attendee name or email embedded in the QR.
- **Integration credentials** (mail, OIDC, Wallet/PassCreator, the Turnstile secret key): stored encrypted in the application database; key supplied at deploy time via environment variable.
- **Logs:**
  - They are intended for operations, not analytics.
  - Attendee-facing data (recipient addresses, import content) and secrets are never logged in full.
  - A small, named set of staff/operator accountability events (login success, admin actions) does log the acting staff member's own email address. See **Logs** and **System logs (live tail)** in [DATA-PROTECTION.md](../../DATA-PROTECTION.md) for exactly which events and why.
- **Health endpoints:**
  - `/healthz`: liveness + DB ping, rate-limited, no PII.
  - `/readyz`: token-gated detailed readiness (disabled when `OPS_HEALTH_TOKEN` is unset).
  - Both return baseline security headers. Neither exposes secrets or attendee data.
- **Frozen email delivery bodies:**
  - `EmailDelivery.rendered_html` / `rendered_subject` are nullified best-effort on the Admitto **worker** (boot + ~24h) once a delivery is terminal and older than 60 days by default.
  - `EMAIL_DELIVERY_SNAPSHOT_RETENTION_DAYS` overrides that window for the worker, `admitto retention run` and the standalone `nullify-delivery-snapshots` command alike.
  - Preview with `docker compose exec app node packages/mail-delivery/dist/cli.js nullify-delivery-snapshots --dry-run`.
- **Container privilege:**
  - The production image runs as the unprivileged `node` user (UID 1000) for `app` and `worker`.
  - Schema migration runs in the `app` container before it serves; database dumps are **not** written during migration.
  - Operators take a pre-upgrade dump, and the nightly `db-backup` service writes scheduled dumps to a volume that `app` does not mount. So a compromised application process cannot read or tamper with those dumps.

## Known scope limits (MVP)

Tell auditors plainly what is **out of product scope** today. MVP means minimum viable product, the current release scope.

- **No built-in SIEM or central log platform.** Forward container logs if you need one.
  - **System logs screen:** the in-app **System logs** screen (superadmin only, see [DATA-PROTECTION.md](../../DATA-PROTECTION.md)) is a short, in-memory live tail for day-to-day diagnostics. It is **not** a substitute for a SIEM: it holds only the last 1000 entries and is emptied on every restart.
  - **Durable exception (`SecurityAuditLog`):** a narrower, durable exception exists for sixteen auth/security event types (login, repeated-failure alerts, new-country admin login, MFA, logout, OIDC, access-denied, trusted-device, superadmin bootstrap). See **Durable security audit trail (`SecurityAuditLog`)** in [DATA-PROTECTION.md](../../DATA-PROTECTION.md).
    - It is a queryable incident-review trail, not a general-purpose log platform.
    - Rate-limit and system log signals stay ephemeral and operator-shipped, as above.
  - **Durability caveats on that trail:** it is neither complete nor permanent.
    - Persistence is best-effort. A write failure is logged but never blocks the underlying auth action, so a transient DB hiccup can leave a gap.
    - Rows are also purged after the configured retention window (30 days by default).
- No HA (high availability) or multi-region failover in the default compose topology.
- No always-on scheduler for all long-term PII purge domains yet. The retention **policy** is documented.
  - Auth-state purge, email delivery snapshot nullification, security audit log purge and in-app notification purge run on the Admitto **worker** at boot and about every 24 hours.
  - They are also available as CLI maintenance commands.
- Disk/volume encryption for PostgreSQL and Redis is an **infrastructure** control.
- No automated entropy check on `CHECKIN_OPERATOR_TOKEN` / `OPS_HEALTH_TOKEN` at boot: minimum length only (32 characters for both; a shorter `OPS_HEALTH_TOKEN` leaves `/readyz` disabled). Operators should generate them with `openssl rand -hex 32` (documented in `.env.example`).
- Rate limits are application-layer. High-volume DoS (denial of service) may still require edge WAF/CDN or network controls in front of the origin.
- **OIDC roles are reconciled at login only (JIT: roles are set when the user signs in).** Group→role mappings are fully evaluated on each OIDC sign-in, including removal of grants no longer authorized by IdP group membership.
  - If a user is removed from a group in the identity provider, an already-active elevated Admitto session persists until the next OIDC login, session expiry, or session revocation.
  - If OIDC group mappings grant admin/superadmin roles, set `SESSION_TTL_ADMIN_MS` to **8h or less** (`28800000`). This bounds the stale-session window.

### Multiple instance superadmins

Admitto allows several superadmins, and it protects the last active one from removal.

- Admitto allows more than one active `superadmin@instance` assignment (admin UI, CLI bootstrap, or OIDC group mapping).
- First-run `POST /setup` still creates exactly one user when the database is empty. Concurrent setup submissions surface `409 already_initialized` for the loser.
- Before you remove or demote a superadmin in the IdP, keep **at least two active** instance superadmins. Then OIDC reconciliation cannot leave the deployment without break-glass access.
- OIDC group sync refuses to revoke the last **active** instance-superadmin grant (`auth.oidc.superadmin_revoke_blocked` audit event). Inactive users are excluded from the floor count.

### Offboarding runbook for OIDC-managed elevated roles

Follow these steps to remove an elevated role from a user whose role comes from the identity provider.

1. Remove the user from the relevant group in the IdP **only after** another active instance superadmin exists (see [Multiple instance superadmins](#multiple-instance-superadmins)).
2. In Admitto, revoke the user's active sessions (`POST /api/admin/users/:id/revoke-sessions`).
3. On the next OIDC login, `applyOidcGroupRoleMappings` removes grants no longer authorized by current IdP group membership.
4. Immediate access removal depends on the auth mode:
   - **Session-cookie OIDC mode:** revoking sessions in step 2 is sufficient. An OIDC-sourced grant without an active session grants nothing.
   - **Cloudflare Access mode:** also remove or block the user at the Cloudflare Access / IdP policy layer. A valid CF Access JWT can authenticate staff requests without an Admitto `Session` row.

In both modes, the grant row itself is removed only on the next OIDC/CF Access reconciliation. OIDC-sourced grants cannot be removed through the manual role revoke action (`managed_by_idp`). If the grant row must disappear before the user's next authentication:

1. Temporarily remove or disable the relevant group→role mapping rule.
2. Complete reconciliation.
3. Re-enable the rule if you still need it.

### Penetration test verification (operator checklist)

Use this checklist when you repeat internal or vendor penetration tests against a staging instance.

1. **Proxy trust:** confirm NPM/nginx uses `$remote_addr` for `X-Forwarded-For`, not `$proxy_add_x_forwarded_for`, when `TRUST_PROXY=true`. Separately, confirm a request sent directly to the app (bypassing compose nginx, spoofed `X-Forwarded-*`) is **not** trusted. Its peer address falls outside `TRUSTED_PROXY_CIDRS`.
2. **Rate limits:** unauthenticated login → 429 on the 11th attempt per minute; `/healthz` → 429 after a sustained flood; MFA enroll requires a partial session and throttles repeated secret fetches.
3. **CSRF:** cross-origin `POST /api/auth/login` without a matching `Origin` → 403.
4. **AuthZ:** `GET /api/admin/events` without a session → 401.
5. **SSRF:** OIDC discover to a private IP literal is blocked; a hostname resolving to RFC1918 is blocked after the DNS check (superadmin action).
6. **Residual:** a proxy missing from `TRUSTED_PROXY_CIDRS` is taken for the client (shared rate-limit bucket). Verify that the deploy runbook lists every proxy in the chain.

Source constants: `apps/web/src/rate-limit/policies.ts` (definitions), `apps/web/src/app.ts` (wiring), `packages/auth/src/oidc/safe-url.ts`, `packages/auth/src/oidc/safe-oidc-fetch.ts`.

## Related documents

- [SECURITY.md](../../SECURITY.md): vulnerability reporting, CI controls
- [DATA-PROTECTION.md](../../DATA-PROTECTION.md): personal data handling
- [CORPORATE-DEPLOYMENT.md](CORPORATE-DEPLOYMENT.md): deployment model
- [ARCHITECTURE-FOR-AUDITORS.md](ARCHITECTURE-FOR-AUDITORS.md): scope and data flows
- [GDPR-ONE-PAGER.md](GDPR-ONE-PAGER.md): privacy summary for DPO review
