# Removing an attendee

This page explains how removing an attendee (a hard delete, for mistakes) differs from erasure, what a removal deletes and in which order, what can stay at a wallet provider afterwards, and how a staff member deletes a guest registration. Developers who change `removeAttendees`, its routes or its dialogs should read it. Auditors can use it to see what a removal deletes, what it scrubs, and what its audit entries hold.

Read this page when you:

- change the remove endpoints or `removeAttendees`
- need to know which wallet passes a removal can leave at the provider
- change a remove or erase dialog
- change how a staff member deletes a guest registration

[Back to the overview](../attendee-erasure.md)

## Removing an attendee

`removeAttendees` ([`packages/tickets/src/remove-attendees.ts`](../../../packages/tickets/src/remove-attendees.ts)) deletes attendees from an event for good. It is the hard delete, for mistakes (a duplicate, a test person, a wrong import file). Reports change with it. It is a different action from [erasing](../attendee-erasure.md), which keeps the entry.

### The removal API

Two endpoints remove attendees: `POST /api/admin/events/:eventId/attendees/:id/remove` and `POST …/attendees/bulk-remove`. They are open to the Administrator and Superadmin of the event.

- The body carries a `reason` from a fixed list (`ATTENDEE_REMOVAL_REASONS` in `@admitto/shared`: `duplicate`, `test_person`, `wrong_import`, `added_by_mistake`, `other`).
- For a selection, the body also carries `attendeeIds`. The cap is the same as for the other bulk wallet routes when the event has wallet credentials.
- There is no free-text note, because it would be personal data in the audit trail.
- The answer is `{ removed, not_found }`. An id that is not an attendee of the event answers 403 for one attendee, like every single-attendee route.
- An archived event refuses the request (`403 { code: "event_archived" }`), because its numbers are final.
- An erased attendee can be removed.

### What happens, in order

A removal runs in three stages: a best-effort wallet delete, one transaction, and a cleanup after the commit.

1. **The wallet pass of each attendee is deleted at the provider first, best effort.** The local row is the only place that knows the pass's id. A failure is logged as `wallet_pass_erasure_delete_failed` and the removal goes ahead, so check the System logs.
   - A pass whose row has the provider's id is deleted by that id.
   - A pass whose row has no provider id is deleted by the id reserved for it ([A pass with no provider id on its row](#a-pass-with-no-provider-id-on-its-row)).
2. **Then, in one transaction:**
   - The attendee rows are locked in id order.
   - Their deliveries, wallet pass, check-ins and the registration they were accepted from are deleted.
   - The attendee rows are deleted. Notes, the per-attendee activity log, item hand-outs and companions go by cascade.
   - The copies of the identity elsewhere are scrubbed (`scrubAttendeeTraces`, shared with the erasure). That means the address on other attendees' deliveries that staff addressed to this person, the name and address in the creation entry of the central audit log, and the registrations of the event with one of the person's addresses that no other attendee was accepted from. The saved import results are scrubbed too (`scrubImportJobResults`).
   - The audit entries are written, in the event's activity log and in the central admin audit log.
3. **After the commit,** the files that the event's exports and imports left in storage are deleted ([Files left in storage](files-left-in-storage.md#files-left-in-storage)).

The audit entries use the action names of an erasure (`attendee_erased`, `attendees_bulk_erased`). They are told apart by `metadata.method` (`"remove"`). They carry the reason code, the ids and the counts (`removed: { emailDeliveries, walletPasses, checkIns, registrations }`), never a name, an address or a note.

### Passes the first delete could not see or reach

After the commit, the route deletes at the provider the passes that the first delete missed.

- The statement that deletes the wallet pass rows returns what it deleted (`walletTargets`): the passes that still had a provider id and no `provider_removed_at`, read under the attendee locks.
- The route deletes at the provider the passes that the first delete did not (`deleteProviderPassesBestEffort`):
  - a pass that an Add to Wallet request saved after the first delete had read the passes
  - a pass that the provider refused the first time (a second try, with the same log line when it fails again)
- A pass that an Add to Wallet request is still creating when the removal commits is deleted by that request. `handleWalletRedirect` finds the attendee gone (`isAttendeeGone`: no row, the same answer as for an erased attendee) and deletes the new pass at the provider, with no row to keep its ids on. When that delete fails, the pass stays at the provider and the failure is logged as `wallet_pass_erased_delete_failed` (System logs).

### A pass with no provider id on its row

Such a pass can still exist at the provider, so the removal asks about it before it deletes the row. There are two ways to get one:

- Its creating request wrote only the id reserved for it (`user_provided_id`, `admitto:<event id>:<attendee id>`) and then could not record the pass. The save failed, the event's template changed, or the process died.
- Its creation failed with no id of any kind ([A pass whose provider id was never saved](passes-at-the-provider.md#a-pass-whose-provider-id-was-never-saved)).

Once the row is deleted, nothing could find such a pass. So the removal does two things first:

- It asks with the erasure's own question (`PASS_ROW_STILL_AT_PROVIDER` and no provider id). `deleteUntrackedWalletPassesBestEffort` reads it, after `deleteWalletPassesBestEffort` has done the rows that have a provider id.
- It deletes the pass by the id reserved for it (`deletePassByUserProvidedId`). `reservedPassId` takes the id off the row, or builds the id it would have been sent under for a failed creation that has none.

How the answer counts:

- The provider answers from its own record of the id, so "there is none" is an answer, like a pass deleted.
- An erasure keeps its row and does not believe a "none" until it is 10 minutes old ([A pass whose provider id was never saved](passes-at-the-provider.md#a-pass-whose-provider-id-was-never-saved)). A removal keeps no row to ask again from, so the first "none" is final.

Cost and limits:

- It is best effort, exactly like the delete by the provider's id, and it spends the same budget. That is batches of `BULK_CHECKIN_CONCURRENCY` (10), one after the other, for no more attendees than the selection holds (at most 100 when the event has wallet credentials).
- More than one pass can sit under one id, because two creations at once can both succeed. So an id is asked about until the provider has none (`deletePassesUnder`, the loop of the erasure's follow-up, at most 5 deletions, and then the id counts as failed).
- A pass that the provider holds costs three calls: the read of the id, the delete of the pass it found (only when that pass's own user provided ID is the id), and a read that finds none. No pass costs one call.
- An id that PassCreator also resolves to another pass (as its barcode value) is never deleted. The call fails with `wallet_provider_rejected`, and the attendee is named in the log line described under [What is still at the provider after a removal](#what-is-still-at-the-provider-after-a-removal).
- Nothing is sent when the event has no usable credentials. The Wallet switch plays no part.
- An attendee with no such row costs no provider call. That covers no row at all, a `pending` row with no id, and a pass already marked removed.

### What is still at the provider after a removal

After the commit, the route asks again about the passes it had no answer for, and logs the untracked passes that are still at the provider in one line per request. A pass with a provider id whose delete fails is logged on its own.

The statement that deletes the rows returns these passes too (`untrackedWalletTargets`). They are the rows that had no provider id and are still to be deleted by `passIsStillToDelete`, each with the id to delete it by.

The route asks again (`deleteUntrackedPassesAfterRemoval`) for the passes it had no answer for:

- a delete that failed
- a pass whose id was reserved or rewritten after the first read (it is the id that counts as answered, not the attendee)

An id that the first delete failed for is asked about again even when a creating request has put another id on the row meanwhile, as long as this removal deleted that attendee.

What is still at the provider after that is said in **one line per request**, never one per pass (a bulk removal carries up to 100 attendees):

- The line is `wallet_pass_erasure_delete_failed`.
- It carries the event id, how many (`failed`), the failure codes (`codes`) and every attendee id (`attendeeIds`).
- For a row that held an id other than `admitto:<event id>:<attendee id>`, it also carries the id itself (`reservedIds`). The attendee id already gives the standard one.

Other points:

- A removed attendee leaves no row, so that line is the only record of whose pass stands. Delete the pass in the provider's own console, by its User provided ID.
- The line names only what is still there after the second try.
- When the second try itself breaks (the database cannot be read after the commit), the line names every pass that the first delete had no answer for, with the failure code `unknown`.
- The removal answers the same whatever the provider does.

### The old routes

The old routes `DELETE …/attendees/:id` and `POST …/attendees/bulk-delete` answer 404. They were not behind the archived-event guard, asked for no reason and kept the name and address in the central audit entry. Audit entries that they wrote before the split still hold that identity. See [DATA-PROTECTION.md](../../../DATA-PROTECTION.md#central-admin-audit-log-adminauditlog) for blanking them.

### The removal screens

This section describes where an Administrator or Superadmin reaches the removal (`apps/admin`).

**Attendees list, bulk bar, More actions.** **Remove from event** acts on the selection (`BulkRemoveDialog`, `bulkRemoveAttendees`).

- You choose a reason from the fixed list. Duplicate entry is the default each time the dialog opens. No typed name is needed.
- The dialog says how many of the selected people have checked in, so that it is clear their check-ins leave Reports too (`checkedInAmong`, from the rows of the page, because the selection is cleared when the page changes).
- When the server confirms, the list is read again and the selection is cleared. The toast says how many were removed. When someone else removed a person a moment before, it also says how many were gone already (`removedToast`, from `not_found`).

**Attendee page, More actions.** **Remove from event** acts on one person (`RemoveAttendeeDialog`, `removeAttendee`). The attendee's name has to be typed, and the reason is chosen from the same fixed list.

- When it succeeds, the page goes back to the Attendees list.
- The same item is on the read-only page of an erased attendee (`ErasedAttendeeView`), where the dialog has no link to Erase.

**Both dialogs, and the two Erase dialogs.** A muted line crosses to the other action, for someone who picked the wrong one (`DialogCrossLink`).

- In Remove it reads "A privacy request? **Use Erase personal data**". In Erase it reads "A duplicate or a mistake? **Use Remove from event**".
- The current dialog closes and the other opens clean (its typed name and errors reset).
- A busy link keeps its focus and does nothing.
- The Erase side of a link is left out on an archived event, and Remove's side on an erased attendee, because there is nowhere to go.

**Archived event.** **Remove from event** is off in every menu, with the tooltip "This event is archived, so its numbers are final. To erase someone's personal data, use Erase personal data." (`REMOVE_ARCHIVED_TOOLTIP`; the generic archived tooltip would not say what to do instead). **Erase personal data** stays available, like the API.

**Admin audit log (Organisation settings → Logs → Audit).** An entry's label follows `metadata.method`.

- "Attendee removed (mistake)" or "Attendees bulk removed (mistake)" for a removal.
- "Attendee erased (GDPR)" or "Attendees bulk erased (GDPR)" for an erasure, and for an entry from before the split.
- The Details show the reason in words (`Reason: Duplicate entry`).
- The Action filter has one option for both, "Attendee erased or removed", because both are written under the same action types.

## Deleting a guest registration

`deleteRegistrations` ([`packages/tickets/src/registration-deletion.ts`](../../../packages/tickets/src/registration-deletion.ts)) deletes the registrations that guests made through the event form. Staff use it to answer a request to delete a person's data, and to clear out rejected and old registrations by hand. It runs in the caller's transaction and mails no one.

An accepted registration is erased through `eraseAttendees`. Every other state is deleted with its queued mail. A deletion by filter deletes every registration the filter selects, on all pages, at most 500, and only the full set that the list's total and `selection_digest` covered: `expected` and `selection_digest` refuse the request when that set has changed.

### The API

Two endpoints delete guest registrations, one by ids and one by filter.

- `POST /api/admin/events/:eventId/registrations/delete` with `{ "ids": [...] }`. One registration is a list of one. At most 500 ids.
- `POST /api/admin/events/:eventId/registrations/delete-by-filter` with `{ "status", "older_than", "q", "expected", "selection_digest" }`.
  - The filter is the one of the list.
  - `expected` is the `total` the list showed for the whole filtered set, on all pages.
  - `selection_digest` is the name the list gave the whole filtered set, on all pages, not only the current page. The list answers it for a filter that selects at most 500. It reads the digest in the same snapshot as its page and its total, so it names the registrations those were read from.

**Access and budgets.**

- Both are open to the Administrator and Superadmin of the event.
- Both are allowed on an archived event, like Erase: a request to delete data does not expire with the event.
- Both spend the attendee bulk-mutation budget (20 a minute). They also spend the wallet bulk budget when the event has wallet credentials.

**The answer** is `{ results, deleted, attendees_erased, wallet_pending }`.

- A result is `deleted` (with the erased attendee's id for an accepted registration) or `gone`.
- An id that is not a registration of this event is `gone`, whoever it belongs to.

**The admin app.** It calls both from the Requests tab of the Registration page (`apps/admin/src/registration/`).

- A deletion by filter sends the filter, `total` and `selection_digest` of the newest answer of the list, never ones it kept from an earlier read.
- The page drops the digest as soon as an action has changed what the filter selects, and offers the button again with the next answer.
- A `wallet_pending` above zero opens the same dialog as an erasure. Its Try again calls the erasure of the erased attendees (the `attendee_id`s of the answer).

### What happens to a registration

What the deletion does depends on the state of the registration.

| State | What the deletion does |
|---|---|
| Waiting for the address, waiting for a decision, on the waiting list, rejected | The registration is deleted with its queued mail. The guest can register again with the address. The link they were mailed finds nothing |
| Accepted | The attendee is erased by `eraseAttendees`, the one path of every erasure, which deletes the registration with it |

An accepted registration is erased exactly like **Erase personal data** does it, so Reports keep their numbers:

- The ticket stops working, and the pass at the wallet provider is deleted after the commit.
- The place is free again, unless the person was admitted or the event is archived. An admitted guest keeps their place, because they came.
- The same two audit entries are written (`attendee_erased` or `attendees_bulk_erased`, `method: "erase"`). The page of the erased attendee says who erased them, and a restore from a backup can repeat the erasure.
- Open exports and imports of the event are stopped, as in every erasure.

Nothing else erases an attendee in this path. A bare `registration.delete` of an accepted registration would leave the attendee behind with their data, so the delete statement for registrations without an attendee carries `attendee_id IS NULL`.

### Which registrations a filter takes

A deletion cannot be undone, so the request is refused when the full filtered set has changed since the list was read. These checks enforce that:

- **Same count.**
  - The filter is read again under the registration queue with the rule of the list (`registrationListWhere`).
  - When the count is not `expected`, nothing is deleted: `409 registration_count_changed` with `expected` and `matched`.
  - A registration that grew old enough to join an "older than" filter since the list was read changes the count too.
- **Same registrations.**
  - The same count is not the same registrations: one that left the filter and one that joined it since the list was read leave the number where it was.
  - So the ids that the filter selects now are named (`registrationSelectionDigest`, the SHA-256 of the ids in order). The name must match the `selection_digest` the list gave.
  - Otherwise nothing is deleted: `409 registration_selection_changed` with `matched`.
  - The name is no secret. It guards against a stale list, not against anyone.
- **At most 500.** A filter selects at most 500 registrations (`MAX_REGISTRATION_BULK_IDS`), or `422 too_many_registrations` with `matched` and `limit`. The staff member narrows it.
- **At most 100 accepted with wallet.** When the event has wallet credentials, at most 100 of the registrations may be accepted, because each erased attendee is a call to the provider after the commit (`WALLET_BULK_SEND_LIMIT`). Over that, `422 too_many_accepted` with `accepted` and `limit`.
- **A real filter.** A filter must have a status, an age or a search. One that selects everything is refused with `400 validation_failed`, and so is a value outside the lists.

### The audit entries

A deletion writes one `registrations_deleted` entry in the event's activity log and one in the central audit log, in the transaction of the deletion. A request that deleted nothing writes none.

- Both entries hold the registration ids, the attendee ids of the accepted ones, the count, `reason: "staff"` and `by` (`ids` or `filter`).
- For a filter they also hold its closed values (`status`, `older_than`) and `search: true` when a search was used.
- They never hold the search words, which are a name or an address.

### Locks

The deletion takes the locks of an erasure, in the order of [Rules for code](../attendee-erasure.md#rules-for-code):

1. The jobs of the event.
2. The registration queue.
3. The registration rows in id order.
4. The attendees, inside `eraseAttendees`.

It takes the jobs first even when no registration turns out to be accepted. It cannot know before it holds the queue, and taking them afterwards could deadlock with an erasure. The price is that a deletion waits for an import that is running, like an erasure.

It takes no capacity lock. It takes no seat, and a seat it frees is freed under the attendee's row.

### What is left

A registration mail that was already handed to the mail provider when the deletion runs can still go out once, as for an erasure ([Not done by the function](../attendee-erasure.md#not-done-by-the-function)). What the guest already received stays in their mailbox and in the provider's Sent Items.

### Tests

- `registration-deletion.test.ts` in `packages/tickets/test`: each state, an accepted registration (ticket, place, an admitted guest, an archived event), the filter, the caps, the audit entries, the rollback, and the deletion against an admission, an erasure, a writer that holds the capacity lock, a guest, and another deletion, each side first.
- `registration-delete-routes.test.ts` in `apps/web/test/integration`: access, the shape of a request, the answers, the wallet pass, and the filter against the list.
- `RegistrationRequestsTab.delete.test.tsx` in `apps/admin/test/registration`: the dialogs, what they say of an accepted request, the filter with its total and digest against a stand-in server that refuses a stale one, and the wallet dialog.
