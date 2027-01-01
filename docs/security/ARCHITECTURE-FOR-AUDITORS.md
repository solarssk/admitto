# Architecture for Auditors

Entry point for **scope, data flows, and design intent** in self-hosted Admitto deployments.
Detailed engineering decisions live in ADRs (where published); this document stays at the level
a mid-size company security or privacy reviewer typically needs.

**Deployment model:** [CORPORATE-DEPLOYMENT.md](CORPORATE-DEPLOYMENT.md)

> **Product maturity:** check [VERSIONING.md](../../VERSIONING.md) and the current release tag
> before assuming production readiness for a go-live timeline. Stability status is tracked
> there, not restated here, so this document doesn't go stale between releases.

- [1. Product scope](#1-product-scope)
- [2. Logical architecture](#2-logical-architecture)
- [3. Business flow](#3-business-flow)
  - [3.1 Triggers, actions, and processes](#31-triggers-actions-and-processes)
- [4. Exposure overview (generic)](#4-exposure-overview-generic)
- [5. Data categories (summary)](#5-data-categories-summary)
- [6. Security and privacy documentation map](#6-security-and-privacy-documentation-map)
- [7. If your reviewer uses a formal framework or questionnaire](#7-if-your-reviewer-uses-a-formal-framework-or-questionnaire)
- [8. Conscious exclusions (MVP)](#8-conscious-exclusions-mvp)
- [9. Evidence artefacts (repository)](#9-evidence-artefacts-repository)

---

## 1. Product scope

Admitto supports **internal corporate events**:

1. Import attendee lists (spreadsheet or agency identifiers).
2. Issue opaque ticket / QR tokens (no attendee name or email in the QR payload).
3. Send ticket email via customer mail infrastructure.
4. Issue a digital wallet pass for a ticket, on whichever wallet platforms the configured provider supports, when the deployment configures a wallet provider.
5. Check-in on event day (operator UI).
6. Export lists for reporting.

**Not built, not scheduled:** an external registration/ingest API, and RSVP/calendar-invite flows.

**Out of MVP scope:** payments, CRM, vendor-hosted SaaS.

---

## 2. Logical architecture

```mermaid
flowchart TB
  subgraph edge [Customer edge - optional]
    CDN[CDN or WAF]
    RP[Reverse proxy / load balancer]
  end
  subgraph stack [Admitto stack on customer host]
    APP[Application]
    WORKER[Background worker]
    PG[(PostgreSQL)]
    RD[(Redis)]
  end
  subgraph external [Customer-managed integrations]
    Mail[Corporate email]
    Wallet[Wallet provider - config-gated]
  end
  Users[Users] --> CDN
  CDN --> RP
  RP --> APP
  APP --> PG
  APP --> RD
  APP --> Mail
  APP --> Wallet
  WORKER --> PG
  WORKER --> RD
  WORKER --> Mail
  WORKER --> Wallet
```

The application and background worker are separate processes from the same container image (ADR
0042), not the same process under different threads.

- Only the application accepts inbound HTTP traffic. The worker has no listening port and is not reachable from the edge.
- The worker runs scheduled and queued jobs against the same database: mail delivery drain, guest registration mail (and the deletion of guest registrations that are not confirmed within 24 hours), bounce ingest, attendee import commit, export jobs, wallet sync and the event-wide wallet jobs, wallet pass expiry, and retention purges.
- It coordinates through PostgreSQL: session advisory locks so each job class runs once at a time, and LISTEN/NOTIFY wake-ups when work is queued.
- It also coordinates, best effort, through Redis: pub/sub so a worker-driven change reflects live in an open admin session without a refresh, and the shared pacing of PassCreator calls.

---

## 3. Business flow

```mermaid
flowchart LR
  Import[Attendee list\nCSV/XLSX or agency import] --> Core[(Admitto database\nsource of truth)]
  Core --> Mail[Ticket email\nQR + optional wallet links]
  Core --> Wallet[Digital wallet pass]
  Guest[Guest] --> Checkin[Check-in\nscan or manual lookup]
  Checkin --> Core
  Core --> Export[Organizer export\n/ reports]
  Ingest[External registration source\nnot built, not scheduled] -.-> Core
```

**Today:** import, mail delivery, wallet passes, check-in, and export/reporting have all shipped. See VERSIONING.md and the release tag for maturity status: shipped is not the same as production-ready.

**Not built:** an external registration/ingest API (a third-party system submitting attendees directly into Admitto without staff re-keying them) is not scheduled and is not a deployed control. Mention it to auditors as **not existing**.

Admitto is intended as the **system of record for attendance** after guests are registered in the
customer process (today, via staff-driven CSV/XLSX import).

### 3.1 Triggers, actions, and processes

The table below lists every event that causes Admitto to do something. It is for a reviewer who needs to trace cause and effect rather than just the end-to-end shape above. "Automatic" means it runs on a schedule or as a direct side effect with no staff action in the moment. Every attendee-facing send is staff-triggered, except the mail that a guest's own registration queues (the row for the registration form, below).

| Trigger | Actor | Process | Result |
|---|---|---|---|
| Import a CSV/XLSX file | Staff | Parse, validate, dedupe against existing tokens, commit | Attendee rows created; a validation report shows accepted/rejected rows and why |
| Send or resend a ticket | Staff | Render the event's mail template, queue a delivery row, hand off to the configured mail transport | The worker drains the queue and sends via Graph, SMTP, or Power Automate; delivery status is tracked per attendee |
| Add to Wallet (attendee action) | Attendee, from the ticket page | Create or reuse a wallet pass via the configured provider (PassCreator) | Attendee receives a digital wallet pass carrying the same QR token as the ticket |
| Scan a QR code, or a manual name lookup | Operator | Validate the token, apply an atomic compare-and-set check-in | Check-in is recorded exactly once; a second scan of the same ticket is reported as already used, never double-counted |
| A wallet pass is voided, restored, or an attendee's details change | Staff, or automatically as a side effect of revoking/restoring a ticket | Push the updated state to the wallet provider | The attendee's wallet pass reflects the new status/details (a lock-screen update, not a new pass) |
| Void active passes / Remove inactive passes for a whole event, or Remove from provider for one attendee or a selection | Staff (event-wide actions run as one background job per event) | Void, or delete, the pass at the wallet provider; the local record and its history are kept | A removed pass no longer exists at the provider (so it no longer holds the attendee's name there); the local record stays until the attendee is erased |
| Mail bounces | External mail system | The worker's bounce-ingest process reads the bounce mailbox and marks the affected delivery | Delivery status changes to "bounced"; surfaced to staff in-app (no outbound alert is sent - see [DATA-PROTECTION.md](../../DATA-PROTECTION.md)) |
| Retention window elapses (sessions, trusted devices, security audit log, mail-body snapshots, in-app notifications) | Automatic - the worker, on a fixed interval | Purge or nullify the expired rows | Reduces what's retained without staff action; see the Retention table in [DATA-PROTECTION.md](../../DATA-PROTECTION.md) |
| Wallet pass reaches its expiry date | Automatic - the worker | Mark the pass expired (local status change; the provider is not contacted) | The pass is shown as expired in Admitto |
| Wallet status sync interval | Automatic - the worker | Read registration status from the wallet provider | Admitto's wallet status and "added to wallet" figures stay current |
| Export attendees / reports | Staff | Query the database, render CSV/XLSX/PDF | File download; no data leaves the customer's own instance |
| A guest sends the registration form (`POST /r/<event>`, only for an event with registration on) | Guest, anonymous | Check the bot challenge, judge the fields, then store the registration and queue its mail in one transaction; the request itself sends no mail | A registration (waiting for its address, for a decision, on the waiting list, accepted or rejected) and one queued mail. The worker sends the mail, and a guest who is accepted gets an attendee row. The guest is told the same whether the address was new or known |
| A guest follows the link in the confirmation mail, then selects its button (`GET` and `POST /r/<event>/confirm/<token>`) | Guest, anonymous | Check the signature of the link. The page changes nothing. The button moves the registration out of "waiting for its address", creates an attendee for an automatic event with a seat, and queues the mail that goes with it in the same transaction | The registration is accepted, waits for the organisers or goes on the waiting list. A second click changes nothing |

- There is currently **no date-triggered automation of attendee-facing messages**. Examples are an automatic reminder email sent N days before an event, or an automatic waitlist promotion.
- Every attendee-facing action above is a direct staff action, an immediate side effect of one, or the direct result of a guest sending the registration form or following the link in its confirmation mail.
- The one date-driven job is wallet pass expiry. When an event's **Pass expiration** is set to expire when the event ends, the worker marks its passes Expired once the event is over, without contacting the wallet provider.

---

## 4. Exposure overview (generic)

| Area | Typical exposure | Mitigation approach |
|------|------------------|---------------------|
| Public ticket links | Internet | Opaque tokens; throttling; minimal data on page |
| Staff UIs | Restricted by customer network and/or app auth | RBAC; MFA required for admin/superadmin by default on local sign-in (an SSO sign-in relies on the identity provider's own MFA, see [SECURITY-CONTROLS.md](controls/authentication-and-access.md#sso-and-two-factor-authentication)); optional perimeter gateway |
| Admin APIs | Authenticated staff only | Scope checks on event/org; per-user throttling on heavy ops (import, template preview) |
| Superadmin OIDC config | Authenticated superadmin only | Outbound fetch SSRF guards + rate limits on discover/test |
| Wallet provider webhook | Internet (provider servers) | Signature verified against the provider's public key before any write; per-event and per-IP throttling; failures return no detail |
| Guest registration form (`/r/<event>`) | Internet, and only for an event that has registration on; every other address gets the one 404 | Cloudflare Turnstile token on every submit, single use; per-IP, per-event and per-address limits; one answer for every address; the mail is queued and sent by the worker (details under the table) |
| Address confirmation link (`/r/<event>/confirm/<token>`) | Internet. A link that is not signed for its registration gets the one 404 | A signature the server makes, compared in constant time and checked before anything is read; opening the page changes nothing and only its button posts; cross-site check and per-IP limit on the post; the link is worth 24 hours; see [SECURITY-CONTROLS.md](controls/guest-registration-submit.md#address-confirmation) |
| Database | Internal network | Not published to internet |
| Container image | Pulled by customer | Multi-arch image with attestations and signed release SBOMs (details under the table) |
| Ops probes | Often internal/monitoring | `/healthz` rate-limited liveness; `/readyz` token-gated readiness |

**Container image**

- It is a multi-arch image with a build-provenance attestation and a BuildKit SBOM attestation.
- Release SBOMs carry a Sigstore signature and a provenance file (see "Verifying a release" in SECURITY.md).
- Git tags are created by CI and are not GPG/SSH-signed.
- CI scanning is documented in SECURITY.md.

**Guest registration form**

- A Cloudflare Turnstile token on every submit, single use.
- For an event whose access method is the password, the shared password is checked once after the token: an argon2id hash, one `403` for every wrong password, tries counted per client and per event.
- Per-IP, per-event and per-address limits.
- One answer for every address, so the form does not say who is registered.
- The mail is queued and sent by the worker, never from the request.
- See [Guest registration submit](controls/guest-registration-submit.md#guest-registration-submit).

Specific paths and headers are defined in deployment runbooks - not repeated here to avoid
coupling public docs to one customer's perimeter design.

---

## 5. Data categories (summary)

| Category | Storage | Notes |
|----------|---------|-------|
| Attendee PII | Customer PostgreSQL | Name, email, optional profile fields |
| Ticket secret | PostgreSQL (encrypted field) | Random identifier for QR |
| Check-in state | PostgreSQL | Operational |
| Mail credentials | PostgreSQL (encrypted) | Customer Graph / SMTP settings |
| Audit events | PostgreSQL + operational logs | Attendee data minimised in log lines; a small, named set of staff-accountability events (login, admin actions) logs the acting staff member's own email - see [DATA-PROTECTION.md](../../DATA-PROTECTION.md) |

Privacy detail: [DATA-PROTECTION.md](../../DATA-PROTECTION.md), [GDPR-ONE-PAGER.md](GDPR-ONE-PAGER.md).

---

## 6. Security and privacy documentation map

| Topic | Document |
|-------|----------|
| Configurable security capabilities | [SECURITY-CONTROLS.md](SECURITY-CONTROLS.md) - includes rate-limit matrix, `TRUST_PROXY` trust model, SSRF controls, PEN retest checklist |
| CI / image provenance | [SECURITY.md](../../SECURITY.md) |
| Hosting | [CORPORATE-DEPLOYMENT.md](CORPORATE-DEPLOYMENT.md) |
| Incidents | [INCIDENT-RESPONSE.md](INCIDENT-RESPONSE.md) |
| Subprocessors (template) | [SUBPROCESSORS.md](SUBPROCESSORS.md) |

---

## 7. If your reviewer uses a formal framework or questionnaire

Admitto is **self-hosted, no formal certification** (no SOC 2 report, no ISO 27001 certificate) -
that's normal for this size and stage of a vendor, not a red flag to hide. Being upfront about it,
and giving a reviewer something concrete to check instead, is what actually gets a review through:

- **A vendor security questionnaire (SIG Lite, CAIQ, or an internal equivalent):**
  - The documents in the map above already answer most of the categories those cover: subprocessors, data flows, authentication and access controls, encryption, incident response, and supply-chain scanning.
  - Point the reviewer at this document map rather than filling in a separate form from memory. The answers should match.
- **A technical/code-level review (pentest scoping, secure-SDLC checklist):**
  - Use the [OWASP Application Security Verification Standard (ASVS)](https://owasp.org/www-project-application-security-verification-standard/) as the reference checklist.
  - It's a testing standard, not a certification, and it maps directly onto what [SECURITY-CONTROLS.md](SECURITY-CONTROLS.md) already documents (authentication, session management, access control, input validation / SSRF handling, and so on).
- **A formal audit (SOC 2, ISO 27001):**
  - Admitto does not have either.
  - If your organization's policy requires one, that's a decision for whoever owns the vendor-risk process, not something this documentation set can substitute for.

## 8. Conscious exclusions (MVP)

Useful answers when enterprise checklists ask for features not in scope:

- Multi-region HA / automatic failover
- Built-in SIEM or SOC integration (log forwarding is customer-side)
- Automated enterprise IAM provisioning (OIDC supported; SCIM not in MVP)
- Vendor-operated penetration test (customer may commission independently before go-live)

---

## 9. Evidence artefacts (repository)

| Artefact | Location |
|----------|----------|
| Release tags | Project releases - created by CI as ordinary, unsigned GitHub tags by default; a manual signed-tag path exists for emergencies, see [VERSIONING.md](../../VERSIONING.md) |
| Container SBOM | `.github/workflows/publish-container.yml`. CycloneDX SBOM generated via `aquasecurity/trivy-action`, attached to release assets together with a Sigstore signature per SBOM and a provenance file. BuildKit SBOM and SLSA provenance attestations are also attached to the published image |
| Container vulnerability scan | `.github/workflows/publish-container.yml` - Trivy on built image |
| Static analysis SARIF (CodeQL) | `.github/workflows/codeql.yml` - `security-extended` on every PR |
| Static analysis SARIF (Semgrep) | `.github/workflows/semgrep.yml` - `--error` on every PR, every merge to `main`, and weekly; complements CodeQL's `security-extended` PR gate (see [SECURITY.md](../../SECURITY.md)) |
| Code quality analysis (SonarCloud) | CI-based analysis on every PR and `main` push (the `sonarcloud` job in `.github/workflows/ci.yml`, configured by `sonar-project.properties`); Automatic Analysis is switched off - see [SECURITY.md](../../SECURITY.md) |
| Migration safety checks | `.github/workflows/ci.yml` job `migration-safety` - `scripts/check-migrations-destructive.sh` on PRs |
| OpenSSF Scorecard | `.github/workflows/scorecard.yml` (results published) |
| Dynamic scan (ZAP baseline) | `.github/workflows/dast-baseline.yml` |
| Fuzzing (ClusterFuzzLite) | `.github/workflows/cflite_pr.yml`, `.github/workflows/cflite_batch.yml` |
| Dependency and licence review, secret scan | `.github/workflows/ci.yml` jobs `dependency-review` and `secret-scan` |

**CI trigger details** (PR vs `main`, required checks) are maintained in [SECURITY.md](../../SECURITY.md) - prefer that file over this table when answering audit questionnaires.
