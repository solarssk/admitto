# Security controls: guest registration form

What a stranger can do with the public registration form and its address confirmation link: the order of checks, the one 404, the bot challenge, the event password and every limit.

[Back to the guest registration overview](guest-registration.md)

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
- an event whose access method is the company sign-in and that has no identity provider chosen, or one that is not enabled.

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
- The mail budgets (`registration:mail-recipient-first`, `registration:mail-recipient`, `registration:mail-event`) still bound the mail. The registration list or the seats can still fill with junk.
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

See [Guest company sign-in](guest-access-methods.md#guest-company-sign-in).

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

**Late changes of the way in.** The write checks, under its locks, that what let the request in still holds.

- It reads the method, the password hash, the provider, its restriction and the bot check again, and holds the settings row until it is done.
- A change saved since the request was let in stores nothing and answers `503 {"error":"try_again"}`. The next try meets the new settings.

**Mail budgets.**

- The mail of a new registration is withheld, and the registration is stored, when its address has had 10 first mails in 24 h across the instance or when the event has used its budget (see [Public and authentication](rate-limiting.md#public-and-authentication)). The answer does not change.
- A spent event budget writes one `registration_mail_withheld` warning an hour per event to the system log, with the event id and nothing else.

**Send again.** A form sent again for an address whose registration still waits for its confirmation queues the same link once more.

- The row of the confirmation mail is put back in the queue, so the link is the same and it expires when it did.
- It happens at most once in 10 minutes for a registration.
- It is held to the address's budget, the event's budget of mail rows, and the event's budget of resends. The rows do not grow with a resend, so it has a count of its own: the same cap, kept in the rate-limit store.
- What the second submission typed is not stored.
- The answer, the headers and the time are those of every other address.

**Registered already.** A form sent again for an address whose registration waits for a decision, is on the waiting list, or is accepted with a place that is still held queues a short notice to that address (`registration-known`).

- It goes to the address on the registration, so only its owner reads it. The answer, the headers and the time are those of every other address.
- It names no state and holds no ticket, link, name or answer. The built-in text uses only the event's own values, and the row of the mail holds no address and no text. Nothing the second submission typed is stored, sent or logged.
- It follows the limits of the link: once in 10 minutes for a registration, counted from its newest mail of any kind (so a guest who was just mailed a ticket gets no notice a second later), 3 repeat mails a day for an address across the instance, the event's mail budget and its budget of resends. A spent limit withholds the mail and changes nothing a sender can see.
- The address has two budgets. Repeats (the link again and this notice) share one of 3 a day. The first mail of a new registration has its own of 10 a day, so repeats that a stranger causes do not hold back a first link for another event.
- What is left: someone who registers an address for 10 events in a day uses up its first mails until the window passes. Nobody has proven the address at that point, so the cap stays to bound what one mailbox can be sent.
- It waits while another mail of the registration is queued or went wrong (failed, bounced or refused). The list of requests and the staff's retry work on the newest mail of a registration, and a notice that a stranger caused must not hide a failure that staff can still send again.
- It is not sent to a refused guest, to an accepted guest whose ticket was revoked or cancelled, to an address that only an attendee holds (an import), or through single sign-on. The worker checks the same rule again before it sends.
- An erasure deletes the registration and its mail rows, so a notice that has not passed the worker's last check is never sent. One that has passed it can still go out once, as any registration mail can (the in-flight case in [attendee-erasure.md](../../dev/attendee-erasure.md)).
- Why: a mail to the owner is the usual way to tell a guest who forgot, and it tells a stranger nothing (OWASP's guidance on user enumeration). The limits are throttling in the sense of NIST SP 800-63B, so the mail cannot be used to flood a mailbox. The content and the logs keep to what is needed (GDPR Article 5(1)(c), Article 32).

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
| What the answer says | The link is the proof of the address, so the answer says where the registration stands: registered, waiting for the organisers, on the waiting list, already confirmed, expired, already registered as an attendee, event full, or try again. It holds no name, address or answer of the guest. |
| A request that was turned down | A registration that the organisers turned down is told as "already confirmed", as a rejection is not told when the organisers chose not to send the mail. |
| Expiry | The link works until `confirm_expires_at`, 24 hours after the registration. The service judges it by the clock read after both locks are held, on every try, so a link that runs out while the request waits is expired. |
| Expired or deleted | A link that ran out and a registration that was deleted answer alike: which it is depends on when the clean-up last ran. |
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
