# Security controls: authentication and access

Who can sign in and how: roles, sessions, passwords, brute-force protection, single sign-on (SSO) and two-factor authentication.

[Back to the overview](../SECURITY-CONTROLS.md)

## Authentication and access

### Role hierarchy

```mermaid
flowchart TB
    SA["superadmin @ instance\nAll events · All config · Break-glass CLI\n(multiple active grants allowed)"]
    A["admin @ organization\nOrg events · Communication and ticket sends · Guest list · Export"]
    O["operator @ event\nAssigned event only · Check-in · Item fulfilment"]
    SA --> A --> O
```

**Staff surfaces** (administration, check-in) require authentication. Deployments may use:

- **Local accounts** with password and mandatory MFA for admin and superadmin (by default).
- **OIDC / SSO** (optional) alongside a local break-glass administrator account.
- **Perimeter access control** (optional) - e.g. corporate zero-trust gateway, VPN, or CDN access
  rules in front of staff URLs. This complements, but does not replace, application RBAC.

### Sessions

Sessions are **server-side**: the cookie holds an opaque token, and only its hash is stored in the database. Cookie flags follow common web hardening (`httpOnly`, `SameSite`, `secure` in production).

**Cleanup.**

- Expired or revoked session and trusted-device rows are purged best-effort on the Admitto **worker** (at boot and about every 24 hours).
- Operators can also run `docker compose exec app node packages/auth/dist/cli.js purge-auth-retention --dry-run` to preview counts. Drop `--dry-run` to run it.
- The production image ships no `npm`.

#### Trusted devices after sign-out

Signing out (`POST /api/auth/logout` from the staff app, or `POST /logout` from the server-rendered pages) revokes the session. It intentionally does **not** clear the `admitto_trusted_device` cookie or its database row.

So a **"Remember this device"** trust lasts for its full window (`trusted_device_days`, 30 days by default), however many times the user signs out and back in on that browser. It is cleared only by one of:

- the trust window expiring,
- a password change,
- an MFA reset,
- an admin-initiated reset, or
- the account's own **"Forget all trusted devices"** action (My account → Two-factor authentication's options menu).

> **Shared check-in devices.** On shared operator tablets, signing out alone does not clear remembered-device trust.
>
> - The trust is scoped to that specific account (`validateTrustedDevice` rejects the cookie for a different `user_id`), so it does not carry over to whoever uses the device next.
> - It does, however, let the *same* account skip MFA again on that device until the trust window expires.
>
> Mitigations for an instance where the same account may sign in from a device it shouldn't stay trusted on:
>
> - Set `trusted_device_days` to a short value, or `0` to disable the feature entirely.
> - Use **"Forget all trusted devices"** or an admin-initiated reset to clear trust sooner.

#### Session idle timeout

A `full`-stage session ends once `now - last_seen_at` exceeds a configurable idle window, as well as at its absolute lifetime. This limits how long a stolen or left-open admin browser tab stays authenticated. The idle window uses the same env-lock pattern as the absolute-lifetime settings.

| Role | Idle timeout env var | Idle default | Absolute default |
|------|----------------------|---------------|-------------------|
| Admin | `SESSION_IDLE_TIMEOUT_ADMIN_MS` | 30 min | 12h |
| Operator | `SESSION_IDLE_TIMEOUT_OPERATOR_MS` | 2h | 12h |

- Settings → Security warns inline when either an absolute lifetime or an idle timeout is set past a sane threshold.
- The API rejects a save where the idle timeout would exceed that role's own absolute lifetime.

**The admin absolute lifetime.**

- The 12h admin default only applies while no `session_ttl` row exists. A value stored in Settings → Security is kept as it is.
- An instance that wants a different lifetime, for example 7 days, sets it in Settings → Security.

#### Operator event-day session

An exception to the table above, for check-in tablets that sit idle between shifts and are handed to staff who are not expected to make security choices.

**Who gets it, and what they get.**

- An operator-only account (no Admin or Superadmin role in any scope) that signs in, by any method (password, passkey or SSO), on the day of a non-archived event it is assigned to.
- One session with **no inactivity window**. It ends at the later of 06:00 the next local morning and the event's own end time.
- The session cookie is persistent, so it survives the tablet app being closed.
- Nothing is ticked or chosen at sign-in.

**What counts as the day.**

- The event's calendar day (`Event.date`, read as its UTC calendar day), from local midnight to the next local midnight in the event's own timezone.
- It is converted from wall-clock time, so a 23 or 25 hour daylight-saving day still runs midnight to midnight.
- For an overnight event (end time earlier than start time), a sign-in still counts until the event ends the next morning.
- Only the moment of sign-in counts: someone who signs in the evening before gets a normal session and has to sign in again on the day.
- A date or timezone that cannot be read means normal limits, never a longer session.
- An event has one date, so an event lasting several days needs one event per day to be covered on each.

**When it is decided again.**

- When a partial session is promoted to full (MFA, forced password change).
- The role and the master switch are re-read on every request. So an Admin role granted after sign-in, or the switch turned off mid-event, puts the normal inactivity window back at once.
- The end time itself is not shortened, and a role change does not clamp it to the admin lifetime.

**What does not shorten it.**

- Like every session lifetime here, the expiry is fixed when the session is issued.
- Removing the assignment, moving the event date or archiving the event does not shorten a session already issued (per-request authorization still blocks that event).
- Revoke it from **Active sessions** if that matters.

**The master switch.**

- It is the `operator_event_day_sessions` system setting (`OPERATOR_EVENT_DAY_SESSIONS`), on by default.
- A value that is set but is not a boolean turns it off rather than leaving it on. That covers an environment value other than true, false, 1 or 0, and a hand-edited row.

**Why this is acceptable.** OWASP ASVS 7.1.1 asks for a documented, risk-based decision. The guidance considered:

- NIST SP 800-63B-4 allows up to 30 days at AAL1 (password only) with an optional inactivity timeout, and 24 hours with a 1 hour inactivity timeout at AAL2. It recommends that "remember me" style persistence be limited.
- This exception stays within the AAL1 bound. It ends at most about 30 hours after sign-in (sooner for most sign-ins; later only when an overnight event itself ends after 06:00).
- Admin and Superadmin limits are unchanged.

**Accepted risk.** Operator accounts have no MFA by design (a superadmin can add the `operator` role to the required-MFA list in Settings → Security). So a lost or stolen tablet that is signed in on event day stays signed in until the end of that day or until someone revokes the session.

### Passwords and sign-in protection

#### Password blocklist

- It applies to every place a password is set or changed: first-run setup, forced change, self-service Account change, and admin-initiated create/reset.
- A password needs at least 12 characters, and it is rejected if it is on a built-in list of 143 very common passwords.
- A password with very few different characters is rejected, such as `aaaaaaaaaaaa` or `ababababab`. "Very few" means the number of different characters is at most a quarter of the password's length and at most 6. A 12-character password therefore needs at least 4 different characters, and a long generated password such as 64 hex characters or two UUIDs is accepted.
- A simple ascending or descending run of six or more characters is rejected too, such as `abcdefghijkl`.
- It is enforced server-side, not just by the strength meter shown while typing.
- The basis is NIST SP 800-63B-4 §3.1.1.2, which requires checking candidates against a blocklist instead of relying on character-composition rules.

#### No account lockout, by design

Local password authentication never locks or disables an account after repeated failed attempts. A login-triggerable lockout on admin/superadmin accounts would itself be a denial-of-service vector on a self-hosted internal tool.

#### The per-email sign-in limit is a temporary block

- Password sign-in accepts 10 attempts a minute for one e-mail address, from any client address.
- Every attempt is counted before the password is checked (see [Rate limiting](rate-limiting.md#rate-limiting)).
- After 10 attempts, even the account owner is refused with "Too many requests" until the minute is over.
- Anyone who knows an address can use up that allowance, and can repeat it.
- It applies to password sign-in only (`POST /login` and `POST /api/auth/login`). Passkey sign-in and SSO use other limits, per client address, so they stay available.

#### Brute-force protection and alerts

Brute force is mitigated instead by:

- The login rate limits (see [Rate limiting](rate-limiting.md#rate-limiting)).
- An audit record on repeated failed attempts against privileged accounts (`packages/auth/src/privileged-login-alert.ts`). Crossing the threshold emits an `auth.login.repeated_failures` (or `auth.mfa.repeated_failures`) event into the System logs live tail and writes a durable `SecurityAuditLog` row, for an operator to find on review. This record never blocks the account.

**Security alerts** (Organisation Settings → Notifications):

- Repeated failed sign-ins on an admin or superadmin account also raise a security alert: an in-app notification and an email to the organisation's admins, plus the organisation's optional Discord, Slack or generic-JSON webhook.
- Each of these channels can be switched on or off separately for each alert type (all on by default).
- The same mechanism alerts on emergency two-factor bypass use, login or security settings changes, an admin sign-in from a new country and an admin or superadmin role being granted.
- It also sends mandatory self-alerts to the account owner: a password or two-factor change, a sign-in from a new location, and a reused two-factor code.
- Repeated failed MFA codes (`auth.mfa.repeated_failures`) are audit-only and send no notification.

### Implemented in codebase

These capabilities exist in the application - they are **not** roadmap-only claims:

| Capability | Where |
|------------|-------|
| TOTP MFA (privileged roles) | `packages/auth` - MFA enrollment and verification |
| WebAuthn passkeys / security keys (enrollment, sign-in, step-up) | `packages/auth/src/mfa/webauthn.ts`; `apps/web/src/auth/mfa-html-routes.ts`, `apps/web/src/admin/account-routes.ts` |
| OIDC / SSO | `packages/auth` OIDC provider module; staff login routes in the web app |
| Local break-glass admin | Local account provider alongside OIDC |
| Emergency check-in bearer token | Off by default (break-glass). `ALLOW_CHECKIN_BEARER=true` plus a `CHECKIN_OPERATOR_TOKEN` of at least 32 characters re-enables a shared bearer token for the check-in scan/lookup API only. Rate limits are keyed per IP instead of per user |

Effective controls still depend on **customer configuration** (OIDC is disabled by default).

- Two-factor authentication is required by default for the `admin` and `superadmin` roles (`MFA_REQUIRED_ROLES`, default `admin,superadmin`). A superadmin can change the list in Settings → Security unless the environment variable locks it.
- Those users must enrol TOTP or a passkey/security key at first sign-in.
- Operator accounts have no second factor by default, because a check-in station must stay usable on event day. The `operator` role can be added to the required-role list in Settings → Security.
- Confirm your deployment runbook matches your security policy.

### SSO and two-factor authentication

An SSO sign-in is a full session straight away. Admitto does not ask for a second factor of its own after it.

| | Local password sign-in | SSO sign-in |
|---|---|---|
| Second factor asked by Admitto for admin and superadmin | Yes, by default (`MFA_REQUIRED_ROLES`) | No |
| Who decides whether a second factor is used | Admitto | Your identity provider |

- Admitto validates the ID token and reads the subject plus the claims mapped in the provider settings (email, name, groups and phone number).
- For staff it does **not** read `acr`, `amr`, `auth_time` or `email_verified`. So Admitto cannot tell whether the identity provider asked for a second factor. (A guest's company sign-in is another flow: it does read `email_verified`, and it creates no account of staff, see [Guest company sign-in](guest-registration.md#guest-company-sign-in).)
- Whether administrators who sign in with SSO use one is enforced only by the identity provider, for example by a policy there.
