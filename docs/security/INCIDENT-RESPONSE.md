# Incident Response (One-Pager)

A template for security and availability incidents in a **self-hosted** Admitto deployment. Assign names and contacts in your internal runbook.

- [Triage](#triage)
- [Severity](#severity)
- [First 30 minutes](#first-30-minutes)
- [Secret rotation](#secret-rotation)
  - [Lost or stolen check-in tablet](#lost-or-stolen-check-in-tablet)
- [Rollback](#rollback)
- [Health checks](#health-checks)
- [Aftercare](#aftercare)
  - [Post-incident review](#post-incident-review)
- [Related documents](#related-documents)

---

## Triage

```mermaid
flowchart TD
    A([Incident detected]) --> B{Personal data\npossibly exposed?}
    B -- Yes --> C[P1 - Customer security\n+ platform owner]
    C --> D[GDPR Art. 33/34:\n72h authority clock starts]
    B -- No --> E{Event-day outage?}
    E -- Yes --> F[P2 - Platform owner\n+ event operator]
    E -- No --> G[P3 - Follow\nSECURITY.md disclosure]
    C & F & G --> H[Contain → Assess → Preserve → Notify]
```

## Severity

| Level | Examples | Lead |
|-------|----------|------|
| **P1** | Suspected data breach, leaked production secrets | Customer security + platform owner |
| **P2** | Outage on event day, mail or database unavailable | Platform owner + event operator |
| **P3** | Vulnerability in Admitto or dependencies | Follow the [SECURITY.md](../../SECURITY.md) disclosure process |

---

## First 30 minutes

1. **Contain.** Rotate exposed secrets, disable compromised accounts, and block abusive traffic at the edge.
2. **Assess.** Look at the admin audit log, the readiness probe, the mail delivery log and recent deployments. Use the two log sources below.
   - **Security log** (Organisation settings → Logs → Security, superadmin only): a durable history of login, MFA, logout, OIDC and access-denied events. It survives a restart, so prefer it over the live tail to reconstruct what happened. Writes are best effort. A database hiccup at the moment of the event can leave a gap, even though the auth action itself succeeded. Rows past the retention window (30 days by default) are gone.
   - **System logs** live tail (Organisation settings → Logs → System, superadmin only): recent activity in near real time. It holds only the last 1000 entries, and only while the server process is still running.
3. **Preserve.** Snapshot the logs and the database if an investigation is likely.
4. **Notify.** Tell the privacy officer if personal data may be affected. Then, where GDPR applies:
   - **Art. 33:** notify the supervisory authority **without undue delay and, where feasible, within 72 hours** of becoming aware of a personal-data breach. The exception is a breach that is unlikely to result in a risk to individuals.
   - **Art. 34:** notify the affected data subjects when required.
   - Record the timeline, the scope and the decision in your internal breach register.

---

## Secret rotation

Treat any secret exposed in logs, tickets or version control as **compromised**.

| Secret type | Action |
|-------------|--------|
| Database password | Rotate it in the database and in the deployment config. Restart the services |
| Mail integration | Rotate it in M365 or the SMTP provider, and in the application settings |
| Encryption key | Major incident. Plan re-encryption with a maintenance window |
| Redis password | Change `REDIS_PASSWORD` and the password inside `REDIS_URL` together. Then recreate `redis`, `app` and `worker` |
| Wallet provider (PassCreator) API key | Rotate it at the provider. Then paste the new key in Event Settings → Wallet, for each event |
| SSO client secret | Rotate it at the identity provider. Then update the provider under Settings → Identity |
| Turnstile secret key | Rotate it in the Cloudflare dashboard, and make sure the old secret no longer works. Then save the new secret under Organisation Settings → External services → Guest registration. Until you do, forms that use a public link or a password cannot check guests and refuse them |
| Alert webhook URL | Regenerate it at Discord, Slack or the receiving service. Then update Organisation Settings → Notifications. The URL is itself a bearer-style secret |
| Emergency check-in token | Change `CHECKIN_OPERATOR_TOKEN` (or leave `ALLOW_CHECKIN_BEARER` unset). Recreate `app` |
| Monitoring token | Regenerate it and update your observability tools |
| Session compromise | Invalidate the active sessions and force staff to sign in again. For a lost or stolen check-in tablet, see below |

See [SECURITY.md](../../SECURITY.md) for the project secret policy.

### Lost or stolen check-in tablet

**Revoke its session straight away.** In **Users & roles**, open the user's active sessions.

Why it is urgent:

- An operator who signed in on the day of their event stays signed in, with no inactivity timeout, until 06:00 the next morning (or the event's end time, if that is later).
- Operator accounts have no second factor. A superadmin can add the `operator` role to the required-MFA list, but that is not the default.

Other options:

- A superadmin can turn off **Operators stay signed in on event day** in Settings → Security. That stops new such sessions and puts the normal two-hour inactivity limit back on existing ones at once. It does not shorten their end time, so a tablet that is still being used stays signed in until then.
- If the web UI is unreachable, revoke the sessions of one user from the command line:

  ```bash
  docker compose run --rm app node apps/cli/dist/index.js sessions revoke --user <email> --operator-email <superadmin email>
  ```

  Or revoke the sessions of every user:

  ```bash
  docker compose run --rm app node apps/cli/dist/index.js sessions purge --all --yes --operator-email <superadmin email>
  ```

### The guest registration form is being abused

Signs: registrations nobody expects, registration mail going to addresses nobody owns (the Health row **Registration mail queue** grows), or `registration_mail_withheld` warnings in the System logs.

1. **Close the link and password forms at once.** Clear the Turnstile keys under Organisation Settings → External services → Guest registration.
   - With no keys, each registration form and each send of the link and password ways answers the one not-found page. The form of the company sign-in needs no Turnstile keys and stays open until step 2. Registrations that are saved stay.
   - A guest who already holds a confirmation link can still confirm: that link works for as long as the event has registration on. To stop confirmations too, turn registration off for the event.
2. **Slow it down.** Tighten the limits with `RATE_LIMIT_OVERRIDES` and recreate `app`, for example `{"registration:submit":{"max":30},"registration:event":{"max":100},"registration:mail-event":{"max":200}}`. A form behind the company sign-in has no Turnstile keys to clear, so it is closed by turning registration off for the event (Registration page, **More actions → Turn registration off**), or by switching off the identity provider chosen for the event under Identity; `registration:sso` limits its two routes.
   - The mail cap of an event is the larger of that number and three per seat of the event.
3. **Change the keys** if they may be known: create a new pair in the Cloudflare dashboard (see **Secret rotation**) and save it before you reopen the forms.
4. **Look at what is saved.** A registration that never confirms its address is deleted after 24 hours. Others stay until staff delete them.
5. **A confirmation link that may have leaked.** A link proves one address for 24 hours. Opening it changes nothing, and only its button confirms. If a link reached the wrong person, delete that registration, and the link then finds nothing. A reverse proxy keeps the path of the link in its access log, so redact `/r/*/confirm/*` there.

**Turn registration off for one event.** Open the event's **Registration** page, open **More actions** in the header and select **Turn registration off**, then confirm. It is the same page that turns registration on, and it is never refused, however much is missing. Use it when one event is abused and the others are not, or when you also need to stop the confirmations of step 1.

- The form and every route under `/r/<event slug>` answer the one not-found page at once. A guest who is already sending the form is told the form is closed as soon as their request holds its locks. A registration that was saved a moment before stays.
- A confirmation link stops working while registration is off. It works again if you turn registration back on before it expires, 24 hours after the registration. A registration that waits for its address is deleted when its link has expired, whether registration is on or off.
- The registrations that exist stay as they are. Staff can still accept, reject and delete them in the Requests tab.
- **The worker still sends the mail that is already queued.** It does not look at whether registration is on. It skips a mail only when its registration has changed since (for example it was rejected without a notice) or its confirmation link has expired. To stop mail to addresses nobody owns, delete those registrations in the Requests tab: their queued mail is deleted with them. Do it before the worker's next tick, and check the Health row **Registration mail queue**.
- Turning registration back on runs the checks again, so an event that has lost something since (the Turnstile keys, a published text, the mail provider) is refused and the answer names what is missing.

### An account is reading sensitive answers it should not

Signs: many entries of **Sensitive answers shown** in the audit log from one account, or a 429 `sensitive_reveal_limit` that someone reports.

1. **Look at the entries.** Organisation settings → Logs → Audit, filter the action **Sensitive answers shown**. Each entry names the account, the time, the event, the registration or attendee and the keys of the questions, never an answer.
2. **Cut the account off.** Revoke its sessions (see the first steps of this page) and change its role, so it cannot show anything more.
3. **Slow it down for everyone** if you cannot tell yet who it is: `RATE_LIMIT_OVERRIDES` with `{"admin:sensitive-reveal":[{"max":5},{"max":30}]}`, then recreate `app`. The limit has two checks, a minute and an hour, and a user has one budget across both routes (the registration and the attendee).
4. **What was shown.** The entries tell which people and which questions, not the answers, which stay in `custom_data` as before. Treat those people as having had their answers read by that account.

---

## Rollback

| Situation | Action |
|-----------|--------|
| Bad application release, schema unchanged | Deploy the previous container image tag |
| Failed database migration | Restore the pre-upgrade or nightly backup. Redeploy the previous image |

Procedure detail: `deploy/README.md` (rollback runbook).

---

## Health checks

```bash
curl -fsS https://<your-host>/healthz
curl -fsS -H "Authorization: Bearer <readiness-token>" https://<your-host>/readyz
```

Readiness output is meant for operators. It contains no personal data.

---

## Aftercare

1. Find the root cause and the timeline. See **Post-incident review** below for how deep to go.
2. Update the runbook or the perimeter controls if needed.
3. Get privacy / DPO sign-off when personal data was involved. Include the decision about the 72-hour authority notification if GDPR applies.
4. Patch dependencies or deploy a hotfix release if applicable.

### Post-incident review

- **P1:** always write one. Circulate it to customer security and the platform owner within 5 business days.
- **P2:** always write one, less formally. A few paragraphs are enough. Circulate it to the platform owner and the event operator.
- **P3:** a review is optional. The [SECURITY.md](../../SECURITY.md) disclosure record usually covers it.

Keep it short and blameless: a paragraph per section, not a full report.

- **What happened:** a plain-language summary, who noticed it and how.
- **Timeline:** detection, containment and resolution, each with a timestamp.
- **Root cause:** the actual mechanism, not just "human error".
- **Impact:** what broke, for whom and for how long. Personal data involved, if any.
- **What we are changing:** the concrete follow-up (a runbook update, a new alert, a code fix) with an owner. If there is nothing to change, say why.

---

## Related documents

- [SECURITY.md](../../SECURITY.md)
- [SECURITY-CONTROLS.md](SECURITY-CONTROLS.md)
- [DATA-PROTECTION.md](../../DATA-PROTECTION.md)
- [CORPORATE-DEPLOYMENT.md](CORPORATE-DEPLOYMENT.md)
