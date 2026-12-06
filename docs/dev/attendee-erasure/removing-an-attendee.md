# Removing an attendee

How a hard delete (for mistakes) differs from erasure, what it deletes in order, and what stays at a wallet provider.

[Back to the overview](../attendee-erasure.md)

## Removing an attendee

`removeAttendees` ([`packages/tickets/src/remove-attendees.ts`](../../../packages/tickets/src/remove-attendees.ts)) deletes attendees from an event for good. It is the hard delete, for mistakes (a duplicate, a test person, a wrong import file). Reports change with it. It is a different action from [erasing](../attendee-erasure.md), which keeps the entry.

### The removal API

`POST /api/admin/events/:eventId/attendees/:id/remove` and `POST …/attendees/bulk-remove` (Administrator and Superadmin of the event).

- The body carries a `reason` from a fixed list (`ATTENDEE_REMOVAL_REASONS` in `@admitto/shared`: `duplicate`, `test_person`, `wrong_import`, `added_by_mistake`, `other`).
- For a selection, the body also carries `attendeeIds` (the same cap as the other bulk wallet routes when the event has wallet credentials).
- There is no free-text note, because it would be personal data in the audit trail.
- The answer is `{ removed, not_found }`. An id that is not an attendee of the event answers 403 for one attendee, like every single-attendee route.
- An archived event refuses it (`403 { code: "event_archived" }`), because its numbers are final.
- An erased attendee can be removed.

### What happens, in order

1. **The wallet pass of each attendee is deleted at the provider first, best effort.** The local row is the only place that knows the pass's id. A failure is logged as `wallet_pass_erasure_delete_failed` and the removal goes ahead, so check the System logs.
   - A pass whose row has the provider's id is deleted by that id.
   - A pass whose row has no provider id is deleted by the id reserved for it ([A pass with no provider id on its row](#a-pass-with-no-provider-id-on-its-row), below).
2. **Then, in one transaction:**
   - The attendee rows are locked in id order.
   - Their deliveries, wallet pass and check-ins are deleted.
   - The attendee rows are deleted. Notes, the per-attendee activity log and item hand-outs go by cascade.
   - The copies of the identity elsewhere are scrubbed (`scrubAttendeeTraces`, shared with the erasure). That means the address on other attendees' deliveries that staff addressed to this person, and the name and address in the creation entry of the central audit log. The saved import results are scrubbed too (`scrubImportJobResults`).
   - The audit entries are written, in the event's activity log and in the central admin audit log.
3. **After the commit,** the files that the event's exports and imports left in storage are deleted ([Files left in storage](files-left-in-storage.md#files-left-in-storage)).

The audit entries use the action names of an erasure (`attendee_erased`, `attendees_bulk_erased`). They are told apart by `metadata.method` (`"remove"`). They carry the reason code, the ids and the counts (`removed: { emailDeliveries, walletPasses, checkIns }`), never a name, an address or a note.

### Passes the first delete could not see or reach

These are dealt with after the commit.

- The statement that deletes the wallet pass rows returns what it deleted (`walletTargets`): the passes that still had a provider id and no `provider_removed_at`, read under the attendee locks.
- The route deletes at the provider the passes that the first delete did not (`deleteProviderPassesBestEffort`):
  - a pass that an Add to Wallet request saved after the first delete had read the passes
  - a pass that the provider refused the first time (a second try, with the same log line when it fails again)
- A pass that an Add to Wallet request is still creating when the removal commits is deleted by that request. `handleWalletRedirect` finds the attendee gone (`isAttendeeGone`: no row, the same answer as for an erased attendee) and deletes the new pass at the provider, with no row to keep its ids on. When that delete fails, the pass stays at the provider and the failure is logged as `wallet_pass_erased_delete_failed` (System logs).

### A pass with no provider id on its row

Such a pass can still be at the provider. There are two ways to get one:

- Its creating request wrote only the id reserved for it (`user_provided_id`, `admitto:<event id>:<attendee id>`) and then could not record the pass. The save failed, the event's template changed, or the process died.
- Its creation failed with no id of any kind ([A pass whose provider id was never saved](passes-at-the-provider.md#a-pass-whose-provider-id-was-never-saved)).

Once the row is deleted, nothing could find such a pass. So the removal asks about it first:

- It asks with the erasure's own question (`PASS_ROW_STILL_AT_PROVIDER` and no provider id). `deleteUntrackedWalletPassesBestEffort` reads it, after `deleteWalletPassesBestEffort` has done the rows that have a provider id.
- It deletes the pass by the id reserved for it (`deletePassByUserProvidedId`). `reservedPassId` takes the id off the row, or builds the one it would have been sent under for a failed creation that has none.

How the answer counts:

- The provider answers from its own record of the id, so "there is none" is an answer, like a pass deleted.
- An erasure keeps its row and does not believe a "none" until it is 10 minutes old ([A pass whose provider id was never saved](passes-at-the-provider.md#a-pass-whose-provider-id-was-never-saved)). A removal keeps no row to ask again from, so the first "none" is final.

Cost and limits:

- It is best effort, exactly like the delete by the provider's id, and it spends the same budget. That is batches of `BULK_CHECKIN_CONCURRENCY` (10), one after the other, for no more attendees than the selection holds (at most 100 when the event has wallet credentials, as before).
- More than one pass can sit under one id, because two creations at once can both succeed. So an id is asked about until the provider has none (`deletePassesUnder`, the loop of the erasure's follow-up, at most 5 deletions, and then the id counts as failed).
- A pass that the provider holds costs three calls: the read of the id, the delete of the pass it found (only when that pass's own user provided ID is the id), and a read that finds none. No pass costs one call.
- An id that PassCreator also resolves to another pass (as its barcode value) is never deleted. The call fails with `wallet_provider_rejected`, and the attendee is named in the log line described next.
- Nothing is sent when the event has no usable credentials. The Wallet switch plays no part.
- An attendee with no such row costs no provider call. That covers no row at all, a `pending` row with no id, and a pass already marked removed.

### What is still at the provider after a removal

The statement that deletes the rows returns these passes too (`untrackedWalletTargets`). They are the rows that had no provider id and are still to be deleted by `passIsStillToDelete`, each with the id to delete it by.

After the commit, the route asks again (`deleteUntrackedPassesAfterRemoval`) for the passes it had no answer for:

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

The old `DELETE …/attendees/:id` and `POST …/attendees/bulk-delete` are gone (they answer 404). They were not behind the archived-event guard, asked for no reason and kept the name and address in the central audit entry. Audit entries that they wrote before the split still hold that identity (see [DATA-PROTECTION.md](../../../DATA-PROTECTION.md#central-admin-audit-log-adminauditlog) for blanking them).

### The removal screens

Where an Administrator or Superadmin reaches the removal (`apps/admin`).

**Attendees list, bulk bar, More actions.** **Remove from event** for the selection (`BulkRemoveDialog`, `bulkRemoveAttendees`).

- A reason from the fixed list is chosen. Duplicate entry is the default each time the dialog opens. No typed name.
- The dialog says how many of the selected people have checked in, so that it is clear their check-ins leave Reports too (`checkedInAmong`, from the rows of the page, because the selection is cleared when the page changes).
- When the server confirms, the list is read again and the selection is cleared. The toast says how many were removed and, when someone else removed a person a moment before, how many were gone already (`removedToast`, from `not_found`).

**Attendee page, More actions.** **Remove from event** for one person (`RemoveAttendeeDialog`, `removeAttendee`). The reason and the attendee's name have to be typed.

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
