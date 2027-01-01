# Erasing an attendee's personal data

This page is the overview of attendee erasure. It explains what `eraseAttendees` does, how job errors avoid personal data, and which rules your code must follow when it touches attendee data. Developers and coding agents should read it before they change code that reads, writes, sends or exports attendee data. Auditors and privacy officers can use it to check what erasure removes, what it keeps, and what stays outside Admitto.

Read this page when you:

- add a column, table, route, job or export that holds or touches attendee data
- need to know what an erased attendee looks like afterwards
- need to know which data erasure leaves in place on purpose

`eraseAttendees` ([`packages/tickets/src/erase-attendees.ts`](../../packages/tickets/src/erase-attendees.ts)) anonymises attendees in place. This is what it guarantees:

- The row stays, so the Reports totals and the admission log keep their numbers.
- Capacity is the one thing that moves. A person who is not admitted yet, on an event that is not archived, becomes `cancelled`, and their place is free again.
- Nothing that identifies the person or opens their ticket is left.

Erasure is a different action from removing an attendee. A removal is a hard delete for mistakes, and it changes Reports.

The detail is on one page per topic:

| You need | Read |
|---|---|
| To start an erasure, or to know what an API answer, a CLI flag or a screen means | [The API, the CLI and the screens](attendee-erasure/api-cli-and-screens.md) |
| The difference between erasing and removing, and what a removal deletes | [Removing an attendee](attendee-erasure/removing-an-attendee.md) |
| To know which files an erasure leaves in storage, and who deletes them | [Files left in storage](attendee-erasure/files-left-in-storage.md) |
| To change anything that touches a wallet pass at the provider | [Passes still at the provider](attendee-erasure/passes-at-the-provider.md) |
| To change code that reads or writes attendee data | [Rules for code](#rules-for-code) on this page |

## What happens

`eraseAttendees` runs inside the caller's transaction, once for each attendee that is not erased yet. The table shows what it does to each kind of data.

| Where | What erasure does |
|---|---|
| Attendee | Name and email become placeholders (`Erased attendee`, `erased-<id>@erased.invalid`). Names, company, department, custom answers, ticket token, QR payload, agency ids and public ref are cleared. `erased_at` is set. Admission time is cut to the hour in the event timezone. |
| Attendee status | A person not admitted yet, on an event that is not archived, becomes `cancelled`, so their places are free (theirs and their companion's). Otherwise the status stays. |
| Companion | The row of each companion stays: the name becomes a placeholder (`Erased companion`) and the answers are cleared. A companion holds a place only while the attendee is active, so the places of an attendee who was cancelled by the erasure are free, and the places of one who was admitted (or whose event is archived) stay taken. |
| Notes, activity log | Deleted. |
| Check-ins | Kept without notes, with the time cut to the hour. Because of that cut, "undo the last scan on this device" refuses when an erased scan on the device could have been the last one (it cannot tell). It does not undo an older, live attendee instead. |
| Email deliveries | Kept as rows for the Mail report, without recipient, subject, body, provider message id and error text. Mail still waiting to go out is cancelled first. |
| Wallet pass | Links, device and tokens cleared. Provider ids stay until the pass is deleted at the provider. A row that holds only the id reserved for a pass (its provider id was never saved) also stays, until the provider has answered for that id ([Passes still at the provider](attendee-erasure/passes-at-the-provider.md#passes-still-at-the-provider)). |
| Central audit log | The "created manually" entry loses the name and email it recorded. |
| Guest registrations | Deleted with their queued mail: the one the person was accepted from, and every one in the event with one of their addresses that no other attendee was accepted from. |

## Job failure privacy

Failed import and export jobs store and show only fixed error text, so an exception message cannot leak personal data. This section lists what is protected and what is not.

What is protected:

- Import and export workers persist only fixed error categories, never arbitrary exception messages.
- Import capacity errors use fixed copy, even if an exception carries identifying text.
- The job-status APIs and import history accept only recognized fixed messages. Unknown historical errors receive a generic failure message, and job responses that are not failed carry no error.
- The stopped-by-erasure and stale-worker messages stay distinct.
- Import preview and enqueue failure logs use fixed categories.
- Export cleanup logs allow only recognized filesystem codes, plus the opaque file, job and event identifiers that cleanup needs.

What is not covered:

- The protection applies to new failures and application responses. It does not rewrite historical rows.
- Older rows may still hold raw exception text in `AdminJob.error`, and so may backups. Erasure does not scrub that historical column.
- An operator must assess those records under their data-minimization and DSAR (data subject access request) policy before a separately reviewed cleanup. There is no automatic history deletion, and no claim that all stored copies are erased.
- Row feedback of a successful import keeps using the import-result scrubbing described under [Not done by the function](#not-done-by-the-function).

## Rules for code

This section lists what your code must do when it touches attendee data. Each rule says what to do and why.

- **New column or table on an attendee?**
  - `packages/tickets/test/erasure-inventory.test.ts` fails until you decide what erasure does with it (cleared, kept, deleted).
  - Add the behaviour to `eraseAttendees` and its test too.
- **A guest's registration is personal data too.**
  - A `Registration` (the form submission) holds the name, address, answers and a companion of a person who may never become an attendee, and of an accepted one it keeps a copy after the attendee is erased.
  - The inventory records `deleted` for every column, and `attendee_id` is a real relation so that the test finds the table. Whatever erases or removes an attendee must delete the registration as well: the one linked by `attendee_id`, and the ones in the same event with one of the person's addresses (`collectAttendeeAddresses`, see "How an address is matched" below).
  - A registration that another attendee was accepted from is that attendee's, even with the same address (two attendees can hold one address in two spellings). It goes when that attendee is erased or removed.
  - `RegistrationMail` has no address or text of its own and goes with its registration (cascade).
  - Staff delete a registration with `deleteRegistrations` ([Deleting a guest registration](attendee-erasure/removing-an-attendee.md#deleting-a-guest-registration)). An accepted one erases its attendee with `eraseAttendees`. Never delete an accepted registration on its own: the attendee would keep the person's data.
  - The company sign-in of a guest adds `sso_provider_id` and `sso_subject` (the provider's stable id of the person, `sub`), which go with the row like the address does. The table of the state of unfinished sign-ins (`RegistrationSsoState`) has no attendee, no address and no `sub`, so it is not in the inventory; the worker deletes it once it has run out.
  - Where the request came from (`submitted_ip`, `submitted_timezone`, `submitted_country`, `submitted_region`, written only while the event's `keep_origin` is on) is personal data too: the address identifies a person and the rest says where they were.
    - All four go with the row, and none is copied to the attendee, to a log or to an audit entry.
    - The list of requests carries the zone alone (`time_zone`, read from the same row with the rest of the list, so it is gone with the row); the address, the country and the region are read only for the window of one request.
  - A new column on `Registration` gets its decision in the same pull request.
- **A companion (+1) is attendee data too.**
  - An `AttendeeCompanion` is a guest's companion: a third party with no ticket, who holds a name and the answers to the event's companion questions. The inventory records `placeholder` for the name and `cleared` for the answers. The row **stays**: `eraseAttendees` empties it (`ERASED_COMPANION_NAME`, no answers) and never deletes it, and Remove from event deletes the rows by cascade.
  - **The seat goes with the attendee.** A companion holds a seat only while its attendee is active (`activeAttendeeWhere`: status outside `revoked` and `cancelled`).
    - So erasing someone who was not admitted cancels them and frees both seats, and erasing someone who was admitted frees none, because the status and the row stay. `countSeatsInUse` is the one count of seats (the active attendees plus their companions, in one statement), and `countActiveAttendees` the one count of heads.
    - The rule of "active" is written twice, as the Prisma where-clause and as the SQL of the seat count, from one list of statuses (`CAPACITY_EXCLUDED_STATUSES`); `attendee-companion-seats.test.ts` pins the two to each other for every status.
  - **Three functions write the table, and the erasure empties it; no other code touches it.**
    - `createAttendeeFromRegistration` writes the companions of a registration when it makes the attendee, in the transaction that counted the seats for them under the capacity lock and the registration queue. `seatsNeeded` and the rows it writes both come from `readRegistrationCompanions`, so the seats a guest was given are the rows they get.
    - `writeAttendeeCompanion` and `removeAttendeeCompanion` are for staff (the routes are in "The staff routes of a companion" below). Both refuse an attendee who is gone (`isAttendeeGone`), so a write that waits for an erasure finds the attendee erased and writes nothing, and an erasure that waits for a write empties what the write wrote.
      - `writeAttendeeCompanion` takes `lockAttendeeRow` as its first statement and no other lock. It leaves the registration alone. It replaces the answers to the questions asked of the companion (`applies_to = 'companion'`), and keeps the stored answers to any other key (a question that was deleted, or is asked of the guest now), without ever copying `__proto__`, `constructor` or `prototype` from stored data.
      - `removeAttendeeCompanion` takes the registration queue first and `lockAttendeeRow` second, because it also clears the copy in the registration (below).
        - The queue is step 5 of the order and the row is step 6, and a transaction that holds an attendee row must never wait for the queue. The attendee row is still the first statement that reads or writes anything of the attendee.
        - After it, the removal reads `Event.archived_at` and refuses (`event_archived`) when the event was archived while it waited for the queue, because archiving takes no queue. It takes no capacity lock: it takes no seat, and the seat it frees is freed under the attendee's row, as in an erasure.
        - It reports `seats_freed`: 1 for an attendee who holds seats, 0 for a revoked or cancelled one, who is out of the count already.
    - They never add a companion, because a companion takes a seat. To add one, take the capacity lock and count the seats first, in the order of locks below.
  - **The registration keeps what the guest submitted.** The accepted registration holds the companion as the form sent it (`Registration.companions`), as it holds the guest's own answers, and an edit by staff does not change that copy: it changes the attendee's companion only. The copy goes with the registration, when an erasure or a removal of the attendee deletes it, or when staff delete the registration. It also goes when staff remove the companion (next point).
  - **Removing the companion clears the copy.** Removing a companion is a privacy action: the person's name and answers are to be gone, and the request window would otherwise go on showing a person the guest no longer brings.
    - `removeAttendeeCompanion` deletes the row and, in the same transaction and under the registration queue, drops from `Registration.companions` of the registration the attendee was accepted from (`attendee_id`) the entry the row was written from.
    - Slot n is the n-th entry that `readRegistrationCompanions` reads, so `withoutSlot` counts the entries shaped like a companion and keeps any other entry as it is. An attendee with no registration (added by hand or imported) has no copy to clear. A removal that finds no row (`no_companion`) clears nothing.
  - **Who writes the copy.** A guest's submission does: `placeRegistration` stores `RegistrantSubmission.companions` as `Registration.companions`, after the route's boundary (`registrantNameSchema` for the name, `buildRegistrantCustomData(..., "companion")` for the answers) and only after it has counted the seats of the guest and each companion and has refused more than the event takes, under the capacity lock and the registration queue.
    - It stores what `readRegistrationCompanions` reads of the list, so the seats are the rows. Only `removeAttendeeCompanion` takes an entry out of it. No other code writes the column; a new writer goes through the same boundary and the same count.
  - **The staff routes of a companion.** `PATCH` and `DELETE /api/admin/events/:eventId/attendees/:id/companion` (`attendee-companion-routes.ts`) are for an Administrator of the organisation and a Superadmin, behind the cross-site check and the archived-event guard (403 `event_archived`; unlike an erasure, they do not work on an archived event).
    - `PATCH` takes exactly `{ name, custom_data }` and passes both to `writeAttendeeCompanion`, so the rules are the ones of the registration form, and a body over 128 KB (`MAX_COMPANION_BODY_BYTES`) is refused with 400 before it is read; `DELETE` takes no body.
    - An erased attendee answers 409 `attendee_erased`, a guest with no companion 404 `companion_not_found`, and neither route ever adds one.
    - Each writes `attendee_companion_updated` or `attendee_companion_removed` to the attendee's activity log and to the central audit log in the same transaction, with the event, the attendee's id, the slot and, for a removal, `seats_freed` (what `removeAttendeeCompanion` reports); the name and the answers are in no entry, no log line and no answer, also when the request fails.
    - The budget is the one of editing the attendee (`admin:attendee-patch`).
  - **How many companions** is `MAX_COMPANION_SLOTS` in `@admitto/tickets` (its value is 1) and nothing else: not the table, not the registration. What an event takes is its `max_companions` read through `allowedCompanions`, which never gives more than that number; the page, the route and the placement all read it there.
  - **A question about a companion** is an `EventCustomField` with `applies_to = 'companion'`. Its answer goes to `AttendeeCompanion.custom_data`, never to `Attendee.custom_data`, so every reader of an attendee's own answers reads the guest's fields only. `loadEventCustomDataFields(db, eventId)` defaults to `guest`. The readers that query the registry themselves (the Attendees list's filters, the custom fields report and its export) filter on `applies_to: "guest"`. A new reader of an attendee's answers does the same.
  - **Restoring an attendee** to an active status needs a seat for each (`countSeatsOfAttendee` in `guardPatchCapacityRestore`, under the capacity lock), and says so in places.
  - **The operator's card shows the companion's name.** The check-in card (`getAttendeeCard`) puts it first in the hint of an item for guests with a companion, because an operator has to know whom they welcome. The card of an erased attendee is refused, as it is for any item, so the placeholder (`ERASED_COMPANION_NAME`) never reaches the door; the attendee page, the Reports log and the exports do not carry the name.
  - **Which items a guest is offered** depends on whether they have a companion row (`itemAppliesToAttendee` in [`item-audience.ts`](../../packages/tickets/src/item-audience.ts)), which an erased attendee keeps. Every reader of an attendee's items applies that one rule; `item-audience.test.ts` fails for a new reader of the item tables that does not.
  - **People on site** are the admitted heads plus `countCompanionsIssued`: the "companion" item issued, to an active and admitted attendee who still has a companion row. A companion staff removed, and one of an attendee who was cancelled or whose check-in was undone, are not counted.
  - Never put a companion's name or answer in a log, an error or an audit entry. Ids and counts only.
  - Tests:
    - `companion-item.test.ts` (the item, who is offered it, and the count of the companions let in).
    - `registration-placement-companions.test.ts` (what a submission stores, the seats of a couple in every mode, the refusal under the locks, and couples racing for the last seats).
    - `apps/web/test/integration/registration-submit-companion.test.ts` (the route: the one answer for every address with or without a companion, the bodies it refuses, and a scan of the logs for the companion's name).
    - `attendee-companion-erasure.test.ts` (the seats of an erasure, a removal and a deleted registration, a scan of the whole database for the companion's name, and the copy cleared when staff remove only the companion).
    - `attendee-companion-write.test.ts` (the boundary, the order of the locks of an edit and of a removal, and each side first against an open erasure, removal or deletion of the registration).
    - `apps/web/test/integration/attendee-companion-routes.test.ts` (the staff routes: roles, the cross-site check, the archived event, an erased attendee, the bodies they refuse, an erasure that is open, the audit entries, and a scan of the logs and the answers for the companion's name, also when a request fails).
    - `attendee-companion-seats.test.ts`, `registration-concurrency.test.ts` and `apps/web/test/integration/shared-event-capacity.test.ts` (the last seats).
- **Reading a guest's answers (`custom_data`)?** A question can be marked sensitive, and its answers must not reach a list, filter, export, report or log.
  - Pass the value through `redactSensitiveCustomData`, or drop the field with `withoutSensitiveFields` (`sensitive-custom-data.ts` in `@admitto/tickets`), before it leaves the server.
  - `packages/tickets/test/sensitive-fields-inventory.test.ts` fails for a source file that reads `custom_data` and has no decision. Add the file there with `redacted` or `n/a` and a reason.
  - Deleting a sensitive field deletes its answers from the four places that hold them (`removeFieldAnswers`, in the transaction of the delete).
    - It stops the open exports and imports of the event as an erasure does (`stopOpenAttendeeJobs`, which takes the jobs first), before the custom fields lock, so an import that loaded the fields earlier cannot write the answers back, then the registration queue, the registration rows in id order, the attendee rows in id order and the companions' rows.
    - Making a field sensitive, or creating one sensitive, takes the jobs first too and invalidates the event's exports (`invalidateEventExports`).
    - An export that is running then does not record its file: the drain's write of the result locks the job row, judges it (still running, not invalidated) and writes in one transaction, and it takes the stored file back and closes the job when it does not write.
  - A sensitive answer is never put on a wallet pass (`resolveWalletCustomFieldPlaceholders` skips it, and the mapping route refuses it), on the check-in card or in an item's `content_fields` (`buildItemDetail` skips it, the item routes refuse it, and the question cannot become sensitive while an item shows it), or in a mail (the placeholders are a closed list; `sensitive-placeholders.test.ts` in `mail-templates`).
    - A new surface that puts an answer in front of an operator, a guest's phone or an inbox takes the same rule. `sensitive-surfaces.test.ts` in `packages/tickets/test` pins the first three.
  - **The one reader that returns them on purpose** is the administrator's "Show" (`revealSensitiveAnswers`, `sensitive-reveal.ts`; routes in `sensitive-reveal-routes.ts`). It reads inside one transaction that also writes its audit entries, so an answer never leaves without a trace.
    - For an attendee it takes `lockAttendeeRow` first and refuses an attendee who is gone (`isAttendeeGone`), so a request that waits for an erasure finds the person erased.
    - For a registration it takes the registration queue first (step 5 of the order below) and then reads, so a request that waits for an erasure or a deletion finds the registration deleted. No other lock. It returns the sensitive answers of the guest and the companion and never an ordinary one.
    - Never put an answer in an entry, a log line or an error. A new reader of that kind goes through it, and gets its own `reveals` entry in the inventory.
  - A staff edit treats an empty sensitive answer as "unchanged" (`withoutBlankSensitiveEntries`). The answers are erased with the rows above and need no code of their own. See [DATA-PROTECTION.md](../../DATA-PROTECTION.md#sensitive-attendee-fields).
- **Taking locks: one order.**
  - A transaction that takes several of these locks takes them in this order. A step it does not need is skipped, never taken later.
    1. The attendee job queue of the event (`lockAttendeeJobQueue`). An event deletion takes `lockEventForScopedWrite` before it.
    2. The rows of the event's open export and import jobs (`lockOpenAttendeeJobs`). An import holds its own job row.
    3. The ticket-type catalog of the event (`acquireEventTicketTypesLock`).
    4. The capacity of the event (`acquireEventCapacityLock`). In `runEventCapacityTransaction`, take the registration queue at the start of `work`, never in `prepare`: `prepare` runs before the capacity lock.
    5. The registration queue of the event (`lockRegistrationQueue`, [`registration-lock.ts`](../../packages/tickets/src/registration-lock.ts)).
    6. Rows: the event row (an event deletion), registrations before their mail, attendees in id order, and then what belongs to an attendee (deliveries, the wallet pass, check-ins).
  - One known exception, which cannot close a cycle: at its end an erasure or a removal updates the rows of finished exports and imports (`invalidateEventExports`, `scrubImportJobResults`), after its attendees. Their other writers are single statements, or an event deletion, which takes the job queue exclusively first, as the erasure does.
  - Who takes the registration queue:
    - an erasure and a removal, right after the job locks (`scrubAttendeeTraces` takes it again before it deletes registrations, only so that the delete never runs without it)
    - the deletion of an event, before the event row
    - every transaction that inserts, changes or deletes a `Registration` or `RegistrationMail` row: a submission (`placeRegistration`), a confirmation (`confirmRegistrationAddress`), an admission (`admitRegistrations`) or a rejection (`rejectRegistrations`), staff sending a failed mail again (`retryRegistrationMails`), a deletion by staff, the removal of a companion by staff (`removeAttendeeCompanion`, which clears the companion's copy in the registration), the clean-up of expired ones
    - the last check before a registration mail is sent, in a short transaction of its own, never held across the send (`checkRegistrationMailBeforeSend`, called by `drainRegistrationMails` in `@admitto/mail-delivery`)
  - The write of a send's result does not take it. It is one conditional update of the mail's own row, waits for nothing else, and finds no row when the registration went meanwhile.
  - A request that must not wait with a pooled connection (a guest's submission) uses `tryLockRegistrationQueue`, the same key without waiting, in the same place of the order. On `false` it ends its transaction and tries again later.
  - Where the writers of registrations in `packages/tickets` stand in that order:
    - `admitRegistrations` (staff, may wait): the capacity lock (`runEventCapacityTransaction`), the registration queue at the start of `work`, the registration rows in id order (`lockRegistrationsForUpdate`), then the attendees it inserts. It takes the capacity lock because it takes seats; the state of each row and the seats are read again under both, and a request that needs more seats than are free changes nothing.
    - `deleteRegistrations` (staff, may wait): the jobs of the event, the registration queue, the registration rows in id order, then the attendees of the accepted ones, in `eraseAttendees`. The jobs come first although most deletions erase nobody, because a row can turn out to be accepted only under the queue. No capacity lock: it takes no seat.
    - `placeRegistration` and `confirmRegistrationAddress` (a guest, never waits): the same order with both locks taken by trying (`runEventCapacityTransaction` with `tryLock`, `tryAcquireEventCapacityLock`, then `tryLockRegistrationQueue`) inside `runPublicWrite`.
      - It ends the transaction when a lock is held, pauses without a connection, lets only a few writes try at once in a process, and answers busy after about two seconds, with nothing written.
      - A submission takes the capacity lock even when it only stores a registration that waits for its address: one path, and the room for the guest is read under it.
      - A submission for an address whose registration still waits for its address also puts the row of the confirmation mail back in the queue (`requeueMailForMoment`, with `queuedAgain`, the reset that staff's retry uses too), under the same two locks: it writes a `RegistrationMail` row, and nothing of the registration.
    - `rejectRegistrations` (staff, may wait): the registration queue, then the rows. No capacity lock: it neither takes nor frees a seat.
    - `removeAttendeeCompanion` (staff, may wait): the registration queue, then the attendee's row (`lockAttendeeRow`), then the companion's row and the registration row it clears. No capacity lock: it takes no seat.
    - `revealSensitiveAnswers` for a registration (staff, may wait): the registration queue, then a plain read. It writes no registration and takes no row lock: every writer of a registration holds the queue, so the read sees what an erasure, a deletion or a decision left. For an attendee it is `lockAttendeeRow` alone.
    - `retryRegistrationMails` (staff, may wait): the registration queue, then the `RegistrationMail` rows it resets to `queued`. No capacity lock, and no `Registration` row: it neither takes a seat nor changes a state. An erasure or a deletion that came first has deleted the registration with its mail, and the retry answers `gone`.
  - **Read the clock under the locks.** A rule that depends on the time (a link that runs out, the end of the event) is judged by the clock read inside the transaction once the locks are held, on every try, and again after a call over the network.
    - A guest's write may wait for a permit and, between tries, for a lock, so the time the request came in is not the time it is judged.
    - `placeRegistration` and `confirmRegistrationAddress` do it; the tests hold the capacity lock, fake only `Date`, move it past the expiry or the end of the event, and let go (`registration-concurrency.test.ts`).
  - **The save of an event's registration settings** (`updateEventRegistrationSettings`, staff, may wait) takes neither the capacity lock nor the registration queue: it takes no seat and changes no registration, so it neither waits for an import or an erasure nor holds one up.
    - It takes two locks of its own, in this order: the questions of the event (`acquireEventCustomFieldsLock`) and then its legal texts (`acquireEventLegalDocumentsLock`, through `lockAndLoadLegalGateRows`). Then it reads the event, the settings row, the texts and the questions, and writes the row. The clock that judges the end of the event is read after both locks are held.
    - No other transaction takes both, and none takes either together with one of the six above, so they cannot close a cycle with them. Two saves wait for each other on them, so each reads what the other left (a save that turns registration on and one that changes the way in cannot both pass the gate on an event that is off).
    - The writers of the other side wait for the save and then find what it left: a question saved after registration is on is refused when the form would not ask it (`assertRequiredFieldStaysOnForm` reads the mode under the questions lock), and a text that registration needs is not withdrawn (`registrationNeedsLegalDocument` reads the mode and the consents under the texts lock).
    - The password routes (`.../registration/password`) take no lock. They write one column of the same row. The save clears that column, when the way in moves away from the password, in the one statement that writes the other columns, and reads whether it is set with a count, never the hash itself.
  - Why one lock for the whole event: an erasure finds a person's registrations by the addresses on their attendee row, which it can trust only once it holds that row (an edit can change an address until then).
    - An admission locks a registration first and writes the attendee afterwards. Rows taken in those two orders deadlock, and for an action under the GDPR that is a server error. Under the lock, one such transaction of the event runs at a time.
  - Never take it while you hold an event, attendee or registration row (step 6). It would wait for an erasure that waits for that row.
  - So the clean-up of expired registrations (`sweepExpiredRegistrations`, run by the worker job `registration_mail`) locks no row before the lock (not even with `FOR UPDATE SKIP LOCKED`). It reads the events that have expired ones with a plain query. Then, one transaction per event and batch, it takes the lock and deletes them with the expiry checked again. A transaction that covers several events takes their locks in the order of their ids.
  - Tests:
    - `registration-erasure.test.ts` (two transactions, each side first, and the send of a mail).
    - `registration-concurrency.test.ts` (an admission and an erasure of one address, each side first; an admission and a writer that holds the capacity lock, as an import does; the try of the locks, and twenty guests behind a long import; the clock of a confirmation; the same link followed several times at once; a confirmation and a re-send of its link, each side first, and a rejection).
    - `registration-mail-retry.test.ts` (a retry against a deletion, each side first, and two retries at once).
    - `event-deletion.test.ts` for the deletion of an event.
    - `apps/web/test/integration/registration-submit-concurrency.test.ts` for the route a guest sends the form to (the same address sent at once, and an import that holds the lock).
    - `apps/web/test/integration/registration-confirm-route.test.ts` for the link in the confirmation mail (a double click, an import that holds the lock, an erased guest).
    - In `packages/mail-delivery/test`: `registration-mail-erasure.test.ts` (the drain against an open erasure or removal, and a send that holds no lock) and `registration-mail-sweep.test.ts` (the clean-up and the queue).
    - For the save of the registration settings, `apps/web/test/integration/event-registration-settings-concurrency.test.ts` (a second save, a text withdrawn, a question saved, an import, an erasure, the clock, and a guest on the way when registration is turned off).
- **A legal text is not attendee data.**
  - A `LegalDocument` (an event's privacy notice, terms and extra consents) has no `attendee_id`, so the inventory test does not list it and erasure does not touch it.
  - Keep it that way. A text is written once for the event, never per guest, and holds no guest's name or address (no placeholders are filled in). A registration records only when the terms were accepted, not which text.
  - It goes with its event (cascade). `updated_by` is a staff user id, like `AdminAuditLog.actor_user_id`.
- **Never reuse an erased row.**
  - `erased_at` is the marker. `status` is not, because it drives capacity and issuing.
  - Code that sends, issues, edits or checks in an attendee must refuse an erased one.
  - Ticket issuing and the event-day operations already do: check-in, undo and revoke, item hand-outs, notes, the activity log, the door search and card.
- **Writing a row that belongs to an attendee?**
  - Call `lockAttendeeRow` ([`attendee-lock.ts`](../../packages/tickets/src/attendee-lock.ts)) first, in the same transaction.
  - Why: a check-in, note, item state, log entry, wallet pass, email delivery or companion is written under the weakest row lock. Without the lock, the insert can wait for a running erasure and land after it.
  - A filter such as `attendee: { erased_at: null }` does not close that race.
  - A write that updates the attendee row itself puts `erased_at: null` in its own `where` instead.
  - A transaction that deletes an attendee and its children calls `lockAttendeesForUpdate` first. It then takes the attendee row before the children, like every other transaction. The other order can deadlock.
  - `lockAttendeeRow` answers null for an attendee that was removed. `isAttendeeGone` is true for a removed attendee and for an erased one.
  - A request that has already sent the person's data somewhere (a wallet pass created at the provider) uses `isAttendeeGone` to decide that it must not keep what it made. `?.erased` alone would read a removed attendee as still there.
- **Only reading?** Take no lock.
  - A plain read (the door search, the recent scans) is one statement. It does not wait for an erasure that is still open. It sees the attendee as it was before that commit, or the placeholder after it.
  - Both results are fine, because no lock can take back what the operator was handed a moment before the commit.
  - Filter `erased_at: null` and leave it there.
  - Take the row lock only when a read is followed by a write, as the card is (it inserts the pending item states).
- **Storing a file of your own under an event's upload folder?**
  - The sweep of unnamed files deletes any `.csv`, `.xlsx` or `.pdf` in `{org}/events/{event}/{uuid}` that no `AdminJob.storage_key` names, a day after it was written.
  - A new feature that stores such a file must name it on a job row, or use another extension or folder.
  - Nothing else guards this: the tests pass and the file is gone a day later (`isJobFileKey`, [`sweepOrphanedJobFiles.test.ts`](../../packages/storage/test/sweepOrphanedJobFiles.test.ts)).
- **Creating a pass at the provider?**
  - Write the id it will get on the attendee's pass row first (`reservePassId` in `handleWalletRedirect`, under the attendee's row lock), and only then call the provider.
  - A row that holds the id and not the provider's id is how an erasure and its follow-up know that a pass may exist which the request could not record. Without the row, the pass stays at the provider with the person's name on it and nothing looks for it.
  - `createPass` has one call site. Keep it that way, or give the new call site the same step.
  - A provider's `createPass` must also stop sending after `CREATE_PASS_DEADLINE_MS`. The 10-minute window of the follow-up is sound only because of that.
  - A pass that is made and then not kept (the template changed meanwhile) is deleted by the request that made it, with its own client. When that delete fails, it is recorded in `left_behind_pass_id`, which only a person clears.
- **Never log or audit names or emails** of the people erased. Log ids and counts only.
- **The admin API marks and refuses.** It marks erased attendees in its answers and refuses actions on them.
  - `erased_at` is in the attendee list rows and the detail DTO (data transfer object). A list row also carries `last_mail_retryable`. The detail also carries `erasure` (who erased the person, read from the central audit log).
  - The list hides erased attendees unless `include_erased=1`, and it returns `erased_count` (event-wide) for the "N hidden" note.
  - Every single-attendee action answers `409 { error: "attendee_erased" }`. Bulk actions skip erased attendees. Exports and the personal data export leave them out.
  - **Remove from event** is the one action that keeps working on an erased attendee (not on an archived event).
  - The API also tells apart an erasure that commits after the route's plain read. The domain functions that lock the attendee (revoking a check-in or an item, editing or deleting a note) mark the error they throw with `erased`. The route then answers `attendee_erased` (`attendeeErasedAnswer`) instead of the words of that error, or a 404 for a note the erasure deleted.
  - Counts that are acted on leave erased attendees out: the bounced count, the revoke counts, and the installed-pass counts of the Danger Zone. The activity feeds leave them out too.
  - The Overview tiles keep counting erased attendees, like Reports and capacity do, so a tile and its total stay consistent.
- **The last check before something leaves.** An erasure that is still open must be waited for before data goes out.
  - The context a route loads and the rows an export reads come from plain queries, which do not wait for an erasure that is still open.
  - So the last step before each of the following reads the attendee under their row lock, in a short transaction of its own (`attendeeIsLive`, `requireAttendeeStillLive`, `refreshWalletPassStatusUnlessErased`, `keepLiveRows`):
    - a wallet pass is changed at the provider: void (also in bulk and for the whole event), restore, push the content, delete, the bulk delete, and the void or restore that follows a status change or a bulk pass revoke
    - a pass is read there for a status refresh (single, bulk and event-wide)
    - an export file is built
  - An erasure that is still open is waited for. A wallet action then answers `attendee_erased` (a bulk action counts the attendee as skipped), and an export leaves the attendee out.
  - What the check cannot do: the lock ends with that transaction, before the provider call or the build of the file. An erasure that commits in the gap does not stop a call or a file that is already under way. The provider voids, restores, updates or deletes a pass that the erasure is about to delete anyway, and the file holds the person as they were when it started.
  - What follows is detected, not undone. The write back onto the pass row takes the attendee's row lock again and leaves the row as the erasure kept it (`updateWalletPassUnlessRemoved` answers `attendee_erased` or `wallet_pass_removed`, not one `null`). Delete does not touch the pass row an erasure keeps.
  - A ticket link that an admin copies, and the preview of a sent message that puts the same link into the stored text, check the attendee before the link is put together. They log the retrieval under the lock (`logTicketLinkRetrieved`, which relies on `writeActionLog` returning false for an erased attendee).
  - An erasure that commits in between makes the copy answer `attendee_erased`, and the preview answers the empty message it gives once the erasure is done. No link is handed out.
  - A stored message that holds no link (the notice that a pass was revoked) hands out none: its preview writes no such entry and ends with the same check under the lock (`attendeeIsLive`).
  - The status refresh is the exception to the write back. It records registration counts, the first download and the lifecycle the provider reports. Those are retained facts about the pass and not personal data. The periodic sync and the webhook write the same columns without any attendee lock, so only the refresh's read is guarded.
- **`@erased.invalid` is reserved.**
  - Import, manual add and edit reject such an address. A second CHECK refuses it on a live row.
  - Why: a live attendee holding `erased-<id>@erased.invalid` would make the erasure of `<id>` fail on the unique (event, email) index.
  - The migration moves any address already in that namespace to `<local part>+<attendee id>@legacy.erased.invalid` before the constraint is added, so the upgrade cannot fail on old data.

## Not done by the function

This section lists what `eraseAttendees` does not do itself, who does it instead, and which copies of the data remain.

- **The pass at the provider is not deleted**, because that is a network call.
  - The function returns `walletTargets`. The caller deletes them after the commit and stamps `provider_removed_at`.
  - Until then, the row keeps its provider ids so the delete can be retried. A pass with provider ids and no `provider_removed_at` on an erased attendee means "still to delete at the provider".
  - The caller should re-read the attendee's wallet pass after the commit, not trust `walletTargets` alone.
  - A pass created by a request that started before the erasure ends up as exactly such a row. Its install links are not saved. The request deletes it at the provider right away and leaves the row for the follow-up, which settles it ([A pass whose provider id was never saved](attendee-erasure/passes-at-the-provider.md#a-pass-whose-provider-id-was-never-saved)).
  - The retry is the erase API repeating its provider deletes. Calling it once more for the same attendees tries every pending pass of theirs.
  - The worker's retention job retries them on its own too ([Passes still at the provider](attendee-erasure/passes-at-the-provider.md#passes-still-at-the-provider)).
  - A failed delete is logged as `wallet_pass_erasure_delete_failed` (System logs).
- **Event-level copies still left.**
  - Wallet message job requests keep the pseudonymous attendee ids. The files that exports and imports leave in storage are covered by [Files left in storage](attendee-erasure/files-left-in-storage.md#files-left-in-storage).
  - The API blanks saved import results ([What a request does](attendee-erasure/api-cli-and-screens.md#what-a-request-does)). An import that is still running when the erasure starts is waited for or stopped, so it never writes its list afterwards.
  - The next points explain how an address is matched in saved import results and on mails.
  - An entry counts as mentioning the address when it holds it as a whole (`containsAddress` in `erase-job-results.ts`).
    - A full stop at the end of a sentence, brackets, double quotes and quote marks (`'a@x.com'`) around the address do not hide it.
    - A longer address that merely ends or starts with it is another address and is left alone. Examples: `banana@x.com`, `_a@x.com`, `=a@x.com`, `o'brien@x.com` for `brien@x.com`, and `a@x.com.au` for `a@x.com`.
    - The one judgement call is a quote mark right before it. It is a valid character of a local part, but it is read as a quote, because an erased address left behind in quotes is the worse mistake.
    - A mail that staff sent to the person's address on behalf of another attendee (the resend override) loses that address in the erasure itself.
    - The addresses that are matched, in saved import results, on those mails and on guest registrations, are these (`collectAttendeeAddresses` in `attendee-traces.ts`, read before the deliveries and the activity log are emptied or deleted):
      - the one the person has now
      - the one their first ticket mail went to
      - the ones an edit of their profile replaced or set, as their activity log records it
    - An address that was edited earlier survives only in those places.
    - Only the first mail counts, since it always goes to the profile address while a resend can go to an address that staff typed in.
    - An older address is left out when it is not safely the person's alone. That is when another attendee of the event holds it now, or had it before (their first mail went to it, or their activity log records an edit from or to it). So mail that is theirs is never blanked or cancelled, and a registration with that address is kept.
    - An address that was on the profile only by mistake (a typo that staff corrected) counts as the person's too, unless another attendee had it. A registration of another guest, who is not an attendee, with that address is deleted with the erasure or the removal.
    - The current address is the person's without that check. When two attendees of the event hold one address in two spellings (one with capitals), the other attendee's own mail to it is blanked too, and cancelled while it waits. Their registration stays.
    - An address seen only in a resend is not found, and nor is an edit that the activity log does not record.
- **Reports, the delivery log and Custom fields do not know about erased attendees yet.**
  - The Reports tabs and their CSV exports, the delivery log and the Custom fields tab show the placeholder name and no address for them.
  - The custom-field answers (deleted at erasure) land in "not answered".
  - Their rows are read with plain queries and no last check. So a report or a CSV read while an erasure is still open carries that person's name and address. It is the one place the check described above does not reach yet.
- **Outside Admitto:** the mail provider's Sent Items (registration mails too) and relay logs, proxy logs, and database backups (14 days by default). A restore must re-run the erasures.
- **What the registration form's request leaves in Redis and in logs.**
  - The client's address is in the access log (when it is on) and in a rate-limit key for one minute (the /64 network for IPv6). The registration row itself holds no IP address.
  - A keyed hash of the guest's address is in Redis for up to 24 hours, as the mail budget of the address. It is not the address: only someone who holds the encryption key can check a guess against it. An erasure does not clear it.
- **A registration mail already handed to the provider** when the erasure runs can still go out once too. The last check takes the registration queue and ends with its transaction, before the send, and the result is one conditional update that finds no row once the registration is gone. A registration mail row stores a code and a fixed sentence, never the provider's text.
- **A mail already handed to the sender** when the erasure runs can still go out once.
- **The notice that a pass was revoked** (`queueRevokedPassNotices` in `@admitto/mail-delivery`) is an ordinary delivery, so erasure empties and cancels it like any other.
  - It is queued through `createResendDelivery`, which locks the attendee's row and creates nothing for an erased attendee, and the same last check (`readDeliveriesBeforeSend`) waits for an open erasure before it is sent.
  - It carries no name and no ticket link. It is queued only for a revoked, not erased attendee.
  - A notice that is already with the mailer cannot be recalled.
- **A ticket mail that already went out keeps its QR code.**
  - Mail sent through SMTP or Microsoft Graph carries the code inside it as a picture, and a mail in a guest's mailbox cannot be taken back.
  - After the erasure a ticket token is gone for good, so the old picture scans as nobody.
  - An agency's own payload can be given to another attendee by a later import, and then the old picture scans as that attendee. An agency that reuses a payload after an erasure should issue a new one.
  - Its outcome is not written back. An emptied delivery (no recipient) is skipped by every write-back, so it stays cancelled.
  - The last check before a message goes to the mailer (`readDeliveriesBeforeSend`: a retry, the worker, a synchronous send) reads the delivery under the attendee's row lock. So an erasure that is still open is waited for, and a message never starts for someone it is erasing.
  - That holds for a message that staff sent to another attendee's address (the resend override) as well. The delivery belongs to an attendee who is not being erased, but erasing the person who holds that address cancels and empties it. So the check also locks that person's row (found by the address in the delivery's event, whatever its case or padding), in the same statement and in id order, which cannot deadlock with an erasure.
  - One case stays open: a resend that staff address to this person's email while the erasure is still running. It is created after the erasure has cancelled the waiting ones, and once the erasure commits nothing links the address to the person any more. So that mail goes to an address staff typed.
  - A second, narrower one: the check waits for whoever holds the address now, not for an erasure of somebody who only had it before (their first mail, an edit). So a resend to such an older address can leave while that erasure runs.
  - Apart from those, the gap between the check and the mailer call is the only one left.
- **A pass update or a push message already with the wallet provider** when the erasure runs still arrives, and the pass is deleted right after.
  - The last check before one is sent reads the attendee under their row lock (`attendeeIsLive` and `liveAttendeeIds` in [`lock-check.ts`](../../packages/tickets/src/lock-check.ts): the pass update, and each batch of a message to many passes).
  - So an erasure that is still open is waited for, and nothing starts for someone it is erasing.
- **An Add to Wallet request has the same last check at the end.**
  - `handleWalletRedirect` takes the attendee's row lock in the transaction that records the device.
  - A visitor whose attendee is erased (or removed: the row is gone) by then is sent back to the ticket page. That holds whichever way the URL was obtained: a stored active pass, a newly created pass, or one another request is creating.
  - The check fails closed. If it cannot be made, the visitor gets the try-again notice, not the pass. This happens when the lock gave up waiting behind an erasure and a second try with the lock alone gave up too. A failure of the device write alone does not block the pass.
  - Before it calls the provider, the request takes the same lock to write the id on the pass row (`reservePassId`). It sends nothing for an attendee who is erased or removed by then, or when the row cannot be written (the try-again notice).
  - The transaction that saves a new pass, and the check that follows a failed save, wait behind an erasure of the same attendee with a limit of 65 s (`ERASURE_WAIT_TX_TIMEOUT_MS`). Prisma's default of 5 s does not cut a statement that waits for the row lock, but it expires the transaction, and its commit then fails and loses the work.
  - The check after a failed save takes the row lock. So it waits for an erasure that is still open, and the newly created pass at the provider is deleted when the attendee turns out to be erased.
- **Other timestamps** the person caused stay exact: mail opened and clicked, RSVP update, first wallet confirmation. Only admission and check-in times are cut to the hour.
