# Erasure and passes still at the wallet provider

This page explains what happens to a wallet pass that exists at the provider when its attendee is erased or removed, including a pass whose provider id was never saved. Developers who change wallet creation, the erasure follow-up, the retention sweep or `removeAttendees` should read it. Auditors can use it to see when a pass counts as deleted, how long Admitto keeps looking for one, and which cases it cannot find.

Read this page when you:

- change `handleWalletRedirect`, `deleteErasedWalletPasses` or the retention sweeps for wallet passes
- investigate a `wallet_pass_*` log line or a person who stays "still to delete"
- need to close a row that carries `left_behind_pass_id`

[Back to the overview](../attendee-erasure.md)

## Passes still at the provider

`sweepErasedWalletPasses` ([`retention-erased-wallet-passes.ts`](../../../apps/cli/src/lib/retention-erased-wallet-passes.ts)) retries what the erase API could not finish. This section says which passes it retries, when it runs, what it does and how it reports.

**Which passes it retries.** A pass of an erased attendee in either of these cases:

- Its `left_behind_pass_id` is set. That counts whatever else is on the row, even when the recorded pass was removed ([A pass whose provider id was never saved](#a-pass-whose-provider-id-was-never-saved)).
- It is not marked removed (`provider_removed_at`) and it has one of these:
  - the provider's id on its row
  - only the id reserved for it
  - a failed creation

One question says which passes qualify (`erasedPassToDeleteWhere`, and `passIsStillToDelete` for a row already read, in [`erase-wallet-passes.ts`](../../../packages/tickets/src/erase-wallet-passes.ts)). The erase API, the command and the sweep all share it.

**When it runs.** It runs in the worker's retention job (at boot and about every 24 hours) and in `admitto retention run` (`--dry-run` only counts).

**What it does.**

- It finds the events that have such passes.
- It resolves each event's provider from its credentials alone (whatever the Wallet switch says).
- It hands the passes to `deleteErasedWalletPasses`, a page of 100 at a time in attendee id order.
- That function touches only passes of erased attendees of the event it is given. A pass that is already gone at the provider counts as deleted.
- It goes by attendee id, which lets a run know exactly which passes it got to.

**The time budget.**

- One run spends at most 60 seconds at the provider.
- The walk over the pending passes may use only five sixths of that. The rest, and whatever the walk leaves, belongs to the second look ([A second look](#a-second-look)).

**The cursor.** When the budget is not enough, the run keeps the place where it stopped (the last pass it tried, in `SystemSettings`, key `retention.erased_wallet_sweep_cursor`).

- The next run goes on after that place, to the end, and then from the beginning up to that place. So a pass that keeps failing, or a long run of passes at the start, cannot keep the rest, and the events after them, from ever being tried.
- A run that gets through everything forgets the place.
- A dry run neither reads nor writes the cursor.

**The counts of a run**

| Count | Meaning |
|---|---|
| `deleted` | Deleted at the provider (or already gone) and marked as removed. |
| `failed` | The provider refused or could not be reached. The log line is described under the table. |
| `noProvider` | The event has no usable wallet credentials (none, or the key cannot be read), so nothing was tried. |
| `undecided` | The provider has none under the reserved id, but a creation may still be on its way. The erasure is younger than 10 minutes, or (a recorded pass) so is the creation that recorded it. The row stays marked "still to delete" and the next sweep asks again. |
| `notTried` | The time budget ran out first. |

Each `noProvider` event is logged as `wallet_pass_erasure_no_provider` with its id and the number of passes that wait. That is how an operator finds the event whose credentials need fixing.

**The `failed` log line.** One line per event and run is logged as `wallet_pass_erasure_delete_failed`.

- It carries the event id, how many failed (`failed`), the failure codes and the first 15 attendee ids (`attendeeIds`, pseudonyms once the person is erased). `more` says how many are not named.
- It is not one line per pass. The worker relays every line to the app in a request of its own, and that endpoint takes 120 a minute. So a revoked key with hundreds of passes would push the later lines and the summary of the run out.

**Reporting**

- The worker's retention line carries `erased_wallet_passes` (the deleted ones) and counts the others in `failed=`. So any pass that stays raises the line to a warning, every day until it is dealt with: fix the credentials, or delete the pass in the provider's own console.
- `retention run` writes `erasedWalletPassesDeleted` and `erasedWalletPassesLeft` into its audit entry.
- The command is not the worker. So the command itself prints the failure lines (`wallet_pass_erasure_delete_failed`, `wallet_pass_erasure_no_provider`), above its summary. They do not reach the System logs panel, because only the worker relays its lines there.

### A pass whose provider id was never saved

A request can create a pass at the provider and fail to record it. This section explains how Admitto finds such a pass, when it trusts the answer "none", and how it handles rare cases.

#### The problem

A request that creates a pass at the provider can fail to save its row afterwards. The causes:

- the database failed
- the event's Template ID changed meanwhile (`markActive` refuses to keep the result)
- the process died

For an erased attendee, the failure marker is skipped as well. So nothing in the database said that a pass existed, and no retry in the previous section looked for it. The pass stayed at the provider with the person's name on it.

The provider can also hold a second pass beside the recorded one. Its uniqueness check on the id is not strict under concurrent creations (two taps at once can both succeed, observed live), and the row has room for one provider id.

#### Reserving the id first

`handleWalletRedirect` writes the id that the pass will get at the provider on the attendee's pass row **before** it calls the provider. The id is `user_provided_id`, `admitto:<event id>:<attendee id>`, built by `walletUserProvidedId`.

- That step is `reservePassId`. It works under the attendee's row lock, and it creates a `pending` row when there is none.
- Nothing is sent for an attendee who is erased or removed, or when the row cannot be written.

An erasure keeps the row. So a row that holds that id and no provider id is the marker: a pass may exist that its request could not record.

A `failed` row with no id at all counts too. It was written before ids were reserved, by a request whose pass may still have been made (a timeout, or a result that request dropped).

#### How the follow-up finds the pass

The follow-up (`deleteErasedWalletPasses`) does two things for each row:

1. It deletes a recorded pass by its own id.
2. It then asks the provider, for **every** row, for the id reserved for it, and deletes whatever the provider holds under that id (`deletePassesUnder`), until it has none. At most 5 passes are deleted. After that the row fails with `wallet_provider_rejected` and stays still to delete.

That is how it finds an unrecorded pass, and a second pass beside a recorded one.

How the client reads the id:

- PassCreator's v3 delete takes the provider's id only, and it answers 404 (which counts as deleted) for anything else.
- So the client reads the id through the v1 path `GET /api/pass/{id}`. That path takes a UID, a userProvidedId or a barcode value, and it answers from the provider's own record of the id. A 404 ("there is none") is an answer, and a pass is found.
- That path also matches a pass that merely has the string as its barcode value (an agency's `qr_payload` is kept as it was sent). So the client deletes a pass only when its own `userProvidedId` is the id asked for, and then by its UID with the v3 delete.
- Any other pass that the id resolves to is left alone, and the call fails with `wallet_provider_rejected`. The row stays "still to delete" until someone deals with that pass in the provider's console.

Why not a search by the id: it is scoped to the event's current template (a pass made under the old one is not in it), it can lag, and a miss proves nothing.

The cost is one read for every pass that is deleted. A creation that started is the only thing that makes a row an unrecorded one. So a bulk erase of 500 people who never tapped Add to Wallet makes no call for them.

#### When "none" is not final

A "none" is not final right after an erasure or a creation. The reasons:

- A request that was creating the pass when the person was erased does not stop when the erasure commits. So the provider can still finish that pass after the follow-up asked.
- When the request dies or times out, nothing on its side clears anything.

The rule: the follow-up marks a row removed on "none" only when nothing can still be on its way. That means one of these:

- The erasure is at least `CREATION_SETTLE_WINDOW_MS` old.
- For a recorded pass, the creation that recorded it is at least that old too (`issued_at`). A creation that overlapped it and was given up on lands within the same window after it. So a person who is erased long after they got their pass is settled at once.

The window is 10 minutes. It is a bound that has to cover the sum of these four times:

- the erasure's own transaction (`ERASE_TRANSACTION_TIMEOUT_MS`, 60 s: `erased_at` is Postgres's `NOW()`, the moment it started)
- the 2 minutes `CREATE_PASS_DEADLINE_MS` that a creation may still send in after the check that the attendee was not erased (`reservePassId` hands that moment to `createPass`, and to the `updatePass` of a duplicate recovery, as `checkedAt`, whatever the request waited for in the pacing gate or the retry backoff and however long the process was paused)
- the client's 15 s request timeout
- five more minutes for the provider's own lag and for clocks

A test adds them up.

Before the window ends:

- The row is left as it is (`undecided`). It still counts as "still to delete" in `wallet_pending`, the **Personal data erased** dialog and exit code 2.
- The next run (**Try again**, the command again, or the daily sweep) asks again.
- An unrecorded pass that was found is deleted and its row marked at once, at any age ([A second look](#a-second-look) asks again).

A request that finishes late:

- Should a request finish after the follow-up settled its row, it finds the attendee erased. It gives the row the provider's id **and clears `provider_removed_at`**, and it deletes the pass (`deleteOrphanPassOfGoneAttendee`).
- It leaves the row for the follow-up, which settles it by the rule above, because another creation of the same attendee may still be on its way.

#### A pass made under other credentials

An admin can change the Template ID (and may replace the API key with one of another PassCreator account) while a pass is being made. Admitto then cannot find that pass by the usual follow-up. It deletes the pass under the old credentials and, only when that delete fails and the write succeeds, marks the row with `left_behind_pass_id`.

The case:

- The follow-up asks the account the event uses now. So it could not find that pass, and a "none" from there would say nothing about the account the pass is in.

What the creating request does:

- It still holds the client it made the pass with. So `markActive` in `handleWalletRedirect` deletes the pass there at once (`dropPassMadeUnderChangedCredentials`) and keeps nothing on the row.
- Only when that delete fails does it write the pass's provider id into `left_behind_pass_id` on the row. It also writes `wallet_credential_changed` into `last_error_code`, which is what the attendee's page shows.
- It also writes `wallet_pass_changed_credentials_delete_failed`, with the ids, to stdout and the System logs.
- When even the column cannot be written, it writes `wallet_pass_left_behind_not_recorded`. That line is then the only record of the pass id, so keep it (the System logs alone are memory only).

The column is the durable marker:

- The next tap, which makes a pass under the new credentials, clears the code (`markActive` writes `last_error_code: null`).
- Nothing in Admitto clears the column: not a creation, a failure, a sync, an erasure or the removal of the recorded pass.
- The request whose attendee was erased meanwhile (`deleteOrphanPassOfGoneAttendee`) writes the column the same way when its delete fails and the event's Template ID or API key is no longer the one it made the pass under. The settings guard checks a new key against the template only once a pass is issued, so until then the key alone can move an event to another account.

How other actions treat the mark:

- **Delete wallet pass**, single and bulk, replaces the row it deletes by one that holds the column alone (status `pending`, no ids) when the column is set, so that the mark outlives it. The attendee then reads **Pending** until they add the pass again.
- **Remove from event** deletes the row with the attendee, and with it the mark. So do not use it for such a person before the pass is dealt with. The stdout line described above is then all that is left, and nothing at all for a row that the migration marked `unknown`.

The migration:

- The migration `20261015100000_backfill_wallet_pass_left_behind_pass_id` gave the column the value `unknown` for every row that was marked `wallet_credential_changed` before the column existed. Such a pass was left where it was made.
- A row whose code a later tap had cleared or overwritten already cannot be recognised.

What the follow-up does while the column is set:

- It never marks the row removed, whatever the age of the erasure and whatever the account it asks answers (found or none). Nothing it can see says which account a pass is in.
- The row stays "still to delete" even if something else (the admin action that removes a voided pass from the provider) marks the recorded pass removed.
- It still deletes what the account the event uses now holds under the reserved id.
- It reports the row as failed with `wallet_credential_changed`, so the person stays "still to delete" in `wallet_pending`, the dialog and the exit code.

To close such a row:

1. Delete any pass with that User provided ID (`admitto:<event id>:<attendee id>`) in the PassCreator account the event used before.
2. Clear the marker with `UPDATE "WalletPass" SET left_behind_pass_id = NULL WHERE attendee_id = '<attendee id>'`. This is for a person who runs the database, and only after the pass is gone: nothing else will look.
3. Run the erasure again. The follow-up then settles the row by the usual rule.

Putting the earlier Template ID and API key back does not close the row by itself, because Admitto cannot tell that the pass it finds is the one that was left.

#### A second look

The daily sweep asks the provider again about unrecorded passes whose row was marked removed. "There is none" is an answer about one moment. Nothing inside one process can rule out that a creation reaches the provider after it. Examples: a process paused after its last check and before its send, a provider that lags behind its own record, a clock that is off.

So an unrecorded pass whose row was marked removed is not forgotten.

- For `SETTLED_RECHECK_HORIZON_MS` (7 days) after it was marked, the daily sweep asks the provider for its reserved id again, and it deletes what has turned up since.
- The functions are `recheckSettledWalletPassesOfEvents` in `apps/cli/src/lib/retention-settled-wallet-passes.ts`, over `recheckSettledWalletPasses`.
- The order is event id and attendee id, with up to 1000 rows per event and call.
- It runs after the walk over the pending passes. It gets the sixth of the time that the walk leaves alone for it, and whatever the walk does not use. So a backlog of passes that keep failing (a pass left in another account among them) cannot starve it.

The cursor:

- A run that is cut short, by the time or by a full page, keeps the place where it stopped (the SystemSettings row `retention.settled_wallet_recheck_cursor`).
- The next run goes on after it and wraps round, the way the walk over the pending passes does. So a big erasure is covered over several days, and its first rows are not asked about again and again while the rest of the week passes.
- A run that gets through everything forgets the place.

What it changes: nothing is written. The dialog, the command and the counts do not change. The row stays marked removed.

What it logs, all in **System logs**:

- `wallet_pass_found_after_settling` (a warning, with the event id and how many): a pass was found this way. It means that an earlier answer of "none" came too early.
- `wallet_pass_recheck_failed`: a provider that could not answer.
- `wallet_pass_recheck_no_provider`: an event whose credentials are missing or cannot be read. It carries the event id and how many settled rows it leaves unasked, once per run, until the credentials are back or the rows leave the week. The walk over pending passes reports only events that have pending passes, so nothing else says it.
- `wallet_pass_recheck_incomplete`: a call that was cut short. The next run goes on after the place it kept.
- Events that a run did not reach for lack of time are not named. The next run goes on after the place it kept.

A recorded pass is not looked at again. It relies on the rule in [When "none" is not final](#when-none-is-not-final). Asking about every person that was ever erased would cost a call a day for a week for each of them.

#### Passes that Admitto had no record of

The follow-up says when it found a pass that Admitto had no record of.

- The line is `wallet_pass_untracked_deleted` (a warning with the event id and how many).
- It is one line per event and run of the sweep, and one per erase request. The command prints one line.
- It is a warning because it means a request could not record its pass, or that a second pass was made.

#### What this design relies on, and cannot enforce inside one process

Check these assumptions before a release and when the provider changes:

- **PassCreator's v1 read `GET /api/pass/{id}`:**
  - It resolves a userProvidedId from the provider's own record (not a lagging index).
  - It answers 404 only when there is no such pass.
  - It returns the same `identifier` that the v3 delete takes.
  - This is taken from PassCreator's documentation and has not been confirmed on a live account (the two `curl` checks are in the pull request).
  - If it does not match the id at all, or answers 404 for the route itself (a proxy that only forwards `/api/v3`), the follow-up reports success without having looked.
  - `PASSCREATOR_BASE_URL` has to be the same for every service that talks to the provider (the app, the worker and the command all read it).
- **Clocks.** The hosts' clocks agree with Postgres to within the margin above, and the web host's wall clock does not stall or jump back between the check and the send.
- **No pause.** Nothing pauses the process between its last deadline check and the write to the socket. A late send then is found by the second look, for an unrecorded pass, but only within the recheck horizon (`SETTLED_RECHECK_HORIZON_MS`, 7 days).
- **The right account.** The event's credentials point at the account each pass was made in.
  - A pass made by a request that died, or lost the provider's answer, in an account the event no longer uses is not found.
  - The row says so (`left_behind_pass_id`) only when the request noticed the change and could not delete the pass.
  - A Template ID change is refused once a pass is issued, and a new API key is checked against the template once a pass is issued. So this needs the account to be replaced before the first pass is.
  - A request notices a changed Template ID in `markActive`, and a changed key only in the case of an attendee erased meanwhile.

#### How Remove from event differs

**Remove from event** deletes the row together with the attendee. So it asks about these rows before it does, and again after the commit ([Removing an attendee](removing-an-attendee.md#removing-an-attendee)). The one line it logs says what it still could not delete.

- It cannot do what needs a row to come back to.
- Its "none" is final at once. A request that was creating the pass deletes its own pass when it finds the attendee gone (`deleteOrphanPassOfGoneAttendee`). One that dies in that gap leaves the pass at the provider. Only a request that began less than 2 minutes ago can still send one: `createPass` sends nothing later than `CREATE_PASS_DEADLINE_MS` after the check that the attendee was not erased.
- That holds also for a row with `left_behind_pass_id` set, whose pass may be in an account the event no longer uses. An erasure keeps such a person as still to delete for good. A removal deletes the row and the mark with it, and asks only the account the event uses now (which has none), so that pass is not found.
- It does not look for a second pass under the reserved id beside a recorded one, which the follow-up of an erasure does (two creations at once can both succeed). For an unrecorded pass it empties the id. For a recorded one, that would be a second provider call for every recorded pass, which the budget of a removal does not allow.

#### Not covered

A pass whose request left no trace on the row at all is not covered. Only a request from before ids were reserved can leave no trace: its process died, or its database failed, with nothing written. This holds for an erased attendee and for a removed one alike. Delete such a pass in the provider's own console, by its User provided ID.
