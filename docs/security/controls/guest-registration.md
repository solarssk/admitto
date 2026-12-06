# Security controls: guest registration

The security controls of the guest registration form and its staff settings: legal texts, form submission, address confirmation, company sign-in, an event's own address for guests, the registration gate, a guest's companion and showing sensitive answers.

The public form is the one anonymous surface that writes a guest's personal data. Every route on it answers a stranger as little as possible, costs the system little, and is bounded by limits. Staff routes for the same data check the role on the server and write an audit entry that never holds the data itself.

Read this page when you need to:

- check what a stranger can learn from, or do to, the public registration routes;
- find the exact limit, status code or header of a registration route before you change it;
- check how the access methods (link, password, company sign-in) and bot protection work;
- check who may change registration settings, a guest's companion or sensitive answers.

[Back to the overview](../SECURITY-CONTROLS.md)

## Legal texts of an event

An event can carry its own privacy notice, event terms and extra consents. An event admin writes them and anonymous guests read them on public pages, so the whole path treats them as content from a signed-in user that is shown to strangers.

| Control | What it does |
|---------|--------------|
| Access | `/api/admin/events/:eventId/legal-documents` needs an admin of the event's organisation or a superadmin, checked on the server. An operator gets 403, and so does an admin of another organisation. Writes are refused for an archived event. |
| Sanitiser | The HTML is cleaned once, on save, and only the cleaned HTML is stored and served. See [Sanitiser rules](#sanitiser-rules) below. |
| Page headers | `GET /legal/<event slug>/<text>` has the zero-script headers of the ticket page: `script-src 'none'`, `connect-src 'none'`, `form-action 'none'`, `frame-ancestors 'none'`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer` and `noindex`. It reads and sets no cookie. This is the second layer behind the sanitiser. |
| One 404 | An event that does not exist, a text that does not exist, a draft and a malformed address all get the same 404, byte for byte, as the registration form's not-found page. A draft cannot be previewed at its public address, not even by a signed-in admin. |
| Limits | A title of up to 200 characters, a text of up to 100 000 characters, a request body of up to 512 KB, and up to 10 extra consents per event. |
| Audit | Saving, publishing, withdrawing and deleting a text write an entry to the audit log (event, kind and key). The text is never written there. |
| Reach | A published text is served whatever the event's registration setting is, and for an archived event too, so a guest can read again what they were told and accepted. A draft is never served. |
| Tabs | When an event has two or more published texts, each page shows tabs to the others (title and link only, read in the same query as the text). A draft and the texts of another event never appear, and a page with a single text has no tabs. |
| Gate | See [The gate for legal texts](#the-gate-for-legal-texts) below. |
| Rate limit | The pages share the per-IP bucket of the registration form's page (300 / 60 s, see [Public and authentication](rate-limiting.md#public-and-authentication)). |

A legal text holds no guest data and has no per-guest copy. A registration records only when its terms were accepted, not which text. What the text says about the organisation is what the organisation wrote. The text is deleted with its event.

### Sanitiser rules

The allowlist lives in [`sanitize-legal-html.ts`](../../../apps/web/src/legal/sanitize-legal-html.ts) and is built on `sanitize-html`.

- Allowed: paragraphs, headings h2 to h4, bold, italic, lists, quotes, rules and links.
- Not allowed: `style`, `class`, `id`, event handlers, images, tables, forms and frames.
- A link must be an absolute http, https or mailto URL without a user name or password. Any other link becomes plain text.
- Cleaning repeats until the result stops changing. A text that has not settled after four passes is refused (422 `legal_document_unsupported`).

### The gate for legal texts

Registration cannot go on, or change, while the texts it needs are not published.

- Turning registration on is refused with 409 `registration_not_ready` and the blocker `legal_documents`. So is changing the access method or the consents of an event that has registration on.
- The refusal lasts until the privacy notice, the terms and every extra consent the event asks for are published. See [Registration settings and the gate](#registration-settings-and-the-gate).
- A text that registration needs cannot be withdrawn or deleted while registration is on (409 `legal_document_in_use`).
- The check and the withdrawal take one lock per event, so they cannot interleave.

## Guest registration submit

`POST /r/:slug` is the one anonymous route that writes a guest's personal data. Everything on it is built to give a stranger nothing and to cost the system little.

It is the page's own endpoint, not an API for other programs. The body is the contract in [`form-contract.ts`](../../../apps/web/src/registration/form-contract.ts), which can change.

### Order of checks

Each step is cheaper than the one after it:

1. The cross-site check, the per-IP limit and the 64 KB cap run before the handler.
2. The content type (415) and the shape of the body (400).
3. The event.
4. The bot challenge.
5. The per-event ceiling.
6. The event once more. The challenge is a call over the network, and the form may have been closed or changed meanwhile. A form that is not open now is the same 404, an event that ended meanwhile included. The clock is read again here and once more at the write under the locks, and the fields are judged by what the form asks now.
7. For an event whose access method is the password, the tries at it are counted and the password is checked (see [Event password](#event-password)).
8. The fields (422).
9. Only then the database is written.

### What a stranger sees

The route gives the same answer wherever it can, so a request reveals nothing about the event or the list.

**One 404.** These cases all answer the one 404 of the registration routes, byte for byte, as the form's page does:

- an unknown slug, registration off, an archived event and an event that is over;
- a form that is not ready: a legal text not published, no Turnstile keys while bot protection is required, or another access method;
- an event whose access method is the password and that has no password set;
- an event whose access method is the company sign-in and that has no identity provider chosen, or an enabled one.

The route looks the event up with the page's own code, so a request tells a stranger no more than the page does.

**One answer.** These all get `200 {"ok":true}` with the same headers and the same bytes:

- a new address;
- an address with a registration in any state;
- an attendee's address in any status;
- a registration whose mail was withheld.

A new submission never changes a registration that exists.

**Time floor.** Each of those answers waits until 250 ms have passed since the challenge was checked, so the extra work of storing a new registration does not show in the time. The same holds for two requests for one address that race each other and meet the database's refusal of a second row. The wait holds no database connection. The figure is a first value, to be measured under load in the review of the release.

**Fixed sentences.** A refused field gets a sentence from a fixed set, chosen by the field and the kind of answer. Nothing a guest typed and no text of an exception is sent back.

**Answers that may differ.** The answers that do not depend on the address may differ:

- the form is closed (404) or full (409 `full`, which for a guest with a companion needs two seats);
- the challenge or a field is refused (400, 422);
- the password is refused (403 `access_denied`);
- a limit is spent (429);
- a lock is held (503).

One residual is accepted until the release review measures it: under heavy load the work of a new address can outlast the floor.

### Bot protection

The bot challenge is the Cloudflare Turnstile check. It applies to the link and password forms, and two switches decide whether it runs.

**Bot challenge.**

- The Turnstile token is checked with Cloudflare on every request, bound to the event and to the instance's host. It works once.
- A refused token is a 400 with one sentence for every reason. A check that cannot be made is a 503. Nothing is written before it passes.
- A superadmin can set bot protection to "not used" (see [Bot protection "not used"](#bot-protection-not-used)). Then there is no token, no call to Cloudflare and no widget.

#### Bot protection "not used"

This is an instance setting, `registration_bot_protection`: `required` (the default) or `not_used`.

- Only a superadmin changes it, through `PUT /api/admin/registration/turnstile` (`bot_protection`). The change is audited as `registration_bot_protection_updated` with the two modes.
- A row that is missing, corrupt or unknown reads as `required`, so the check is never dropped by accident.
- With `not_used`, the link and the password need no keys. The page has no widget and its policy lists no Cloudflare origin. The submission does not read a token. The company sign-in is unchanged.
- The limits are not tightened. The event ceiling, the per-IP limit and the budgets of the tries at a password are the same as with the check, with the same keys, and `RATE_LIMIT_OVERRIDES` retunes them.
- The company sign-in is the recommended way in for an event that needs a firm barrier.

#### Bot protection per event

Each event has its own switch, `EventRegistrationSettings.bot_protection_enabled`. It is on by default, so no event that exists changes.

- It counts only while the organisation's switch is on. The bot check applies to the link and password forms of an event only when BOTH are on (`botProtectionApplies`, one rule used by the page, the submission, the availability of the way in and the readiness).
- With the event's switch off, that event's link and password forms need no keys, have no widget and read no token, exactly as with `not_used`. Every limit is the same (same keys, same ceilings).
- Only a superadmin changes it. From anyone else a change is a 403 `bot_protection_superadmin_only`. A value sent as it already is is no change.
- It is saved with the other settings of the event and audited by `registration_settings_changed` with the field and its new value.
- Turning it ON for an event that has registration on is judged like a change of the access method: the keys must be saved (409 `registration_not_ready`, blocker `bot_protection`). Turning it off never is.
- The checklist row is information, never a blocker, when either switch is off. The health check row counts only events that have it on.
- The company sign-in never has a check.

#### What is left without the check

Nothing holds a script back except the usual counts.

- A script can send the form of an event with a public link as fast as the counts allow: 600 registrations a minute for one event, 120 a minute from one client address.
- The mail budgets (`registration:mail-recipient`, `registration:mail-event`) still bound the mail. The registration list or the seats can still fill with junk.
- A script can try an event password, which is often weak (a word and a year), up to 120 times a minute for one event and 30 in 15 minutes from one address. A weak password can fall to a patient script.
- A stranger can also spend the budgets that a real guest needs, because there is no token to hold back the count.
- Each spent password budget writes the `registration_password_tries_refused` warning, which is the signal to look.

For an event with a public link or a weak password, use the company sign-in or a strong password.

### Event password

An event whose access method is the password has one password for everybody who is invited (D-C3). The organiser sets it, changes it and switches it off.

**How it is stored and checked.**

- Only an argon2id hash is stored. The password is never kept as typed.
- A guest types it on the first screen of the page, and the page sends it with the form.
- It is checked once, after the bot challenge and before anything that depends on the address or on a field.
- A password that is wrong, missing, not a text or longer than 128 characters is the one `403 {"error":"access_denied"}`, byte for byte. This holds whatever the address is (new, known, an attendee's, not even an address) and whichever way the password is wrong.
- A try that cannot be the password (missing, not a text, too long) costs no hash.
- The answer waits for the same floor as every other answer, counted from before the hash, so the work of the check is inside it.
- An event whose access method is the link ignores a password it is sent, with no error and no line in a log.
- An event whose access method is the password and that has none is the one 404.

**After the right password.**

- The guest is told what any guest is told: the same `200 {"ok":true}` for a new address and for a known one, with the same headers and after the same floor.
- The reason is that one password is known to a whole group. An answer that said "you are already registered" would let any of them ask who is on the list (Q9).
- A new address gets a registration that waits for its address, like the link (D-C5).

**No session, no check route.**

- There is no cookie, no session and no route that only checks the password. It travels in the one `POST` of the form.
- The page's own screen only looks that something is typed, so the questions of the form are in the page for anyone who knows its address.
- The password protects the registration, not the page.

**Tries at the password.** Every try that reaches the check is counted, the right ones too, in two budgets:

- 30 in 15 minutes for the client. An IPv6 client is counted by its /64, because the people of one company sit behind one address.
- Then 120 a minute for the event, because each try is a hash.

Both budgets come after the bot challenge.

- A bot with no token spends nothing of the budget of a company behind one address.
- With bot protection "not used" there is no challenge, the budgets are the same, and a stranger can spend them.
- The client's budget comes first, so a client that is out of tries cannot spend the event's.

A spent budget is `429`, as the event's ceiling is. It writes one `registration_password_tries_refused` warning to the system log, at most one an hour for an event and a budget in a process. The warning holds the id of the event and which budget, and never the address of the client, an address of a guest or a password.

**Setting the password (staff).** `PUT` and `DELETE /api/admin/events/:eventId/registration/password` need:

- an admin of the event's organisation or a superadmin, checked on the server (an operator gets 403, and so does an admin of another organisation);
- the cross-site check;
- an event that is not archived.

The body is `{"password": "..."}`, at most 4 KB, 8 to 128 characters, taken as typed with no other rule. Both routes answer `204` with no body: the password is written and never read back, and the hash is in no answer.

The audit entry `registration_password_changed` says whether the password was set or switched off, for which event and by whom. It holds nothing of the password. Changing or switching it off touches no registration and no confirmation link that is still valid.

### Company sign-in on the submit

An event whose access method is the company sign-in has no bot challenge and no password.

- The signed cookie of the sign-in replaces the check of step 4.
- A request without a cookie that checks out is the one `401 sign_in_required`.
- The address that is registered is the one in the cookie.

See [Guest company sign-in](#guest-company-sign-in).

### Terms, companion and seats

**Terms and consents.**

- The terms must be accepted (422 under the terms otherwise).
- The time of the acceptance and of each extra consent that was ticked is stored.
- Only consents of this event's published texts are accepted. Any other key is a 400.

**A guest's companion.** The body may carry `companions`, a list of `{ name, answers }`.

- It is allowed only for an event that takes one (`max_companions` above 0, and never more than `MAX_COMPANION_SLOTS`, which is 1) and whose page offers the section.
- For any other event the key makes the body one the page did not send (400 `invalid_request`, the answer to any key the contract does not have), so the answer does not tell a stranger the setting.
- More than the event takes is a 422 with one sentence under `companions`. The number is judged again under the locks of the write (`too_many_companions`), where a setting lowered meanwhile is read as it is.
- The name goes through the schema of a registrant's name before it reaches `Registration.companions`: up to 100 characters, no link or address, no control or bidirectional character.
- The answers go through the boundary for a companion. Only the questions about a companion that are on the form are read. A key of the guest's own, an unknown key and `__proto__` are left out without an error.
- An entry with a key the page does not send is a malformed body.
- A refusal is a fixed sentence under `companion_name` or `companion_<key>`.

**Seats of a couple.**

- The guest and the companion take two seats.
- The decision to accept, hold or put on the waiting list, and the answer that the event is full, are made with both under the capacity lock, before the address is looked at. They do not depend on the address.
- The answer a guest gets is the same with a companion as without, with the same floor of time.

### The form's own boxes

Every form that asks a phone, a date or a time draws the product's own boxes, with no per-event switch.

- The page then carries a second fixed script under the same per-response nonce, so the policy gains no source and no `unsafe-inline`.
- Nothing of the database is put into either script. The country list is a hidden list of data rows, the same for every event, that the script reads as text and draws as text. The calendar and the lists of times are made from numbers and from `Intl` in the browser, as text.
- A form that asks a date or a time gets the code of those boxes and the templates they clone (markup written and escaped by the server). A form that does not is no heavier for them.
- The list of times offers a quarter of an hour in the minute column, and any time can still be typed.
- The script reads the language and region of the browser (`navigator.languages`) only to choose the order of day, month and year, the first day of the week and the clock. It is sent nowhere.
- The body, the answers (`YYYY-MM-DD`, `YYYY-MM-DDTHH:mm`) and the sentences of a refused field are the same.

### Load, mail and logs

**Lock held.**

- An import holds the event's capacity lock while it runs, and the route only tries for the lock.
- After about two seconds it answers `503 {"error":"try_again"}` with `Retry-After: 5` and nothing written, the same for every address.
- At most three submissions per process try at once, so the connection pool stays free for staff.

**Mail budgets.**

- The mail of a new registration is withheld, and the registration is stored, when its address has had 3 mails in 24 h across the instance or when the event has used its budget (see [Public and authentication](rate-limiting.md#public-and-authentication)). The answer does not change.
- A spent event budget writes one `registration_mail_withheld` warning an hour per event to the system log, with the event id and nothing else.

**Send again.** A form sent again for an address whose registration still waits for its confirmation queues the same link once more.

- The row of the confirmation mail is put back in the queue, so the link is the same and it expires when it did.
- It happens at most once in 10 minutes for a registration.
- It is held to the address's budget, the event's budget of mail rows, and the event's budget of resends. The rows do not grow with a resend, so it has a count of its own: the same cap, kept in the rate-limit store.
- What the second submission typed is not stored.
- The answer, the headers and the time are those of every other address.

**Logs.**

- Nothing that identifies a guest, or the guest's companion, is logged, and no password or hash.
- An unexpected failure logs the class of the error, its database error code and the route name. The guest gets `500 {"error":"internal_error"}`.

### Origin of a request

An event's switch `keep_origin` controls what the route keeps about where a request came from. It is on by default and any administrator of the event can change it.

With it on, `POST /r/:slug` keeps:

- the client address, which is the one the rate limits use, so a guest cannot pick it with a header;
- the approximate country and region of it from the GeoIP data (never a city, empty without a database);
- the time zone the page sent (only a zone the product knows).

None of it is written to a log, an error, a toast or an audit entry. The detail of a request carries it for staff who can open requests (an operator gets 403), and it is deleted with the row. See [DATA-PROTECTION.md](../../../DATA-PROTECTION.md).

## Address confirmation

A guest who registers by the public link gets a mail with a link, and the registration waits for the click (24 hours). `GET` and `POST /r/:slug/confirm/:token` are the two routes behind that link. They are anonymous, and the link is the only proof they have, so everything rests on the signature in it.

| Control | What it does |
|---------|--------------|
| The link | `/r/<event slug>/confirm/<registration id>.<signature>`. The signature is an HMAC of the registration id, made with the instance key under a prefix of its own, and nothing is stored. It is compared in constant time. The link for a registration is always the same, so a mail that is sent again carries it unchanged. |
| A bad token | A token that is not shaped like one, or whose signature does not match, answers the one 404 of the registration routes, byte for byte, before anything is read from the database. The same 404 answers an unknown event, registration off and an archived event. A stranger who guesses links learns nothing. |
| Opening does not confirm | `GET` (and `HEAD`) shows a page with a button and changes nothing. Mail scanners, link previews and prefetching browsers open the links of a message, so opening cannot be what confirms. The page says nothing about the registration, and is the same page for a registration that exists and for one that does not. |
| The button | `POST` confirms. It is a plain form that posts to the page's own address, with no script on the page. It has the cross-site check, the per-IP limit (`registration:confirm`, shared with the page) and a 1 KB cap on a body that is never read. |
| What the answer says | The link is the proof of the address, so the answer says where the registration stands: registered, waiting for the organisers, on the waiting list, already confirmed, expired, already registered as an attendee, event full, or try again. It holds no name, address or answer of the guest. A registration that the organisers turned down is told as "already confirmed", as a rejection is not told when the organisers chose not to send the mail. |
| Expiry | The link works until `confirm_expires_at`, 24 hours after the registration. The service judges it by the clock read after both locks are held, on every try, so a link that runs out while the request waits is expired. A link that ran out and a registration that was deleted answer alike: which it is depends on when the clean-up last ran. |
| What closes it | Registration off, an archived event or an unknown event: the 404. An event that is over: the closed page. The access method, the bot check keys, the texts and the questions of the form do not close it. A guest who holds a link is not turned away because they changed meanwhile. |
| Locks | The same as a submission: the capacity lock and the registration queue, taken by trying. A held lock (an import, an erasure) ends the transaction with nothing written. After about two seconds it answers `503` with `Retry-After: 5` and a page with a button to try again. The link stays valid. |
| Twice | A second click, or several at once, finds the registration placed and says so: one attendee, one ticket mail, no error. |
| Erased | An erasure deletes the registration, so its link finds nothing. An erasure that is still running holds the queue, and the confirmation does not go ahead. |
| Logs | The access log holds `/r/<event slug>/confirm/[redacted]` and a short hash that tells two requests for one link apart from other links. A failure logs the class of the error only. |

Two things are different from the submit route, on purpose:

- There is no floor of time on the answers. Only the holder of a valid link reaches the database, and what they are told is about their own registration.
- The form's own conditions do not apply, as the row "What closes it" says.

**What stays outside Admitto.**

- A reverse proxy or a CDN in front of the app logs the full path, and so holds the link for as long as it keeps its access log. The link is worth 24 hours at most, and only until it is used.
- Redact the path of `/r/*/confirm/*` in those logs, or keep them short.
- The mail provider's Sent Items holds the mail with the link, as it holds any other mail.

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

- It is `<instance address>/sso/callback`, and `https://<own address>/sso/callback` for each event that has an address of its own (see [An event's own address for guests](#an-events-own-address-for-guests)).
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

## An event's own address for guests

An event can have an address of its own for its guests, for example `summit.acme.example` (D-C6). Every link a guest is sent (the form, the confirmation, the ticket, the QR image, the images and the map in a mail) then points at it, and the address of the panel does not reach a guest.

The data, the setting, the choice of host in the links, the routing by host and the check of the address are in place. The organisation's IT department points the name at the instance (a CNAME and HTTPS are theirs: Admitto issues no certificate). The first check that finds the name working verifies it.

### Setting the address

| Control | What it does |
|---------|--------------|
| Who sets it | A superadmin alone: `GET` and `PUT /api/admin/events/:eventId/registration/custom-domain`, checked on the server on both (an organisation admin and an operator get 403). A wrong host, or one typed by a hijacked organiser account, would be where the ticket tokens of every guest of the event are sent, so it is not an organiser's setting. |
| Request guards | The `PUT` has the cross-site check, a 1 KB body cap and the archived-event guard (403 `event_archived`). It is not part of the registration settings an organiser saves, and a save of those leaves it, and its proof, as they were. |
| One address, one event | `EventRegistrationSettings.custom_domain` is unique. Removing it (`null`) frees it for another event. |
| What a change takes back | Any change of the address, to another or to none, resets `custom_domain_status` to `unchecked` and clears `custom_domain_check_result`, `custom_domain_verified_at` and `custom_domain_checked_at`: the proof of the old address says nothing about the new one. Saving the address an event has already changes and records nothing. A CHECK keeps a verification from outliving its address. |
| Audit | `registration_custom_domain_updated`: the event, the address before and after (an address is not personal data) and by whom, in the transaction of the change. |

**What the address may be.** It is a bare host name (`parseCustomDomain` in `@admitto/shared`, written once for the server and the panel).

- It is lower case, at most 253 characters and 63 in a label, with at least one dot.
- Internationalised names are stored as punycode. The conversion is the one of the WHATWG `URL` parser, after the characters have been checked, so nothing of a path or an authority reaches it.
- It has no scheme, port, path, query, user information, space, IP address (also `0x7f.1` and a name that ends in a number) or trailing dot. It is not `localhost`, `*.localhost`, `*.local` or `*.internal`.
- A refusal is `422 custom_domain_invalid` with `problem`, a fixed word, and never the value.
- The server also refuses the host of the instance itself (`problem: instance_host`: the panel would be taken for a guest page) and an address another event holds (`409 custom_domain_taken`; the unique index decides a race).
- The table repeats the shape in a CHECK (lower case, `[a-z0-9.-]`, 1 to 253 characters).

### Where the address is used

**When it is used.** Only once `custom_domain_verified_at` is set, by the first check that finds the address working (see "The check" below).

- An address that is set but not verified is not where guests are sent.
- A later failure of the check only warns. `custom_domain_verified_at` is never cleared except by a change of the address, so there is no silent return to the instance's address.
- `resolveGuestOrigin(event, instanceBaseUrl)` (`@admitto/shared`) is the ONE place that chooses the host. It also refuses a stored value that is not an address a superadmin may set.

**Which links.** `resolveAttendeeMailLinks` (drain, retry, ticket send, the link staff copy) and `buildAttendeeMailLinks` choose the host from the event, so no caller does.

- `ticket_url` and `qr_image_url` are on the event's own address.
- The wallet links stay on the instance's. The wallet, its providers' notifications and the panel stay on the main address.
- The registration mails take the confirmation link, the map and the branding images from the same choice. The guest's mail client fetches the images from the same host.
- The links to the legal texts are relative to the page they are on, so they follow the host.
- Old links on the instance's address keep working.
- The address is read from the database when a mail is sent, so a mail queued before the address was verified is sent with it.

**Sign-in.** The return address at the identity provider is one per host (see [Guest company sign-in](#guest-company-sign-in)).

**Bot challenge.** A Turnstile token whose host is the event's own address is accepted once the address is verified, as one solved on the instance's always is. An address that is only set, and the address of another event, are not accepted. The expected hosts are read from the event, not from the request.

### The check

`checkEventDomain` (`@admitto/mail-delivery`) asks `GET https://<address>/.well-known/admitto-domain-check` and compares the `mac` with `verifyDomainCheck`.

It is the ONLY writer of `custom_domain_status` (`unchecked`, `ok`, `failing`), `custom_domain_check_result`, `custom_domain_checked_at` and `custom_domain_verified_at`. It returns one of six results:

| Result | Meaning |
|--------|---------|
| `ok` | The address answers with this event's proof. |
| `dns_failed` | The name does not resolve. |
| `tls_failed` | The certificate or the handshake is refused. |
| `wrong_target` | Any answer that is not this event's proof: a status other than 200, a redirect, a page, a wrong or foreign `mac`, an answer over 1 KB, or the instance's own host. |
| `unreachable` | Refused, reset or no answer within the 5-second deadline. |
| `not_verifiable_from_server` | The name resolves to a private address, as a name of an internal DNS does. This is information, not a fault, and the status stays `unchecked`. |

**The client of the check.** It is the one SSRF-safe client every operator-chosen address is reached with, not a second one.

- `resolveSafeHostname` and `awaitWithAbortSignal` (`@admitto/shared`, `ssrfGuard.ts`) refuse a private, loopback, link-local or metadata address at the lookup.
- `withPinnedFetch` (`@admitto/mailer`, over `createPinnedDispatcher` of `@admitto/shared`) connects to the validated address only, keeping the name for the TLS check. A second lookup at connect time cannot be answered differently.
- It uses HTTPS only, port 443, and follows no redirect. One 5-second deadline covers the lookup, the connection and the body, and at most 1 KB of the body is read.
- Nothing of the answer or of an error is stored or returned: only one of the six words.

**Who asks.**

- A superadmin, with `POST /api/admin/events/:eventId/registration/custom-domain/check` ("Check now"). It is superadmin only, has the cross-site check and the archived-event guard, and allows 5 a minute per user (`admin:domain-check`).
- The worker job `registration_mail`, on each tick, for the addresses never checked or last checked over a day ago, five at a time, after the mail of the tick.

Neither is a request of a stranger, and no request of a stranger can start a check.

**Two checks at once.**

- The result is written under the lock of the event's settings row, judged against what the row holds when its turn comes.
- A result for an address that was changed meanwhile is dropped. A result that began before another check finished is dropped.
- The first `ok` sets `custom_domain_verified_at` once. The time written is read after the request.

**What is shown.**

- Event settings, General (card Address for guests) shows every administrator of the event how the address stands. `own_address` in the settings answer holds the address, the status, the result word, whether it was verified and the time.
- The Registration tab warns when an address that was verified fails its check.
- Settings, Health shows the row "Event addresses": degraded, with the host names, when a verified address has failed.
- An address that never worked is counted and not warned about: it is being set up.

**Not read.** The expiry date of the certificate. The pinned fetch hands back the response and not the connection, so reading it would take a second client with a socket of its own. An expired certificate shows as `tls_failed` at the next check.

### Routing by host

The first middleware after the access log (`apps/web/src/guest-host/`) names the kind of host.

- The host is `resolveRequestOrigin`: `X-Forwarded-Host` only from a trusted proxy, else the host the request came to. Nothing else reads `Host` for this.
- A name that cannot be an address (`localhost`, an IP address) and the host the configuration names as the instance's are never looked up.

**On a guest's address.** The address of a verified event serves only that event's guest side:

- `/r/<slug>/...` (the form, its sign-in, the confirmation), `/sso/callback` and `/legal/<slug>/...`;
- `/t/...`, `/q/...` and `/m/...`;
- `/assets/*`, `/uploads/*`, `/vendor/*`, the five icon files and `/.well-known/admitto-domain-check`.

`GET` and `HEAD` of `/` go to `/r/<slug>`, the slug read from the table. Everything else, whatever the method, is the one public 404 of the registration routes, byte for byte, with no theme and no database read. That includes `/admin`, `/login`, `/operator`, `/account`, `/api/*` with `/api/ingest` and the wallet webhooks, `/healthz` and `/readyz`.

This is a list of what is allowed. A new route is hidden until it is listed ([docs/dev/guest-host-routes.md](../../dev/guest-host-routes.md)), and a test fails while a route of the application is on neither list.

**One address, one event.**

- A page under another event's slug is that 404.
- A ticket page, a wallet route, a QR image or a map image of another event's is the 404 of a thing that is not there, found by the handler after it has resolved the ticket.
- The callback of the company sign-in compares the event of the state with the event of the host and refuses a state of another event before it asks the provider for anything.

**Other hosts.** The host of the instance, a pending address (set, not verified) and any other host are served as before, panel included, with one addition: `GET /.well-known/admitto-domain-check` answers for any address that is set. The host of the instance is never a guest's, whatever the table holds. The setting refuses it, and the lookup refuses it for a row written by hand.

**The proof.** `GET /.well-known/admitto-domain-check` answers `{"ok":true,"mac":"<base64url>"}`.

- `mac` is `signDomainCheck(eventId, address)` (`@admitto/crypto`: HMAC-SHA256 of the app's key over `domain-check:<event id>:<address>`).
- It is deterministic, public and says nothing of the key or the event id.
- The check of the address recomputes it with `verifyDomainCheck`.
- It has the public per-IP limit.
- On a host that is no address of an event it is the 404 of a path that is not there.

**The memory.** A host is looked up once and remembered in the process.

- The cache holds an address for 30 seconds and a host that is not an address for 10. It holds at most 1000 hosts of each kind (the oldest goes).
- So names made up by a stranger cost one indexed read each, and cannot grow the memory or push the real addresses out.
- A superadmin's change of an address through this process clears the cache. Another process catches up within 30 seconds.
- A failed read is an error (500) that names neither the host nor what the database said, never a quiet "not a guest's address".

### Cookies, headers and IT

**Cookies and headers.**

- The cookies of the guest (the flow of the sign-in, its session) are host-only and `Secure`, as on the instance. `Origin` of a `POST` must be the host's own origin (403 from another).
- The headers of the guest's pages, the CSP included, are those of the same pages on the instance.
- The application alone sends `Strict-Transport-Security`: the nginx of the compose stack adds none. Every answer to an HTTPS request carries it (a file, a 404 and an error included).
- On a guest's address it has no `includeSubDomains`. The address belongs to the organisation's domain, and a page of ours must not pin HTTPS for the rest of its tree.
- A proxy or CDN in front must not add its own `Strict-Transport-Security` with `includeSubDomains` for guest addresses.
- An answer of the proxy itself (nginx 502, 504 or 413, or the 400 for a malformed request target) carries none, because the application did not make it.

**For IT.**

- A CNAME to the instance, HTTPS and the certificate.
- The proxy passes `Host` or `X-Forwarded-Host` (the cross-site check and the sign-in compare it).
- A host behind Cloudflare Access needs a bypass for the paths above.
- With the company sign-in, `https://<address>/sso/callback` in the provider's allowed redirects.
- With Turnstile, the address among the widget's hostnames.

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

## A guest's companion (staff)

An Administrator corrects or removes the person a guest brought: `PATCH` and `DELETE /api/admin/events/:eventId/attendees/:id/companion`. The companion is a third party who never gave Admitto anything, so what these routes accept, log and answer is kept narrow.

| Control | What it does |
|---------|--------------|
| Access | An admin of the event's organisation or a superadmin, checked on the server: by the archived-event wrapper, and again when the handler loads the attendee. An operator gets 403, and so does an admin of another organisation. Both routes have the cross-site check. An archived event answers 403 `event_archived` (unlike an erasure, a companion is not changed after the event is archived). |
| What can be sent | `PATCH` takes `{ name, custom_data }` and no other key (400 `validation_failed`). `DELETE` takes no body. The name and the answers go through the boundary the registration form uses (`registrantNameSchema`, `buildRegistrantCustomData` for the companion's questions). A link or an address as a name, an answer that is not text or too long, an invisible or bidirectional character, a question about the guest, an unknown key and `__proto__` are refused or left out in the same way. A refusal is a fixed code that holds none of the input. |
| Who is refused | An attendee who was erased (409 `attendee_erased`), an id that is no attendee of the event (403), a guest who has no companion (404 `companion_not_found`). A route never adds a companion, because a companion takes a seat, and seats are taken under the capacity lock by an admission. |
| Locks | An edit takes the attendee's row lock before it reads or writes anything of the attendee, and leaves the registration as the guest sent it. A removal also clears the guest's registration copy, so it takes the registration queue first and the attendee's row second (the order in `docs/dev/attendee-erasure.md`, "Taking locks: one order"). Against an erasure, the removal of the attendee and the deletion of the registration, each side first, the second finds the work of the first whole and nothing of the companion is left. |
| Removal | The companion's name and answers are deleted from the companion table and from `Registration.companions`, in one transaction with the audit entries, so a failure of an entry undoes the removal. The place is free again. |
| Audit | `attendee_companion_updated` and `attendee_companion_removed`, in the attendee's activity log and the central audit log: the event, the attendee's id, the slot and, for a removal, `seats_freed: 1`. Never the name or an answer, also when a request fails. |
| Rate limit | The budget of editing the attendee (`admin:attendee-patch`): 20 a minute per user and attendee. |

## Showing sensitive answers (staff)

An Administrator shows the answers to the questions marked sensitive, one person at a time: `POST /api/admin/events/:eventId/registrations/:id/reveal` and `POST /api/admin/events/:eventId/attendees/:id/reveal-sensitive`. It is the only place that returns them (everything else leaves them out, see [DATA-PROTECTION.md](../../../DATA-PROTECTION.md#sensitive-attendee-fields)), so it is narrow and every use is on record.

| Control | What it does |
|---------|--------------|
| Access | An admin of the event's organisation or a superadmin, checked on the server in the handler. An operator gets 403, and so does an admin of another organisation. Both routes have the cross-site check (403 `forbidden`) and take no body. They work on an archived event. |
| What is returned | `{ guest, companions }`: the answers to the questions that are sensitive now, by key, that have a value, for the person and each companion that has any. Never an answer to an ordinary question. The response is `Cache-Control: no-store`. |
| Who is refused | An erased attendee (409 `attendee_erased`), an id that is no attendee of the event (403), a registration that is not in the event or was deleted (404 `not_found`). |
| Locks | An attendee: the row lock (`lockAttendeeRow`) before anything is read. A registration: the registration queue, which an erasure and a deletion hold. A request that arrives while one of them is open waits and then finds the person gone. |
| Audit | `sensitive_data_revealed` in the event's activity log and in the central audit log, written in the transaction that reads the answers: a failed entry fails the request and no answer is returned. One entry of each kind for every successful click, also for a person with no sensitive answer. They hold the event, the person's id, the number of values and the keys of the questions, never a value. |
| Rate limit | `admin:sensitive-reveal`, per user across both routes: 20 a minute and 200 an hour. The 429 is `sensitive_reveal_limit` with `Retry-After` set to the window of the check that refused. Retune with `RATE_LIMIT_OVERRIDES`, an array with one entry per check. |
| Logs | No answer is written to a log line, an error or an audit entry, also when a request fails. |
