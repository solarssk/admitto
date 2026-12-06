# Erasing an attendee's personal data

`eraseAttendees` ([`packages/tickets/src/erase-attendees.ts`](../../packages/tickets/src/erase-attendees.ts)) anonymises attendees in place.

- The row stays, so the Reports totals and the admission log keep their numbers.
- Capacity is the one thing that moves. A person who is not admitted yet, on an event that is not archived, becomes `cancelled`, and their place is free again.
- Nothing that identifies the person or opens their ticket is left.
- It is a different action from removing an attendee (a hard delete, for mistakes), which changes Reports.

Read this page first. It has the rules for code that touches attendee data and the list of what erasure does. The detail is on one page per topic:

| You need | Read |
|---|---|
| To start an erasure, or to know what an API answer, a CLI flag or a screen means | [The API, the CLI and the screens](attendee-erasure/api-cli-and-screens.md) |
| The difference between erasing and removing, and what a removal deletes | [Removing an attendee](attendee-erasure/removing-an-attendee.md) |
| To know which files an erasure leaves in storage, and who deletes them | [Files left in storage](attendee-erasure/files-left-in-storage.md) |
| To change anything that touches a wallet pass at the provider | [Passes still at the provider](attendee-erasure/passes-at-the-provider.md) |
| To change code that reads or writes attendee data | [Rules for code](#rules-for-code), below |

## What happens

`eraseAttendees` runs inside the caller's transaction, once per attendee that is not erased yet.

| Where | What erasure does |
|---|---|
| Attendee | Name and email become placeholders (`Erased attendee`, `erased-<id>@erased.invalid`). Names, company, department, custom answers, ticket token, QR payload, agency ids and public ref are cleared. `erased_at` is set. Admission time is cut to the hour in the event timezone. |
| Attendee status | A person not admitted yet, on an event that is not archived, becomes `cancelled`, so their place is free. Otherwise the status stays. |
| Notes, activity log | Deleted. |
| Check-ins | Kept without notes, with the time cut to the hour. Because of that cut, "undo the last scan on this device" refuses when an erased scan on the device could have been the last one (it cannot tell). It does not undo an older, live attendee instead. |
| Email deliveries | Kept as rows for the Mail report, without recipient, subject, body, provider message id and error text. Mail still waiting to go out is cancelled first. |
| Wallet pass | Links, device and tokens cleared. Provider ids stay until the pass is deleted at the provider. A row that holds only the id reserved for a pass (its provider id was never saved) also stays, until the provider has answered for that id ([Passes still at the provider](attendee-erasure/passes-at-the-provider.md#passes-still-at-the-provider)). |
| Central audit log | The "created manually" entry loses the name and email it recorded. |

## Job failure privacy

What is protected:

- Import and export workers persist only fixed error categories, never arbitrary exception messages.
- Import capacity errors use fixed copy, even if an exception carries identifying text.
- The job-status APIs and import history accept only recognized fixed messages. Unknown historical errors receive a generic failure message, and non-failed job responses carry no error.
- Existing stopped-by-erasure and stale-worker messages remain distinct.
- Import preview and enqueue failure logs use fixed categories.
- Export cleanup logs allow only recognized filesystem codes, plus the opaque file, job and event identifiers needed for cleanup.

What is not covered:

- This protects new failures and application responses, without rewriting historical rows.
- Older rows may still hold raw exception text in `AdminJob.error`, and so may backups. Erasure does not scrub that historical column.
- An operator must assess those records under their data-minimization and DSAR policy before making a separately reviewed cleanup. There is no automatic history deletion, and no retroactive claim that all stored copies are erased.
- Successful import row feedback continues to use the existing import-result scrubbing described below.

## Rules for code

- **New column or table on an attendee?**
  - `packages/tickets/test/erasure-inventory.test.ts` fails until you decide what erasure does with it (cleared, kept, deleted).
  - Add the behaviour to `eraseAttendees` and its test too.
- **Never reuse an erased row.**
  - `erased_at` is the marker. `status` is not (it drives capacity and issuing).
  - Code that sends, issues, edits or checks in an attendee must refuse an erased one.
  - Ticket issuing and the event-day operations already do: check-in, undo and revoke, item hand-outs, notes, the activity log, the door search and card.
- **Writing a row that belongs to an attendee?**
  - Call `lockAttendeeRow` ([`attendee-lock.ts`](../../packages/tickets/src/attendee-lock.ts)) first, in the same transaction.
  - Why: a check-in, note, item state, log entry, wallet pass or email delivery is inserted under the weakest row lock. Without the lock, the insert can wait for a running erasure and land after it.
  - A filter such as `attendee: { erased_at: null }` does not close that race.
  - A write that updates the attendee row itself puts `erased_at: null` in its own `where` instead.
  - A transaction that deletes an attendee and its children calls `lockAttendeesForUpdate` first. So it takes the attendee row before the children, like everything else (the other order can deadlock).
  - `lockAttendeeRow` answers null for an attendee that was removed. `isAttendeeGone` is true for that and for an erased one. A request that has already sent the person's data somewhere (a wallet pass created at the provider) uses it to decide that it must not keep what it made. `?.erased` alone would read a removed attendee as still there.
- **Only reading?** No lock.
  - A plain read (the door search, the recent scans) is one statement. So it does not wait for an erasure that is still open. It sees the attendee as it was before that commit, or the placeholder after it.
  - Both are fine, because what the operator was handed a moment before the commit cannot be taken back by any lock.
  - Filter `erased_at: null` and leave it there.
  - Take the row lock only when a read is followed by a write, as the card is (it inserts the pending item states).
- **Storing a file of your own under an event's upload folder?**
  - The sweep of unnamed files deletes any `.csv`, `.xlsx` or `.pdf` in `{org}/events/{event}/{uuid}` that no `AdminJob.storage_key` names, a day after it was written.
  - A new feature that stores such a file must name it on a job row, or use another extension or folder.
  - Nothing else guards this: the tests pass and the file is gone a day later (`isJobFileKey`, [`sweepOrphanedJobFiles.test.ts`](../../packages/storage/test/sweepOrphanedJobFiles.test.ts)).
- **Creating a pass at the provider?**
  - Write the id it will get on the attendee's pass row first (`reservePassId` in `handleWalletRedirect`, under the attendee's row lock), and only then call the provider.
  - A row that holds the id and not the provider's is how an erasure and its follow-up know that a pass may exist which the request could not record. Without it, the pass stays at the provider with the person's name on it and nothing looks for it.
  - `createPass` has one call site. Keep it that way, or give the new one the same step.
  - A provider's `createPass` must also stop sending after `CREATE_PASS_DEADLINE_MS`. The 10-minute window of the follow-up is only sound because of that.
  - A pass that is made and then not kept (the template changed meanwhile) is deleted by the request that made it, with its own client. When that delete fails, it is recorded in `left_behind_pass_id`, which only a person clears.
- **Never log or audit names or emails** of the people erased. Ids and counts only.
- **The admin API marks and refuses.**
  - `erased_at` is in the attendee list rows and the detail DTO. A list row also carries `last_mail_retryable`. The detail also carries `erasure` (who erased the person, read from the central audit log).
  - The list hides erased attendees unless `include_erased=1`, and it returns `erased_count` (event-wide) for the "N hidden" note.
  - Every single-attendee action answers `409 { error: "attendee_erased" }`. Bulk actions skip erased attendees. Exports and the personal data export leave them out.
  - **Remove from event** is the one action that keeps working on an erased attendee (not on an archived event).
  - An erasure that commits after the route's plain read is told apart too. The domain functions that lock the attendee (revoking a check-in or an item, editing or deleting a note) mark the error they throw with `erased`. The route answers `attendee_erased` (`attendeeErasedAnswer`) instead of the words of that error, or a 404 for a note the erasure deleted.
  - Counts that are acted on (the bounced count, the revoke counts, the installed-pass counts of the Danger Zone) and the activity feeds leave erased attendees out.
  - The Overview tiles keep counting them, like Reports and capacity do, so a tile and its total stay consistent.
- **The last check before something leaves.**
  - The context a route loads and the rows an export reads come from plain queries, which do not wait for an erasure that is still open.
  - So the last step before each of these reads the attendee under their row lock, in a short transaction of its own (`attendeeIsLive`, `requireAttendeeStillLive`, `refreshWalletPassStatusUnlessErased`, `keepLiveRows`):
    - a wallet pass is changed at the provider: void (also in bulk and for the whole event), restore, push the content, delete, the bulk delete, and the void or restore that follows a status change or a bulk pass revoke
    - a pass is read there for a status refresh (single, bulk and event-wide)
    - an export file is built
  - An erasure that is still open is waited for. A wallet action then answers `attendee_erased` (a bulk action counts the attendee as skipped), and an export leaves the attendee out.
  - What it cannot do: the lock ends with that transaction, before the provider call or the build of the file. So an erasure that commits in the gap does not stop a call or a file that is already under way. The provider voids, restores, updates or deletes a pass that the erasure is about to delete anyway, and the file holds the person as they were when it started.
  - What follows is detected, not undone. The write back onto the pass row takes the attendee's row lock again and leaves the row as the erasure kept it (`updateWalletPassUnlessRemoved` answers `attendee_erased` or `wallet_pass_removed`, not one `null`). Delete does not touch the pass row an erasure keeps.
  - A ticket link that an admin copies, and the preview of a sent message that puts the same link into the stored text, check the attendee before the link is put together. They log the retrieval under the lock (`logTicketLinkRetrieved`, which uses that `writeActionLog` returns false for an erased attendee). An erasure that commits in between answers `attendee_erased` (the preview answers the empty message it gives once the erasure is done), and no link is handed out.
  - The status refresh is the exception to that write back. It records registration counts, the first download and the lifecycle the provider reports. Those are retained facts about the pass and not personal data. The periodic sync and the webhook write the same columns without any attendee lock, so only its read is guarded.
- **`@erased.invalid` is reserved.**
  - Import, manual add and edit reject such an address. A second CHECK refuses it on a live row.
  - Why: a live attendee holding `erased-<id>@erased.invalid` would make the erasure of `<id>` fail on the unique (event, email) index.
  - The migration moves any address already in that namespace to `<local part>+<attendee id>@legacy.erased.invalid` before the constraint is added, so the upgrade cannot fail on old data.

## Not done by the function

- **The pass at the provider is not deleted** (a network call).
  - The function returns `walletTargets`. The caller deletes them after the commit and stamps `provider_removed_at`.
  - Until then, the row keeps its provider ids so the delete can be retried. A pass with provider ids and no `provider_removed_at` on an erased attendee means "still to delete at the provider".
  - The caller should re-read the attendee's wallet pass after the commit, rather than trust `walletTargets` alone.
  - A pass created by a request that started before the erasure ends up as exactly such a row. Its install links are not saved. The request deletes it at the provider right away and leaves the row for the follow-up, which settles it ([A pass whose provider id was never saved](attendee-erasure/passes-at-the-provider.md#a-pass-whose-provider-id-was-never-saved)).
  - The retry is the erase API repeating its provider deletes. Calling it once more for the same attendees tries every pending pass of theirs.
  - The worker's retention job retries them on its own too ([Passes still at the provider](attendee-erasure/passes-at-the-provider.md#passes-still-at-the-provider)).
  - A failed delete is logged as `wallet_pass_erasure_delete_failed` (System logs).
- **Event-level copies still left.**
  - Wallet message job requests keep the pseudonymous attendee ids. (The files that exports and imports leave in storage are covered by [Files left in storage](attendee-erasure/files-left-in-storage.md#files-left-in-storage).)
  - Saved import results are blanked by the API (see above). An import that is still running when the erasure starts is waited for or stopped, so it never writes its list afterwards.
  - How an address is matched in saved import results and on mails:
    - An entry counts as mentioning the address when it holds it as a whole (`containsAddress` in `erase-job-results.ts`).
    - A full stop at the end of a sentence, brackets, double quotes and quote marks (`'a@x.com'`) around it do not hide it.
    - A longer address that merely ends or starts with it is another address and is left alone. Examples: `banana@x.com`, `_a@x.com`, `=a@x.com`, `o'brien@x.com` for `brien@x.com`, and `a@x.com.au` for `a@x.com`.
    - The one judgement call is a quote mark right before it. It is a valid character of a local part, but it is read as a quote, because an erased address left behind in quotes is the worse mistake.
    - A mail that staff sent to the person's address on behalf of another attendee (the resend override) loses that address in the erasure itself.
    - The addresses that are matched, in saved import results and on those mails, are the one the person has now and the one their first ticket mail went to (`collectAttendeeAddresses` in `attendee-traces.ts`, read before the deliveries are emptied or deleted). An address that was edited earlier survives only there.
    - Only the first mail counts, since it always goes to the profile address while a resend can go to an address that staff typed in.
    - An address is left out when it is not safely the person's alone (another attendee of the event holds it now, or the first mail of another attendee went to it too). So mail that is theirs is never blanked or cancelled.
    - An address edited twice, or seen only in a resend, is not found.
- **Reports, the delivery log and Custom fields do not know about erased attendees yet.**
  - The Reports tabs and their CSV exports, the delivery log and the Custom fields tab show the placeholder name and no address for them.
  - The custom-field answers (deleted at erasure) land in "not answered".
  - Their rows are read with plain queries and no last check. So a report or a CSV read while an erasure is still open carries that person's name and address. It is the one place the check described above does not reach yet.
- **Outside Admitto:** the mail provider's Sent Items and relay logs, proxy logs, and database backups (14 days by default). A restore must re-run the erasures.
- **A mail already handed to the sender** when the erasure runs can still go out once.
  - Its outcome is not written back. An emptied delivery (no recipient) is skipped by every write-back, so it stays cancelled.
  - The last check before a message goes to the mailer (`readDeliveriesBeforeSend`: a retry, the worker, a synchronous send) reads the delivery under the attendee's row lock. So an erasure that is still open is waited for, and a message never starts for someone it is erasing.
  - That holds for a message that staff sent to another attendee's address (the resend override) as well. The delivery belongs to an attendee who is not being erased, but erasing the person who holds that address cancels and empties it. So the check also locks that person's row (found by the address in the delivery's event, whatever its case or padding), in the same statement and in id order, which cannot deadlock with an erasure.
  - One case stays open: a resend that staff address to this person's email while the erasure is still running. It is created after the erasure has cancelled the waiting ones, and once the erasure commits nothing links the address to the person any more. So that mail goes to an address staff typed.
  - Apart from that, the gap between the check and the mailer call is the only one left.
- **A pass update or a push message already with the wallet provider** when the erasure runs still arrives, and the pass is deleted right after.
  - The last check before one is sent reads the attendee under their row lock (`attendeeIsLive` and `liveAttendeeIds` in [`lock-check.ts`](../../packages/tickets/src/lock-check.ts): the pass update, and each batch of a message to many passes).
  - So an erasure that is still open is waited for, and nothing starts for someone it is erasing.
- **An Add to Wallet request has the same last check at the end.**
  - `handleWalletRedirect` takes the attendee's row lock in the transaction that records the device.
  - A visitor whose attendee is erased (or removed: the row is gone) by then is sent back to the ticket page. That holds whichever way the URL was obtained: a stored active pass, a pass just created, or one another request is creating.
  - It fails closed. If the check cannot be made (the lock gave up waiting behind an erasure, and a second try with the lock alone gave up too), the visitor gets the try-again notice, not the pass. A failure of the device write alone does not block the pass.
  - Before it calls the provider, the request takes the same lock to write the id on the pass row (`reservePassId`). It sends nothing for an attendee who is erased or removed by then, or when the row cannot be written (the try-again notice).
  - The transaction that saves a new pass, and the check that follows a failed save, wait behind an erasure of the same attendee with a limit of 65 s (`ERASURE_WAIT_TX_TIMEOUT_MS`). Prisma's default 5 s does not cut a statement that waits for the row lock, but it expires the transaction, and its commit then fails and loses the work.
  - The check after a failed save takes the row lock. So it waits for an erasure that is still open, and the pass just created at the provider is deleted when the attendee turns out to be erased.
- **Other timestamps** the person caused stay exact: mail opened and clicked, RSVP update, first wallet confirmation. Only admission and check-in times are cut to the hour.
