# Security controls: authentication and access

This page covers who can sign in to Admitto and how: roles, sessions, passwords, brute-force protection, single sign-on (SSO) and two-factor authentication. Auditors use it to check access controls. Developers use it to find the exact timeout, limit or rule before they change authentication code.

Read this page when you need to:

- see which role can do what, and how a session is created, limited and ended;
- check the password rules and the protection against guessing;
- know what Admitto does, and does not do, about two-factor authentication after an SSO sign-in.

[Back to the overview](../SECURITY-CONTROLS.md)

## Authentication and access

Staff surfaces (administration and check-in) always require authentication, and the three roles form a hierarchy.

### Role hierarchy

```mermaid
flowchart TB
    SA["superadmin @ instance\nAll events · All config · Break-glass CLI\n(multiple active grants allowed)"]
    A["admin @ organization\nOrg events · Communication and ticket sends · Guest list · Export"]
    O["operator @ event\nAssigned event only · Check-in · Item fulfilment"]
    SA --> A --> O
```

The diagram shows that a `superadmin` covers the whole instance, an `admin` covers an organization, and an `operator` covers only the event assigned to them.

**Staff surfaces** (administration, check-in) require authentication. Deployments may use:

- **Local accounts** with a password and, by default, mandatory MFA (multi-factor authentication) for admin and superadmin.
- **OIDC / SSO** (OpenID Connect, optional) alongside a local break-glass administrator account.
- **Perimeter access control** (optional): for example a corporate zero-trust gateway, VPN, or CDN access rules in front of staff URLs. This complements application RBAC (role-based access control) and does not replace it.

### Sessions

Sessions are **server-side**: the cookie holds an opaque token, and only its hash is stored in the database. Cookie flags follow common web hardening (`httpOnly`, `SameSite`, `secure` in production).

**Cleanup.**

- The Admitto **worker** purges expired or revoked session and trusted-device rows on a best-effort basis, at boot and about every 24 hours.
- Operators can also run `docker compose exec app node packages/auth/dist/cli.js purge-auth-retention --dry-run` to preview counts. Drop `--dry-run` to run it.
- The production image ships no `npm`.

#### Trusted devices after sign-out

Signing out revokes the session, but it keeps the "Remember this device" trust. Sign-out is `POST /api/auth/logout` from the staff app, or `POST /logout` from the server-rendered pages. It intentionally does **not** clear the `admitto_trusted_device` cookie or its database row.

So a **"Remember this device"** trust lasts for its full window (`trusted_device_days`, 30 days by default), however many times the user signs out and back in on that browser. Only one of these events clears it:

- the trust window expires,
- a password change,
- an MFA reset,
- an admin-initiated reset, or
- the account's own **"Forget all trusted devices"** action (My account → Two-factor authentication's options menu).

> **Shared check-in devices.** On shared operator tablets, signing out alone does not clear remembered-device trust.
>
> - The trust is scoped to that specific account (`validateTrustedDevice` rejects the cookie for a different `user_id`), so it does not carry over to whoever uses the device next.
> - It does, however, let the *same* account skip MFA again on that device until the trust window expires.

Mitigations for an instance where the same account may sign in from a device it should not stay trusted on:

- Set `trusted_device_days` to a short value, or `0` to disable the feature entirely.
- Use **"Forget all trusted devices"** or an admin-initiated reset to clear trust sooner.

#### Session idle timeout

A `full`-stage session ends when it has been idle too long, and also at its absolute lifetime. Idle time is `now - last_seen_at`, and it must stay within a configurable idle window. This limits how long a stolen or left-open admin browser tab stays authenticated. The idle window uses the same env-lock pattern as the absolute-lifetime settings.

| Role | Idle timeout env var | Idle default | Absolute default |
|------|----------------------|---------------|-------------------|
| Admin | `SESSION_IDLE_TIMEOUT_ADMIN_MS` | 30 min | 12h |
| Operator | `SESSION_IDLE_TIMEOUT_OPERATOR_MS` | 2h | 12h |

- Settings → Security warns inline when an absolute lifetime or an idle timeout is set past a sane threshold.
- The API rejects a save where the idle timeout would exceed that role's own absolute lifetime.

**The admin absolute lifetime.**

- The 12h admin default applies only while no `session_ttl` row exists. A value stored in Settings → Security is kept as it is.
- To use a different lifetime, for example 7 days, set it in Settings → Security.

#### Operator event-day session

Operator tablets get one long session on the day of their event, with no inactivity window. This is an exception to the table above. It exists for check-in tablets that sit idle between shifts and are handed to staff who are not expected to make security choices.

**Who gets it, and what they get.**

- An operator-only account (no Admin or Superadmin role in any scope) that signs in on the day of a non-archived event it is assigned to. Any sign-in method counts: password, passkey or SSO.
- One session with **no inactivity window**. It ends at the later of 06:00 the next local morning and the event's own end time.
- The session cookie is persistent, so it survives the tablet app being closed.
- Nothing is ticked or chosen at sign-in.

**What counts as the day.**

- The event's calendar day (`Event.date`, read as its UTC calendar day), from local midnight to the next local midnight in the event's own timezone.
- Admitto converts it from wall-clock time, so a 23 or 25 hour daylight-saving day still runs midnight to midnight.
- For an overnight event (end time earlier than start time), a sign-in still counts until the event ends the next morning.
- Only the moment of sign-in counts. Someone who signs in the evening before gets a normal session and has to sign in again on the day.
- A date or timezone that cannot be read means normal limits, never a longer session.
- An event has one date. An event lasting several days needs one event per day to be covered on each.

**When it is decided again.**

- When a partial session is promoted to full (MFA, forced password change).
- Admitto re-reads the role and the master switch on every request. So an Admin role granted after sign-in, or the switch turned off mid-event, puts the normal inactivity window back at once.
- The end time itself is not shortened, and a role change does not clamp it to the admin lifetime.

**What does not shorten it.**

- Like every session lifetime here, the expiry is fixed when the session is issued.
- Removing the assignment or archiving the event does not shorten a session already issued. Per-request authorization still blocks that event.
- Moving the event date does not shorten it either, and does not block access: the check-in gate checks the assignment and the archive status, not the date.
- Revoke the session from **Active sessions** if that matters.

**The master switch.**

- It is the `operator_event_day_sessions` system setting (`OPERATOR_EVENT_DAY_SESSIONS`), on by default.
- A value that is set but is not a boolean turns it off rather than leaving it on. That covers an environment value other than true, false, 1 or 0, and a hand-edited row.

**Why this is acceptable.** OWASP ASVS (Application Security Verification Standard) 7.1.1 asks for a documented, risk-based decision. The guidance considered:

- NIST SP 800-63B-4 allows up to 30 days at AAL1 (authenticator assurance level 1, password only) with an optional inactivity timeout, and 24 hours with a 1 hour inactivity timeout at AAL2. It recommends that "remember me" style persistence be limited.
- This exception stays within the AAL1 bound. It ends at most about 30 hours after sign-in (sooner for most sign-ins; later only when an overnight event itself ends after 06:00).
- Admin and Superadmin limits are unchanged.

**Accepted risk.** Operator accounts have no MFA by design (a superadmin can add the `operator` role to the required-MFA list in Settings → Security). So a lost or stolen tablet that is signed in on event day stays signed in until the end of that day or until someone revokes the session.

### Passwords and sign-in protection

Admitto checks every new password against a blocklist, never locks an account, and limits password sign-in attempts per email address.

#### Password blocklist

The password rules apply to every place a password is set or changed: first-run setup, forced change, self-service Account change, and admin-initiated create/reset. They are enforced server-side, not only by the strength meter shown while typing. The rules are:

- A password needs at least 12 characters, and it is rejected if it is on a built-in list of 143 common passwords.
- A password with few different characters is rejected, such as `aaaaaaaaaaaa` or `ababababab`. "Few" means the number of different characters is at most a quarter of the password's length and at most 6. A 12-character password therefore needs at least 4 different characters, and a long generated password such as 64 hex characters or two UUIDs is accepted.
- An ascending or descending run of six or more characters is rejected too, such as `abcdefghijkl`.

The basis is NIST SP 800-63B-4 §3.1.1.2, which requires checking candidates against a blocklist instead of relying on character-composition rules.

#### No account lockout, by design

Local password authentication never locks or disables an account after repeated failed attempts. A login-triggerable lockout on admin/superadmin accounts would itself be a denial-of-service vector on a self-hosted internal tool.

#### The per-email sign-in limit is a temporary block

The per-email limit slows guessing, and it also lets anyone who knows an address block that account for the rest of the minute.

- Password sign-in accepts 10 attempts a minute for one email address, from any client address.
- Every attempt is counted before the password is checked (see [Rate limiting](rate-limiting.md#rate-limiting)).
- After 10 attempts, even the account owner is refused with "Too many requests" until the minute is over.
- Anyone who knows an address can use up that allowance, and can repeat it.
- The limit applies to password sign-in only (`POST /login` and `POST /api/auth/login`). Passkey sign-in and SSO use other limits, per client address, so they stay available.

#### Brute-force protection and alerts

Admitto mitigates brute force with rate limits, an audit record and security alerts, instead of a lockout:

- The login rate limits (see [Rate limiting](rate-limiting.md#rate-limiting)).
- An audit record on repeated failed attempts against privileged accounts (`packages/auth/src/privileged-login-alert.ts`). Crossing the threshold emits an `auth.login.repeated_failures` (or `auth.mfa.repeated_failures`) event into the System logs live tail and writes a durable `SecurityAuditLog` row, for an operator to find on review. This record never blocks the account.

**Security alerts** (Organisation Settings → Notifications):

- Repeated failed sign-ins on an admin or superadmin account also raise a security alert: an in-app notification and an email to the organisation's admins, plus the organisation's optional Discord, Slack or generic-JSON webhook.
- Each of these channels can be switched on or off separately for each alert type (all on by default).
- The same mechanism alerts on emergency two-factor bypass use, login or security settings changes, an admin sign-in from a new country and an admin or superadmin role being granted.
- It also sends mandatory self-alerts to the account owner: a password or two-factor change, a sign-in from a new location, and a reused two-factor code.
- Repeated failed MFA codes (`auth.mfa.repeated_failures`) are audit-only and send no notification.

### Implemented in codebase

These capabilities exist in the application. They are **not** roadmap-only claims:

| Capability | Where |
|------------|-------|
| TOTP MFA (privileged roles) | `packages/auth`: MFA enrollment and verification |
| WebAuthn passkeys / security keys (enrollment, sign-in, step-up) | `packages/auth/src/mfa/webauthn.ts`; `apps/web/src/auth/mfa-html-routes.ts`, `apps/web/src/admin/account-routes.ts` |
| OIDC / SSO | `packages/auth` OIDC provider module; staff login routes in the web app |
| Local break-glass admin | Local account provider alongside OIDC |
| Emergency check-in bearer token | Off by default (break-glass). `ALLOW_CHECKIN_BEARER=true` plus a `CHECKIN_OPERATOR_TOKEN` of at least 32 characters re-enables a shared bearer token for the check-in scan/lookup API only. Rate limits are keyed per IP instead of per user |

Effective controls still depend on **customer configuration** (OIDC is disabled by default).

- Two-factor authentication is required by default for the `admin` and `superadmin` roles (`MFA_REQUIRED_ROLES`, default `admin,superadmin`). A superadmin can change the list in Settings → Security unless the environment variable locks it.
- Those users must enrol TOTP or a passkey/security key at first sign-in.
- Operator accounts have no second factor by default, because a check-in station must stay usable on event day. You can add the `operator` role to the required-role list in Settings → Security.
- Confirm that your deployment runbook matches your security policy.

### SSO and two-factor authentication

An SSO sign-in is a full session straight away. Admitto does not ask for a second factor of its own after it.

| | Local password sign-in | SSO sign-in |
|---|---|---|
| Second factor asked by Admitto for admin and superadmin | Yes, by default (`MFA_REQUIRED_ROLES`) | No |
| Who decides whether a second factor is used | Admitto | Your identity provider |

- Admitto validates the ID token and reads the subject plus the claims mapped in the provider settings (email, name, groups and phone number).
- For staff it does **not** read `acr`, `amr` or `auth_time`. So Admitto cannot tell whether the identity provider asked for a second factor. It does read `email_verified`: an address the provider says it did not verify, or one that is not a plain address, is never the email of a new account (the account keeps its internal address), and an unverified address that already belongs to an account refuses the sign-in like a verified one. (A guest's company sign-in is another flow: it does read `email_verified`, and it creates no account of staff, see [Guest company sign-in](guest-access-methods.md#guest-company-sign-in).)
- Whether administrators who sign in with SSO use one is enforced only by the identity provider, for example by a policy there.
