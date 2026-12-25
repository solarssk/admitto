# Security controls: guest registration

The security controls of the guest registration form and its staff settings: legal texts, form submission, address confirmation, company sign-in, an event's own address for guests, the registration gate, a guest's companion and showing sensitive answers.

The public form is the one anonymous surface that writes a guest's personal data. Every route on it answers a stranger as little as possible, costs the system little, and is bounded by limits. Staff routes for the same data check the role on the server and write an audit entry that never holds the data itself.

Read this page when you need to:

- check what a stranger can learn from, or do to, the public registration routes;
- find the exact limit, status code or header of a registration route before you change it;
- check how the access methods (link, password, company sign-in) and bot protection work;
- check who may change registration settings, a guest's companion or sensitive answers.

[Back to the overview](../SECURITY-CONTROLS.md)

The detail is on one page per topic:

| You need | Read |
|---|---|
| The public form: order of checks, the one 404, bot challenge, event password, limits, address confirmation | [Guest registration form](guest-registration-submit.md) |
| The company sign-in for guests, and the settings and gate that open or close a form | [Guest access methods and the gate](guest-access-methods.md) |
| An event's own address for guests, the domain check and its cache | [An event's own address](guest-own-address.md) |
| Legal texts, a guest's companion, showing sensitive answers | This page, below |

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

Registration cannot be turned on, and its access method or consents cannot change, while the texts it needs are not published. Turning it off and changing other switches stay possible.

- Turning registration on is refused with 409 `registration_not_ready` and the blocker `legal_documents`. So is changing the access method or the consents of an event that has registration on.
- The refusal lasts until the privacy notice, the terms and every extra consent the event asks for are published. See [Registration settings and the gate](guest-access-methods.md#registration-settings-and-the-gate).
- A text that registration needs cannot be withdrawn or deleted while registration is on (409 `legal_document_in_use`).
- The check and the withdrawal take one lock per event, so they cannot interleave.

## A guest's companion (staff)

An Administrator corrects or removes the person a guest brought: `PATCH` and `DELETE /api/admin/events/:eventId/attendees/:id/companion`. The companion is a third party who never gave Admitto anything, so what these routes accept, log and answer is kept narrow.

| Control | What it does |
|---------|--------------|
| Access | An admin of the event's organisation or a superadmin, checked on the server: by the archived-event wrapper, and again when the handler loads the attendee. An operator gets 403, and so does an admin of another organisation. Both routes have the cross-site check. |
| Archived event | An archived event answers 403 `event_archived` (unlike an erasure, a companion is not changed after the event is archived). |
| What can be sent | `PATCH` takes `{ name, custom_data }` and no other key (400 `validation_failed`). `DELETE` takes no body. |
| The boundary | The name and the answers go through the boundary the registration form uses (`registrantNameSchema`, `buildRegistrantCustomData` for the companion's questions). |
| What it refuses | A link or an address as a name, an answer that is not text or too long, an invisible or bidirectional character, a question about the guest, an unknown key and `__proto__` are refused or left out in the same way. A refusal is a fixed code that holds none of the input. |
| Who is refused | An attendee who was erased (409 `attendee_erased`), an id that is no attendee of the event (403), a guest who has no companion (404 `companion_not_found`). A route never adds a companion, because a companion takes a seat, and seats are taken under the capacity lock by an admission. |
| Locks of an edit | An edit takes the attendee's row lock before it reads or writes anything of the attendee, and leaves the registration as the guest sent it. |
| Locks of a removal | A removal also clears the guest's registration copy, so it takes the registration queue first and the attendee's row second (the order in `docs/dev/attendee-erasure.md`, "Taking locks: one order"). |
| Against other work | Against an erasure, the removal of the attendee and the deletion of the registration, each side first, the second finds the work of the first whole and nothing of the companion is left. |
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
| Audit | `sensitive_data_revealed` in the event's activity log and in the central audit log, written in the transaction that reads the answers: a failed entry fails the request and no answer is returned. |
| What an entry holds | One entry of each kind for every successful click, also for a person with no sensitive answer. They hold the event, the person's id, the number of values and the keys of the questions, never a value. |
| Rate limit | `admin:sensitive-reveal`, per user across both routes: 20 a minute and 200 an hour. The 429 is `sensitive_reveal_limit` with `Retry-After` set to the window of the check that refused. Retune with `RATE_LIMIT_OVERRIDES`, an array with one entry per check. |
| Logs | No answer is written to a log line, an error or an audit entry, also when a request fails. |
