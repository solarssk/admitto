# Managing Attendees

**Audience:** Event Managers · **Required role:** Administrator · **Feature status:** ✅ Available · **Last verified:** Admitto 0.7.4

- [What this page helps you do](#-what-this-page-helps-you-do)
- [Before you start](#-before-you-start)
- [Steps](#-steps)
  - [Add one attendee](#add-one-attendee)
  - [Find attendees on the list](#find-attendees-on-the-list)
  - [Bulk actions](#bulk-actions)
  - [Review or update one attendee](#review-or-update-one-attendee)
  - [Correct or remove a guest's companion](#correct-or-remove-a-guests-companion)
  - [Erase personal data (privacy requests)](#erase-personal-data-privacy-requests)
  - [Remove from event (mistakes)](#remove-from-event-mistakes)
- [Expected result](#-expected-result)
- [Important decisions](#%EF%B8%8F-important-decisions)
- [What changes after this action](#-what-changes-after-this-action)
- [Common problems](#%EF%B8%8F-common-problems)
- [Related pages](#-related-pages)

## 🎯 What this page helps you do

Add one attendee, find and review attendee records, run bulk actions on a selection, and make supported attendee-level corrections. That includes erasing a person's personal data for a privacy request and removing an entry that was a mistake.

## ✅ Before you start

Open the correct event. Check its ticket types and custom attendee fields before adding data that depends on them.

## 🪜 Steps

### Add one attendee

<p align="center">
  <img src="assets/managing-attendees-1-add-attendee.png" width="896" alt="The Attendees page with the Add attendee dialog open and filled in with an invented guest. Badge 2 marks the Add attendee button on the page, 3 the Email field, 4 the First name and Last name fields, 5 the Company and Department fields, 6 the Ticket type field and 7 the Add attendee button of the dialog.">
</p>

1. Open **Attendees**.
2. Select **Add attendee**.
3. Enter the **Email**. It is required.
4. Enter the **First name** and the **Last name**. Both are required. Last name is required even for a single-name attendee.
5. Optionally enter the **Company** and the **Department**.
6. Select a **Ticket type** and complete any event-specific fields when needed. The event's own fields are under the heading **Custom fields**. A line under a field says what it asks for.
   - A date has a date picker. A date and time has a date picker and a time field, and names the event's time zone under them.
   - A long text has a box with a count of the characters, and a phone number has a telephone field.
   - A question that is shown only for a certain answer to another question appears right after that question once the answer is chosen. Until then it is hidden, not required and not saved.
7. Select **Add attendee** in the dialog. A field that breaks its type or rules is named in a message, and nothing is saved until you fix it.
8. Open the new record and check the displayed details.

### Find attendees on the list

<p align="center">
  <img src="assets/managing-attendees-2-list.png" width="896" alt="The Attendees list with the Filters panel open. Badge 1 marks the search box and the Filters button, 2 marks the Rows per page choice and 4 marks the Export menu.">
</p>

1. Use search (the clear button clears the box) and filters when needed. Filters include ticket type, attendance, check-in status, mail delivery status and any custom attendee fields defined for this event.
2. Choose how many rows per page to show.
3. On phones, attendees appear as cards. On desktop, they appear as a table.
4. Use the single **Export** menu for approved exports of the current view.
5. Entries whose personal data has been erased are left out of the list. When the event has any, **Filters** has an **Erased entries** switch that says how many there are. Select **Show** to list them too, and **Hide** to leave them out again.

### Bulk actions

<p align="center">
  <img src="assets/managing-attendees-3-bulk-actions.png" width="896" alt="Two attendees selected on the Attendees list, with the bulk bar above the table and its More actions menu open. Badge 1 marks the checkboxes and 2 marks the bulk bar.">
</p>

1. Select one or more rows (or use the header checkbox for the page). The bulk bar shows how many are selected, and its **×** (**Clear selection**) clears the selection.
2. On the bulk bar, choose only the action you need. The bar itself shows **Send tickets** and **Check in**; the other actions are under its **More actions**:

   | Group | Actions |
   |-------|---------|
   | Tickets | **Send tickets** |
   | Check-in | **Check in** without scanning. It asks for confirmation first, like the other bulk actions, and can normally be undone afterwards with **Revoke check-in** |
   | Revoking | **Revoke check-in**, **Revoke items**, **Revoke pass**. **Revoke pass** has the choice **Tell the guests by email**, off by default: each guest whose pass is revoked then gets the email *Ticket: revoked* (see [Email Templates](21-Email-Templates#revoked-ticket-email)) |
   | Wallet | **Void wallet pass**, **Push updates**, **Refresh status**, **Delete wallet pass**, **Remove from provider**. Enabled only when the selection includes at least one attendee who added a pass |
   | Changes | **Change ticket type** (it also pushes the new type to any already-issued wallet passes in the selection, in the background), **Change attendance status**, **Set company**, **Set department** (you type one value and it is applied to every selected attendee) |
   | Export | **Export selected** gives the selection as CSV |
   | Privacy and mistakes | **Erase personal data** of the selected people, for privacy requests (see [Erase personal data](#erase-personal-data-privacy-requests)). **Remove from event** for the selected people, for mistakes, which changes Reports (see [Remove from event](#remove-from-event-mistakes)) |

3. Confirm when Admitto asks, then verify the list and a sample detail page.

### Review or update one attendee

<p align="center">
  <img src="assets/managing-attendees-4-detail.png" width="896" alt="The detail page of an attendee. Badge 1 marks the name with its avatar, 2 the Edit button, 3 the status strip, 4 the tabs, 5 the Delivery history card and 6 the More actions button.">
</p>

1. Open the attendee detail page. The header shows the attendee's initials in an avatar before the name. On a phone the avatar is left out.
2. The profile is read-only until you open **Edit** in the header. Save profile changes from that dialog. The event's own fields are under the heading **Custom fields**, as in the Filters panel. The box of a sensitive question is empty and says **Hidden after saving**: type a new value to replace the answer, or leave it empty to keep it. A question that is shown only for a certain answer follows the same rule as in **Add attendee**.
3. Review the status strip: **Pass**, Attendance, Ticket delivery, Check-in, and Wallet.
4. Use **Additional information** for custom fields, **Companion** for the person the guest brings (see [Correct or remove a guest's companion](#correct-or-remove-a-guests-companion)), **Notes** for shared operator notes, and **Activity log** for a plain-language history of changes, newest first.
   - **Additional information** and the **Companion** card show a sensitive question as **Hidden**. An Administrator or a Superadmin selects **Show** under it, confirms that the click is recorded in the audit log, and sees the answers of that person; **Hide** (or two minutes) hides them again. An Operator sees no button. A question with no answer reads **No answer**. See [Sensitive questions](11-Custom-Attendee-Fields#sensitive-questions).
   - **Additional information** shows a date in your date format. A date and time shows the time at the event, with the event's time zone named, so every colleague reads the same text. A long answer shows under its label with its line breaks.
   - The Activity log is paged like the other tables. Pick **Rows per page** (10, 25, 50, or 100) and use **Previous** and **Next** at the bottom to reach older entries.
   - While you browse older pages, the list stays fixed even if colleagues add entries. Go back to page 1 to see the newest.
   - The tab you are on is kept in the page address (`?tab=activity` or `?tab=notes`), so you can bookmark or share a link that opens straight to it.
   - Every time on this page is on the event's clock, with its UTC offset, for example "15:00 UTC+2": **Registered on**, the **Wallet** card, **Activity log**, **Notes**, **Delivery history** and the check-in time. Everyone who opens the page reads the same time. Hold the pointer over a time to see it in UTC and, when Admitto recorded the time zone the action happened in, on that clock too.
5. Delivery history supports **View sent message** (the rendered mail exactly as sent, including the real ticket link and QR code) and **View delivery details**.

<p align="center">
  <img src="assets/managing-attendees-5-more-actions.png" width="522" alt="The More actions menu of an attendee, listing Resend ticket, Copy ticket link, Revoke check-in, Revoke items, Revoke pass, Erase personal data and Remove from event. Badge 6 marks the More actions button.">
</p>

6. **More actions** holds:

   | Action | What it does |
   |--------|--------------|
   | **Resend ticket** | Sends the ticket again. It is greyed out while the event has no mail transport (set one up under **Event settings** → **Mailing**) |
   | **Copy ticket link** | Copies the attendee's ticket URL to the clipboard without sending anything. It issues the ticket first if it has not been issued yet, so it works even for an attendee who has never been sent a mail. It fails only when a ticket can never be issued: for a cancelled or revoked attendee, or an agency-imported attendee missing its reference |
   | **Revoke check-in** | Undoes the attendee's check-in |
   | **Revoke items** | Revokes the items issued to the attendee. They go back to pending |
   | **Revoke pass** | Blocks check-in for the attendee. Once a pass is revoked, **Restore pass** takes its place and re-enables check-in |
   | **Erase personal data** | For a privacy request. Needs a typed confirmation (see below) |
   | **Remove from event** | For a mistake. Needs a reason and a typed confirmation (see below) |
   | Wallet actions | Offered once the attendee has added a wallet pass: **Void wallet pass**, **Push updates**, **Refresh status**, **Delete wallet pass**, and **Remove from provider** (greyed out until the pass is voided or expired) |

   A pass that has expired only offers **Delete wallet pass** and **Remove from provider**. Expiry is permanent, so there is no Restore, Push updates or Refresh status for it.

   **Restore wallet pass** is only offered until the event is over (and never on an archived event), because a pass must not become valid again after it. **Restore wallet pass** asks for confirmation before applying. **Refresh status** does not, because it only reads from the provider. Revoking the attendee's pass also voids their wallet pass automatically, if they have one. Restoring it does the same in reverse.

### Correct or remove a guest's companion

A guest can bring one companion when the event allows it (see [A guest's companion](13-Registration-Form-Fields#a-guests-companion)). The companion is a person of their own, with a name and answers to your questions about a companion. Use this when something about them is wrong, or when the guest comes alone after all.

1. Open the attendee. A guest who has a companion has a **Companion** card on the **Overview** tab, under **Profile**. It shows the companion's name and answers.
2. To correct them, select **Edit** on the card, change the name or an answer, and select **Save**. The **Edit** in the page header is for the attendee's own profile and does not touch the companion.
3. To take the person out, select **Remove** on the card and confirm. It cannot be undone.

| Action | What it does |
|---|---|
| **Edit** | Replaces the name and the answers to the questions asked of the companion with what you saved. An answer you clear is removed. An answer to a question that is not asked of the companion any more (the question was deleted, or is asked of the guest now) stays as it is. It takes no place and adds none |
| **Remove** | Deletes the companion's name and answers, also the copy in the guest's registration, and frees the place they held |

- A sensitive question is empty in the dialog and says **Hidden after saving**. Type a new value to replace the answer; leave it empty to keep the current one.
- The dialog asks the event's questions about a companion, including the ones that are not on the registration form. A required question must be answered. A question that is shown only for a certain answer follows the same rule as on the registration form.
- The name follows the same rules as on the form: up to 100 characters, with no link and no email address.
- Both actions are for an Administrator or a Superadmin. They are turned off on an archived event, and an erased attendee has no companion card.
- You cannot add a companion here. A companion takes a place, so only the guest adds one, on the registration form.
- **Edit** is off, with the reason on hover, when the page could not read the event's questions. Reload the page and try again.
- **Activity log** on the attendee's page and the **Audit** log show **Companion updated** and **Companion removed**. They record which attendee and which action, never the companion's name or an answer.
- The request window on the **Requests** tab keeps showing the companion as the guest sent them, until you remove the companion. Editing a companion does not change that copy.

### Erase personal data (privacy requests)

Use this when a person asks for their personal data to be erased and your organisation has confirmed that it must be. The entry stays in the event as an anonymous attendee, so the numbers in Reports do not change.

1. Open the attendee, then **More actions** and **Erase personal data**. For several people, select their rows on the **Attendees** list, then **More actions** in the bulk bar and **Erase personal data**.
2. Read what the dialog says is erased and what stays. For one person, type their name to confirm. For a selection there is no name to type.
3. Select **Erase personal data**. It cannot be undone, and it works on an archived event too.
4. If the dialog **Personal data erased** says a wallet pass is still at the provider, everything personal inside Admitto is already gone. Select **Try again** to repeat only the wallet step.

**What the page of an erased person shows**

- It is read-only. It shows **Erased** in place of the name, email, company, custom fields and notes.
- It keeps the ticket type, the check-in time to the hour and the ticket delivery result.
- It offers **Try again** next to a pass that is still to be deleted at the provider.
- A notice above the page says who erased the person and when.
- **Activity log** keeps that one entry, with the time in the zone the staff member was in, and whether it was done in the admin or on the emergency command line. A Superadmin also sees the address it was done from and where it is.
- The rest of the person's history is gone.

### Remove from event (mistakes)

Use this for an entry that should never have been there: a duplicate, a test person, a row from the wrong import file. The person is deleted from the event for good, so the numbers in Reports change with it. For a privacy request, use [Erase personal data](#erase-personal-data-privacy-requests) instead.

1. Open the attendee, then **More actions** and **Remove from event**. For several people, select their rows on the **Attendees** list, then **More actions** in the bulk bar and **Remove from event**.
2. Choose the reason: **Duplicate entry**, **Test person**, **Wrong import file**, **Added by mistake** or **Other**. A reason is required. The audit log keeps this choice and nothing else about why, so there is no free text.
3. For one person, type their name to confirm. For a selection there is no name to type.
4. Select **Remove from event**. It cannot be undone.

Good to know:

- If someone in the selection has already checked in, the dialog says their check-ins are removed from Reports too.
- Each of the two dialogs links to the other (**A privacy request? Use Erase personal data** and **A duplicate or a mistake? Use Remove from event**), so you can switch when you picked the wrong one.
- On an archived event, **Remove from event** is turned off, because its numbers are final. Hover it to read why. **Erase personal data** still works there, and its dialog has no link to Remove.

Use [Importing Attendees](09-Importing-Attendees) for a prepared list rather than adding many records one by one.

## 🎉 Expected result

The attendee appears once in the event with accurate contact, ticket, and event-specific details. Bulk actions apply only to the selection you confirmed.

## ⚖️ Important decisions

**In general**

- Correct an existing attendee instead of creating a duplicate.
- Treat pass state, delivery status, and check-in state as separate facts.
- Use notes only for event work that belongs on the attendee record.
- Change a pass state only when the event's authorised process requires it.
- Export attendee information only for an approved event purpose.

**Erase personal data or Remove from event?**

- **Erase personal data** is for privacy requests.
  - It removes the name, email, company, notes, custom answers, ticket link, copies of the messages sent, the wallet pass at the provider and the person's address in saved import results.
  - It keeps an anonymous entry, so the Reports totals and the hourly chart do not move. The check-in time is kept to the hour.
  - Capacity does change. A person who had not checked in yet on an event that is not archived is marked cancelled, so their place becomes free. The confirmation says how many places that is.
- **Remove from event** permanently removes the whole entry: profile, ticket deliveries, wallet pass and check-ins. So Reports change too.
  - Use it for a mistake, a duplicate or a test person, not for a privacy request.
  - It is not offered on an archived event.
  - The audit log keeps the reason you chose, how many people and their ids, never a name or an address.
  - Prefer revoke or status corrections when the person should stay in history.

**Wallet pass actions for one attendee or a selection**

| Action | What it does | Good to know |
|--------|--------------|--------------|
| **Void wallet pass** | Makes the pass show as invalid | Prefer it when the person should be able to get the pass back |
| **Restore wallet pass** | Makes a voided pass valid again | See the rules under More actions above. Stays disabled on an archived event or with the Wallet switch off. Reopen the event or turn Wallet back on first |
| **Push updates** | Pushes the current data to the installed pass | Stays disabled on an archived event or with the Wallet switch off. Reopen the event or turn Wallet back on first |
| **Refresh status** | Pulls the attendee's current status from the provider, immediately | Use it when the provider's dashboard shows a pass as added but Admitto has not caught up. See the notes below the table |
| **Delete wallet pass** | Permanently deletes the pass at the provider **and** erases the local record, including its Reports history (whether it was ever installed, registration counts) | The attendee would need to add a new pass from their ticket page. Prefer **Remove from provider** when that history should stay |
| **Remove from provider** | Permanently deletes the pass at the provider, but keeps the local record and its Reports history | Offered once a pass is voided or expired. It cannot be undone at the provider. See the notes below the table |

**Refresh status in detail:**

- Use it when the provider's own dashboard already shows a pass as added but Admitto's Wallet column or the attendee detail has not caught up, instead of waiting for the periodic background check.
- It is offered for an active pass only (a voided or expired pass keeps the status it had).
- If the provider now reports the pass voided or expired, Admitto marks it **Voided**.

**Remove from provider in detail:**

- This is what actually stops the provider counting the pass towards its own plan. **Void wallet pass** alone does not.
- It cannot be undone at the provider, so use it once you are done tracking that pass there.
- The Wallet card and the Attendees list then show its registration counts as "Was registered" instead of "Registered", because they are the pass's last known snapshot, not a live read.

- **Void wallet pass**, **Delete wallet pass**, **Remove from provider** and **Refresh status** all still work on an archived event or with the event's Wallet switch off. That is useful for winding down wallet passes once an event has ended.
- Neither **Delete wallet pass** nor **Remove from provider** removes the pass from the attendee's phone. Apple and Google Wallet give no third party a way to do that. Only the attendee can. Neither affects check-in. Use **Revoke pass** to block entry.
- Once a pass is confirmed installed, the attendee's Wallet card shows an **Added from** row with the browser and OS that installed it (for example "Safari 18.7 / iOS 18.7"). It appears only for a pass confirmed after this was introduced, and never for a link that a mail security scanner merely pre-fetched. Passes confirmed earlier stay without it.
- The Wallet card shows its times on the event's clock, like the rest of the page: **First downloaded**, **Pass created**, **Voided**, **Removed from provider**, **Last updated** and **Last system status update**. The card does not record the time zone each one happened in, so the tooltip of a time names UTC only.

**Wallet pass actions for the whole event**

These are in the Attendees header **More actions**. Each appears once the event has Wallet configured.

| Action | What it does | Good to know |
|--------|--------------|--------------|
| **Push updates** | Pushes to every already-installed pass of the event at once, not just a selection | Use it when a pass needs refreshing but nothing wallet-relevant technically changed. The automatic push in Event Settings fires only on an actual field change. The run shows up in Event Settings → Wallet's push history as "Whole event · manual push" |
| **Refresh status** | Pulls the current status of every active wallet pass of the event at once. It runs in the background and shows a summary toast when it finishes | Voided and expired passes are skipped. Stays available on an archived event |
| **Void active passes** | Makes every active wallet pass of the event show as invalid in one go (a selection is limited to 100 attendees) | See below |
| **Remove inactive passes** | Removes every voided or expired wallet pass of the event from the wallet service, once it has stayed inactive for at least a day (counted from when it was voided or expired), in one go (a selection is limited to 100 attendees) | See below |

**Void active passes**

- It asks first, then runs in the background and shows a summary when it is done: how many passes were voided, how many were left alone because they were no longer active, and how many could not be voided (run it again to try those once more).
- The pass stays on the attendee's phone, and their ticket is not changed.
- You can restore a single pass from the attendee's page while Wallet is on for this event and the event has not ended.
- Attendees who have not added a pass yet can still add one under the same conditions. To stop that, a Superadmin can turn Wallet off in Event settings.
- It is not the same as **Remove from provider** or **Delete wallet pass**, which erase the pass from the wallet service for good.
- It works on an archived event and with the Wallet switch off, like **Void wallet pass**.
- If someone restores a pass while the run is voiding it, the restore wins. That pass stays active and is counted as left alone.
- Only one run at a time per event. While one is running, starting another says so and waits. When it has finished, run it again if you want it to catch passes that became active in the meantime.

**Remove inactive passes**

- It asks first, then runs in the background and shows a summary when it is done: how many passes were removed, how many were left alone because they had changed since, and how many could not be removed (run it again to try those once more).
- Unlike **Delete wallet pass**, it keeps each pass's local record and its history in Reports.
- It works on an archived event and with the Wallet switch off, like **Remove from provider**.
- It removes only passes that have been voided or expired for at least a day. That is a safety margin before something irreversible at the wallet service. A pass restored in that window is never touched. **Remove from provider** on one attendee has no such waiting time.
- Only one run at a time per event, the same as **Void active passes**.

## 🔄 What changes after this action

- Saved attendee details become available to templates, ticket rendering, filters, exports, and check-in.
- A pass-state change can immediately affect whether the ticket can be admitted.
- Removing an attendee from the event is permanent. The entry, its ticket deliveries, its wallet pass and its check-ins are gone, and the numbers in Reports change.
- Erasing personal data cannot be undone. The entry cannot be edited, sent to, checked in or given a pass again. It is left out of the list unless you show erased entries, and it is left out of exports and mail audiences.
- **Earlier exports become unavailable** as soon as an erasure or removal is saved, even if deleting their files fails. Admitto keeps the file references for another cleanup attempt.
  - It also tries to delete every earlier export file of the event at once.
  - It stops an export or an import that has not finished at that moment. Run an export again. Run an import again without that person, otherwise it would add them back.
  - An export file is deleted 7 days after the export in any case.
  - Download an export when you run it, and run it again if you need a current copy.
- A bulk ticket type change reports the wallet push outcome in a toast once it finishes. A pass that could not be reached stays on its previous ticket type until you retry with **Push updates**.
- Editing an attendee's name, email, company, department, or ticket type also refreshes their already-issued active wallet pass, if they have one. Unlike the bulk ticket type change above, this push happens immediately and does not appear in Event settings → Wallet's push history list.

## 🛠️ Common problems

| Problem | What it means and what to do |
|---------|------------------------------|
| **The attendee already exists** | Search by email and other known identifiers before adding a new record |
| **A ticket type or custom field is missing** | Configure it before editing or importing attendees |
| **The attendee cannot be admitted** | Review the pass state and the on-screen check-in result. Do not create a replacement record as a workaround |
| **A message did not arrive** | Review delivery activity and [Email Delivery Statuses](26-Email-Delivery-Statuses) |
| **Bulk actions are disabled** | The event may be archived, or your selection may not allow that action |
| **A person is missing from the list** | Their personal data may have been erased. Open **Filters**, check **Erased entries** and select **Show** |
| **Remove from event is greyed out** | The event is archived, and its numbers are final. For a privacy request, use **Erase personal data**, which still works there |
| **The wallet pass is still at the provider after an erasure** | The provider could not be reached. Select **Try again** in the dialog, or open the erased entry and use **Try again** next to the pass. Admitto also tries again by itself about once a day. If it keeps failing, check the wallet connection in Event settings, or delete the pass in the provider's own console |

## 🔗 Related pages

- [Importing Attendees](09-Importing-Attendees)
- [Event items and Fulfilment](16-Requirements-and-Fulfilment)
- [Sending Messages and Delivery](24-Sending-Tickets-and-Delivery)
- [Manual Lookup and Corrections](29-Manual-Lookup-and-Corrections)
- [Pass Statuses](19-Pass-Statuses)
