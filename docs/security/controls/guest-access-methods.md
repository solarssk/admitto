# Security controls: guest access methods and the registration gate

How the company sign-in works for guests, and which staff settings decide whether a registration form is open.

[Back to the guest registration overview](guest-registration.md)

## Guest company sign-in

An event can let guests in by signing in with the company's identity provider instead of by a link or a password (D-C4). It is the same kind of provider that staff sign in with, but a guest's sign-in creates **no** account of staff, no session of staff and no permission.

- It never calls `resolveOrCreateUserFromExternalIdentity`, `createSession` or `applyOidcGroupRoleMappings`.
- A test counts the rows of `User`, `ExternalIdentity`, `Session`, `RoleAssignment`, `OidcAuthState`, the grants of the provider and the MFA methods before and after whole flows.
- What a sign-in leaves is two cookies and a row of state.
- The person is the provider's stable id (`sub`), not the address, which is contact data.

### The provider and the redirect address

**The provider.**

- Each event chooses it (`EventRegistrationSettings.sso_provider_id`), and only a superadmin can, through the settings of the event.
- A non-superadmin gets 403 `sso_provider_superadmin_only`. Only an enabled OIDC provider can be chosen (422 `sso_provider_not_available`).
- A save that sends the provider the page last read as `expected_sso_provider_id` is refused with 409 `sso_provider_changed` when another provider is stored.
- A provider that is later switched off or deleted closes the form of every event that uses the sign-in. It deletes nothing.

**The instance-level route.** One route remains at instance level, `GET /api/admin/registration/sso-provider` (superadmin only). It answers the return addresses to list at the provider and nothing of a provider:

- `redirect_uri`, built with `buildGuestSsoRedirectUri` from the address of the instance, as `start` does, or null while the instance has none;
- `redirect_uris`: the instance's first, then one for each own address of an event that is not archived and uses the company sign-in, verified or not, sorted.

**Availability.** The company sign-in is available while the chosen provider exists and is enabled. It needs no Turnstile keys: the form stands behind a sign-in. Everything else that closes a form (texts, questions, the end of the event) is the same.

**The redirect address.** There is ONE per host, the same for every event on that host.

- It is `<instance address>/sso/callback`, and `https://<own address>/sso/callback` for each event that has an address of its own (see [An event's own address for guests](guest-own-address.md#an-events-own-address-for-guests)).
- An administrator of the provider lists each once, and every event with the company sign-in works without a new entry.
- One function builds it (`buildGuestSsoRedirectUri`, used by `start` and `callback`). It sits outside `/r/`, so it can never be the page of an event whatever slug an event has.
- `signInOrigin` decides which of the two is used: the event's own address when it is verified and the guest is on that host, else the instance's. The request only chooses between those two, and no host it carries is ever a return address.
- `start` and `callback` see the same host, because the flow cookie is host-only.
- The old address of an event (`/r/<slug>/sso/callback`) is gone and answers the 404. A flow that was begun before the change fails.

### Start, flow cookie and callback

**`GET /r/:slug/sso/start`.** For an event that is open with the company sign-in, it does four things:

- writes a row of state (`RegistrationSsoState`: the OAuth `state`, the `nonce`, the PKCE verifier, the event, the provider; ten minutes);
- sets the flow cookie;
- redirects to the provider, with PKCE `S256`.

Any other event is the one 404 of the registration routes. The OAuth `state` is `<43 random characters>.<event slug>`. The slug is a hint for the callback (see "The slug in the `state`" below) and nothing else.

**The flow cookie.** There is one per flow, so two flows of one browser (two events in two tabs) do not overwrite each other.

- The name is `admitto_reg_sso_flow_` and the first 16 characters of the random part of the `state`. The value is the whole `state`.
- It is `HttpOnly`, `Secure` (outside development), `SameSite=Lax`, host-only, `Path=/sso/callback`, as old as the state at most.
- The callback refuses a request without it, or with another state, before anything that depends on the `code` is done (no database read, no call to the provider).
- This is the check against login CSRF, where a link with an attacker's `code` and `state` would make a guest register under the attacker's identity.
- Every callback deletes it, whatever came of it.

**`GET /sso/callback`.** It works in this order:

1. The budget.
2. A `state` of the shape of ours (else the one 404, nothing set).
3. The flow cookie of that `state`.
4. A `code`.
5. The state is spent (one conditional update), and the event, its slug and the provider are read from the row of the state.
6. The event is open with the sign-in (else the 404) and is that event, with that provider.
7. The provider is enabled.
8. The `code` is exchanged and the ID token validated (signature, issuer, audience, `azp`, nonce, expiry).
9. The token is judged (`sub`, the restriction, the address).
10. Only then the guest gets a cookie.

The answer is a redirect to `/r/<slug>`, never to an address from the request (no `return` or `next` is read), with `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.

**The slug in the `state`.** The callback does not know the event until the state is spent.

- A refusal before that goes back to the form the guest began from, as `/r/<slug>?sso=failed`, using the slug the `state` carries. The refusals are: no `code`, the guest declined at the provider, the flow cookie is missing, the state ran out or is unknown.
- That slug is only a hint. It has passed the regular expression of a slug (`[a-z0-9_-]{1,80}`), or the `state` is not ours and the answer is the one 404.
- So the only address the callback ever redirects to is `/r/<a slug>` with one of three words.
- It is never used to find an event, to key the state, to set the cookie of an event or to decide anything. A flow that goes on takes the event, its slug and the provider from the row of the state.
- Anyone can write a hint. It can send a guest to `/r/<any slug>` (the page of that path, or its 404) and delete that path's sign-in cookie in the guest's own browser. A link to the old per-event callback could do the same.

**One use of a state.**

- The state is spent by one conditional update (`consumed_at IS NULL` and not expired, `count = 1`). Two callbacks that arrive together with one state cannot both win, even if the provider would accept the code twice. A test lets it.
- The worker deletes expired and spent rows (the `registration_mail` job, once a tick), not each sign-in.

### The session cookie and the page

**The session cookie.** It is `admitto_reg_sso`: `base64url(payload).base64url(HMAC-SHA256)`.

- The signature uses the instance key and a domain prefix of its own (`registration-sso-session:v1:`), so a signature made for the confirmation link or anything else is not one.
- The payload holds the event, its slug, the provider, the `sub`, the address and when it was issued. For an event with a restriction, it also holds the claim and the one allowed value the token held. It holds no token and no other claim.
- It is `HttpOnly`, `Secure` (outside development), `SameSite=Lax`, host-only, `Path=/r/<slug>`, thirty minutes.
- It is not a row of the table of sessions and opens nothing but this form.

**What is read as no cookie.** These cases all count as no cookie:

- forged or changed;
- expired (to the millisecond);
- issued in the future (beyond a minute of drift);
- of another event, another slug or another provider;
- signed under another domain, or of the wrong shape;
- a cookie whose proof the event's restriction, as it is now, does not let in. A restriction an organiser tightens, changes or adds takes effect at once for sign-ins that already exist.

The page then asks for the sign-in again, and `POST /r/:slug` answers the one `401 {"error":"sign_in_required"}`, byte for byte, whatever the reason.

**The page.**

- A guest who has not signed in sees the event, one sentence, a sign-in button and the link to the privacy notice: no form, no script, no widget.
- A guest who has signed in sees the form with the address the provider gave locked (`readonly`), no bot check, and the small second script of this access method, under the nonce (it reloads the page on a `401`).
- The policy of the page has no Turnstile source for this access method.
- Every other page is the page it was, byte for byte (pinned by tests).
- A refused sign-in comes back as `?sso=failed`, `no_email` or `not_allowed`, one of three words that the page maps to a sentence of its own. Anything else in the query is ignored and nothing of it is printed.

### Submit, address and restriction

**The submit.** The signed cookie takes the place of the bot challenge and the password.

- The address that is registered is the one in the cookie. The address in the body is not read.
- The person (provider and `sub`) is stored with the registration (`sso_provider_id`, `sso_subject`), with a unique index per event.
- The same function as every other path places the registration (`placeRegistration`: seats, mode, mails, locks, clock). The provider has already vouched for the address, so `email_verified_at` is set at once (D-C5: no link to confirm).
- The per-event ceiling and the floor of time of the answers are the same, counted from the check of the cookie.

**One place for a person.** These cases all get the same `200 {"ok":true}` as a new registration, after the same floor, with no second row, no change to the first and no new mail:

- the same `sub` in the same event;
- an address that already has a registration in any state;
- an address an attendee holds.

Two requests for one person at the same moment make one registration (the unique index, and the registration queue). The answer that says the request was received deletes the cookie, the same for all of them. A form that is refused, an event that is full or a lock that is held keeps it.

**The address.** It is read with the provider's own mapping (`claim_email`, as for staff), with no fallback of ours. Microsoft Entra ID often sends none, and an administrator maps it to `preferred_username`.

- It is refused when the provider says `email_verified` is false (or anything but true; a missing claim is not a denial).
- It is refused when it is missing, or when the form would not take it.
- The refusal is a notice on the page, never a stored row.

**The restriction to one company.** An event may name ONE claim of the verified ID token (for example `tid`) and up to 20 values that may register (`sso_claim_name`, `sso_claim_values`). The name has at most 100 printable characters, and a value at most 128.

- The comparison is exact, on the string or on a member of a list of strings. It is never the end of an address.
- The callback judges it before the guest gets a cookie. The page and the submit judge it again from what the cookie holds.
- It can be set only for an event whose access method is the company sign-in (422 `sso_claim_needs_sso`). Moving the event away from it removes it.
- A refusal says nothing of the values.
- The settings route audits it with the other settings.

**The provider's text.** The error a provider sends back (`error_description`, anything) is never repeated. A failure of the token exchange or the validation is one fixed reason in the log.

**Logs.**

- A refusal writes one `registration_sso_refused` warning to the system log with a reason from a fixed set and the id of the event, and nothing else.
- No `code`, `state`, `nonce`, token, `sub`, address, claim or value of a restriction is written to a log or an answer. A test runs success and every kind of refusal and scans the console, the system log and the answers.
- The access log never holds a query string, so what the provider sends back is not in it.

**Time floor and limits.** `start` and `callback` share the `registration:sso` budget per client address, 240 / 60 s. A callback is refused for lack of it before any work.

### Known limits

- A guest who has signed in holds a cookie for thirty minutes. A person the provider stops vouching for in that time can still send the form until it runs out, as nothing asks the provider again.
- An organiser's restriction is judged again at every request, so tightening it does not wait.
- The restriction trusts the claim the provider's token holds. An administrator who chooses a claim an end user can set at the provider makes the restriction as strong as that claim.
- The flow cookie is a plain copy of the `state`, as the staff flow's is. A host that can set a cookie for this host (a sibling subdomain taken over) can set it. This is the same limit as for the staff sign-in.
- There is one flow cookie per unfinished flow. Each lives ten minutes at most and its callback deletes it. The browser does not send them to `start`, so only the budget of `start` and their short life hold their number down.
- A person who is signed in for one event and goes through the flow of another keeps both sign-ins.
- The cookies are host-only, so `start` and `callback` must be served on the same host. When events have an address of their own, the function that builds the redirect address takes it as its base. The provider's list of allowed redirects needs one such address per host (never one per event).

## Registration settings and the gate

An organiser, not a guest, switches an event's registration on. So the staff routes that do it are as much a part of the public surface as the form: what they let through decides what a stranger can reach.

`GET` and `PUT /api/admin/events/:eventId/registration/settings` read and change the mode, the access method, the switches of the form and the consents of one event.

**Access.**

- An admin of the event's organisation or a superadmin, checked on the server. An operator gets 403, and so does an admin of another organisation.
- A write is refused for an archived event (403 `event_archived`), also when the event is archived after the check, because the transaction looks again.
- A write has the cross-site check, and its body is capped at 4 KB (`400 request too large`).

**What can be sent.**

- A mode (`automatic`, `approval` or off).
- One access method (`link`, `password` or `sso`, or none).
- The switches (waiting list, check of the address, company, department).
- 0 or 1 companions.
- The keys of the extra consents. A consent key that the event has not published is a 422 `consent_not_published`.
- For the company sign-in only, the restriction to one claim (`sso_claim_name` and `sso_claim_values`, see [Guest company sign-in](#guest-company-sign-in)).
- The identity provider (`sso_provider_id`): only with the company sign-in as the access method, only a superadmin, and only an enabled OIDC provider, else 422 or 403.

`expected_sso_provider_id` is the provider the caller's screen showed. When the event has another one by the time the save holds its locks, nothing is saved and the answer is `409 sso_provider_changed`. So a restriction set on a stale screen is never applied to a provider chosen meanwhile. Left out, no check is made.

Any other key is a 400, so a password or a hash cannot be sent here.

**The gate.** Turning registration on, and changing the access method or the consents of an event that has it on, is judged by the readiness of the event.

- While anything is missing the answer is `409 {"error":"registration_not_ready","blockers":[...]}`, and nothing is saved.
- The blockers are fixed keys (the table below) and nothing else: no text of an organiser, no value, no name.
- Turning registration off is never refused, however much is missing, and neither are the other switches.

**One count.** One function counts the readiness, for the screen that shows it (`GET`) and for the save that decides (`PUT`).

- The checks that concern the form use the rules of the public page itself: the access method the event chose and what it needs, the Turnstile keys for the link and the password, an enabled identity provider of the event for the company sign-in, the published texts, the questions the page can draw, and the end of the event.
- A test holds the two together: an event that is ready opens its form, and one that lacks a check of the form does not.

**The password.**

- The answer says whether a password is set, never what it is.
- The hash is not even read: a count asks whether it is there, so it cannot reach an answer, a log line or an audit entry, and neither can its length.
- When the access method moves away from the password, the stored password is cleared in the same transaction, so it does not come back when the event returns to the password.

**Locks.**

- A save takes the lock of the event's questions and then the lock of its legal texts, and reads both under them.
- Two saves cannot interleave. A question cannot be saved that the form would not ask once registration is on. A text that registration needs cannot be withdrawn between the check and the commit.
- It takes neither the capacity lock nor the registration queue (see "Taking locks" in `docs/dev/attendee-erasure.md`).

**Audit.** A change writes `registration_settings_changed` to the central audit log: the event, the names of the settings that changed with their new values (the mode, the switches, the access method, the consent keys), and whether the password was cleared. A save that changes nothing writes nothing.

### The checks of the gate

The table lists the checks in the order of the answer. A check that does not apply is not in it.

| Key | Met when |
|-----|----------|
| `access_method` | exactly one access method is chosen: `link`, `password` or `sso` |
| `bot_protection` | the Turnstile keys are saved (listed for the link and the password, and while no access method is chosen; not for the company sign-in; not while bot protection is "not used") |
| `bot_protection_not_used` | always met: information that a superadmin set bot protection to "not used", listed in the place of `bot_protection` (never a blocker) |
| `identity_provider` | the identity provider the event chose (`sso_provider_id`) exists and is enabled (listed for the company sign-in only) |
| `password` | the access method is the password and a password is set |
| `legal_documents` | the privacy notice, the terms and every extra consent the event asks for are published |
| `form_questions` | the form can draw every required question |
| `required_fields` | no required question is missing from the form (an import can leave such a question behind) |
| `mail_provider` | a mail provider resolves for the event, as it does for the worker |
| `instance_url` | the instance has an address (the worker sends no registration mail without one) |
| `event_not_archived` | the event is not archived |
| `event_not_ended` | the event is not over |

`mail_provider`, `instance_url` and `required_fields` do not close the form. It opens without them, and the registrations it takes then wait for a mail that cannot go.

**Turning registration off** closes the form at once, and the confirmation links with it. It recalls nothing.

- A guest who is already on the way is told the form is closed once their request holds its locks.
- A registration that was saved a moment before stays.
- The mail that is already queued still goes out, unless its registration changed or its link expired.

See [The guest registration form is being abused](../INCIDENT-RESPONSE.md#the-guest-registration-form-is-being-abused).
