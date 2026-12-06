# Security controls: an event's own address for guests

How an event can have its own address for guests, how the host is judged, the domain check and what the lookup cache holds.

[Back to the guest registration overview](guest-registration.md)

## An event's own address for guests

An event can have an address of its own for its guests, for example `summit.acme.example` (D-C6). Every link a guest is sent (the form, the confirmation, the ticket, the QR image, the images and the map in a mail) then points at it, and the address of the panel does not reach a guest. The wallet links are the exception: they stay on the instance's address.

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

**Sign-in.** The return address at the identity provider is one per host (see [Guest company sign-in](guest-access-methods.md#guest-company-sign-in)).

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
