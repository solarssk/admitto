# Erasure: the API, the CLI and the screens

This page explains how an operator or a script starts an erasure, what each API answer means, and what every admin screen shows before and after. Developers who change the erase endpoints, the CLI command or the erasure screens should read it. Auditors can use it to see who can erase, what is written to the audit logs, and what the database enforces.

Read this page when you:

- call or change `POST …/erase` or `POST …/bulk-erase`
- run `admitto attendees erase` for a privacy request
- change an attendee screen that must handle erased attendees

[Back to the overview](../attendee-erasure.md)

## The API

Two endpoints start an erasure. A request runs the erasure and its audit entries in one transaction, then follows up on the wallet pass and the files.

### Endpoints

- `POST /api/admin/events/:eventId/attendees/:id/erase`
- `POST …/attendees/bulk-erase`

Both are open to the Administrator and Superadmin of the event. Both are allowed on an archived event.

### What a request does

In one transaction, the request:

1. runs `eraseAttendees`
2. blanks the erased addresses in the saved results of the event's imports (`scrubImportJobResults`)
3. writes the audit entries: the event's activity log and the central audit log, **ids and counts only**, with `method: "erase"`

After the commit, it:

1. deletes the files that the event's exports and imports left in storage ([Files left in storage](files-left-in-storage.md#files-left-in-storage))
2. deletes each erased attendee's wallet pass at the provider (`deleteErasedWalletPasses`, from the event's credentials alone, whatever the Wallet switch says) and marks the pass removed

### The answer

The answer is `{ erased, already_erased, not_found, wallet_pending, wallet_removed_ids }`.

- **`wallet_pending`** counts erased attendees whose pass is still to be deleted at the provider. That happens in these cases:
  - the delete failed
  - the event has no credentials
  - the 90 s budget of one request ran out
  - the pass was deleted, but its creation is still inside the settling window (`CREATION_SETTLE_WINDOW_MS`, see [Passes still at the provider](passes-at-the-provider.md#passes-still-at-the-provider))
  - another follow-up of the same user and event is already running, so this request skips its own

  In database terms, it is a pass row whose `left_behind_pass_id` is set. It is also a pass row that is not marked removed and that either holds the provider's id, or holds only the id reserved for the pass, or says that a creation failed ([Passes still at the provider](passes-at-the-provider.md#passes-still-at-the-provider)).
- **`wallet_removed_ids`** lists the attendees whose pass was still to be deleted when the follow-up started and no longer is. This request deleted the pass, or one running at the same moment did. For a row that held only the reserved id, the provider may instead have no pass (see the last point below). The list is read from the database before and after the follow-up.
  - A pass that never reached the provider (no id of any kind on its row), or that was removed before, is not in the list. So a screen can say "deleted" only for a pass that was.
  - A row that held only the reserved id is in the list once the provider has answered for that id. Either the provider deleted a pass, or it has none and the erasure is old enough to rely on that (10 minutes, see [A pass whose provider id was never saved](passes-at-the-provider.md#a-pass-whose-provider-id-was-never-saved)).

### Budgets

Both endpoints spend the attendee-mutation budget of the user and event (20 a minute). When the event has wallet credentials, they spend a second budget too:

- the single endpoint: the wallet-action budget that it shares with the other single-attendee wallet actions (10 a minute)
- the bulk endpoint: the wallet-action-bulk budget (10 in 10 minutes), as bulk remove does

One follow-up runs per user and event at a time.

### Retrying and its limits

Repeating the request is the retry.

- Attendees already erased change nothing in the database. Only their pending passes are tried again.
- The retention run retries them too, about once a day ([Passes still at the provider](passes-at-the-provider.md#passes-still-at-the-provider)).
- A provider that answers 404 counts as "deleted". So a pass issued under an API key or account that was changed later is marked removed while it may still exist.

### What the database enforces

- `Attendee_erased_carries_no_personal_data` rejects any row with `erased_at` set that still holds a name, email, credential or answer.
- A trigger refuses to change or clear `erased_at` once it is set. A delete of the row is still allowed.

## The CLI

The CLI is the break-glass path for a privacy request when the admin UI and API are not reachable. The command is `admitto attendees erase --event <id> --attendee-ids <id[,id...]> --operator-email <email> [--dry-run] [--yes]` ([`attendees-erase.ts`](../../../apps/cli/src/commands/attendees-erase.ts)).

**Finding the ids.** `admitto attendees find --query "<name or email>" [--event <id>]` ([`attendees-find.ts`](../../../apps/cli/src/commands/attendees-find.ts)) is a read-only lookup.

- It lists up to 20 people (not those already erased), in every event unless `--event` is given.
- For each person it shows the event's id and title and the attendee's id and address. So a request that names only a person finds the event id too.
- It has no archived-event guard, unlike `checkin lookup`, because an archived event's attendees can still be erased.

**What `erase` runs.** It runs the same domain functions as the API, in the same order: `eraseAttendees`, `scrubImportJobResults`, the two audit writers, `purgeEventJobFiles` and `deleteErasedWalletPasses`. The audit metadata carries `source: "cli"` (`attendee_erased` for one id, `attendees_bulk_erased` for several, ids and counts only).

**How it differs from the API**

- It asks for a typed `yes` (not for the attendee's name).
- It takes up to 500 ids.
- It gives the provider up to 10 minutes (nothing else waits for it).
- It does not announce the change to open admin screens. They catch up on their 30 second poll.
- It exits with code 2 when a pass is still at the provider after the follow-up.
- It prints one line when the follow-up found passes that Admitto had no record of (see [Passes still at the provider](passes-at-the-provider.md#passes-still-at-the-provider)).

`--dry-run` needs no operator and changes nothing.

**Remove from event** has no CLI command on purpose. It is for mistakes and it changes Reports. Its best-effort wallet delete before the transaction lives in the web app.

## The screens

This section describes where an Administrator or Superadmin reaches the erasure (`apps/admin`) and what each screen shows. Erase is not behind the archived-event guard, like the API.

### Attendees list: bulk bar

In the bulk bar, **More actions** has **Erase personal data** for the selection (`BulkEraseDialog`, `bulkEraseAttendees`).

- No typed name is needed.
- The dialog says how many of the selected people are not checked in yet, so that their places become free (`placesFreedBy`, `freedPlacesLine`). It is the same rule as the one-person dialog, and it never applies on an archived event.
- When the server confirms, the list redacts those rows in place at once (`redactedRowsAfterErasure`), and then reads the server's version. So nothing of the people stays on screen while that read waits.
- What the redaction does to a row:
  - personal data out
  - the check-in time cut to the hour of the event's zone, like the server does (`truncatedToEventHour`)
  - the status that the server sets
  - mail that was waiting to go out cancelled (a list row carries `last_mail_retryable`, so it can tell a failed mail that was to be retried from one that was not)
  - the pass marked as removed at the provider, for the people the answer lists in `wallet_removed_ids`
- If the read finds its page empty (the erasure took the last rows of the last page), the list steps back to the last page that exists instead of saying "No matches".

### Attendee page: More actions

**More actions** has **Erase personal data** for one person (`EraseAttendeeDialog`, `eraseAttendee`). The attendee's name has to be typed.

- When the server confirms, the page swaps its local copy for a redacted one at once (`redactedAfterErasure`), and then reads the server's version. So nothing of the person stays on screen while that read waits, or if it fails.
- The redacted copy has:
  - personal data out
  - the check-in time cut to the hour of the event's zone
  - the status that the server sets
  - mail that was waiting to go out cancelled
  - the pass as the answer left it: still at the provider when `wallet_pending` says so (which keeps the Try again there), and deleted now only when `wallet_removed_ids` lists the person
- The page never turns an erased attendee back into one that is not (`isOlderThanErasure`, checked in `applyDetail`, the one place every answer goes through). So a read, or a change (a note, say), that was already on its way cannot bring the person back when its answer arrives late.
- A read that answers after a newer one is dropped (`loadSeqRef`). So an older answer cannot put back what the newer one changed (a pass deleted by Try again, say).
- The line "Not checked in yet, so their place becomes free" shows only when the erasure will cancel the attendee (`erasureFreesPlace`, the same rule as the function).

### Attendees list: Filters

- Erased entries are left out of the list (`include_erased` is not sent).
- **Erased entries** (**Hide** or **Show**) lists them. It is in Filters only when the event has any. The Filters button counts the switch when it is on.
- Its hint says how many there are (`erased_count`, event-wide, however the list is filtered, so no number is needed under the table) and that Reports count them either way. Nothing is said under the table.
- Shown, they are muted rows:
  - "Erased attendee" (no second mark, the name says it) and "Erased on <date>" stand in place of the name and address. The placeholders that the server sends are never shown.
  - The checkbox stays off. **Select all** skips them.

### Attendee page of an erased attendee

`ErasedAttendeeView` is read-only. It has the same header, status chips and tabs as every attendee's page. The page builds the strip and owns `?tab=`, so a link opens the tab it names.

- **Overview:** every field that held personal data reads **Erased**. The check-in time reads "Around HH:MM".
- **Notes:** one line saying that the notes were erased, and no way to add a note.
- **Activity log:** one entry of the erasure itself, and then a line saying that the rest of the history was erased. The entry shows the staff member, the time in the zone they were in, through what, and where from (for a Superadmin). With no such entry, the tab shows one line saying that the history was erased.
- **The notice above the page** names the staff member too ("Personal data erased on 10 Oct 2026 by Admin Example.").
- All of that comes from `erasure` in the detail response (see [Who erased the person](#who-erased-the-person)).
- **The Wallet card** says what became of the pass: deleted on a date, or still to be deleted, with a **Try again** button. "Still to be deleted" is `wallet_pass_delete_pending` in the detail response. It is true for an erased attendee whose pass row is still to be deleted by the same question as `wallet_pending` ([Passes still at the provider](passes-at-the-provider.md#passes-still-at-the-provider)).

### The Personal data erased dialog

The dialog is shown after an erasure when `wallet_pending` is above zero (`useEraseWalletResult`).

- **Try again** sends the same request again. For people who are already erased, that only retries the wallet delete.
- It is a Retry of a dialog. The failure of the earlier try stays on screen, with the busy button, until the answer is in. The button stays busy for 400ms at least. A failure that repeats is announced again.
- What the answer says about the pass is applied at once, before the page reads the server's version. So a read that fails cannot make a deletion that worked look lost. It is applied in two places:
  - to the attendee page (`withWalletOutcome`)
  - to the rows of the Attendees list for the people the answer lists in `wallet_removed_ids`, a partial retry included (`rowsWithPassesRemoved`)

### Who erased the person

The detail response of an erased attendee carries `erasure` ([`attendee-erasure-record.ts`](../../../apps/web/src/admin/attendee-erasure-record.ts)). It comes from the first entry of the central audit log that names the attendee. That entry must match all of these:

- the same organisation
- the action `attendee_erased` or `attendees_bulk_erased`
- `metadata.method` is `erase`
- the event
- the attendee's id in `attendee_id` or `attendee_ids`
- written within an hour of `erased_at`

`erasure` holds:

- the staff member as the entry snapshotted them (`by.display_name` and `by.email`). `by` is null when the entry kept neither.
- `via`: `cli` when `metadata.source` says so, else `admin` (which the screens and a script of the staff API share).
- `timezone`: the zone the staff member was in, in which the Activity log tells its times.
- only for a Superadmin, who is the one role that can read that log: the address of the request (`ip`) and where it is (`location`, as in the audit log).

More about what is sent:

- The address of the command line in the log is a placeholder, and a request with no socket is logged as `unknown`. Neither is sent.
- Everyone who can open the page gets `by`, `via` and `timezone`. The address leaves the server for no one else.
- `erasure` is null for an attendee who is not erased, and when the log has no entry of the erasure (an operator cleared it). The page then says only that the history was erased.
- The erased person is not in the lookup. The lookup uses their id and nothing else about them.
