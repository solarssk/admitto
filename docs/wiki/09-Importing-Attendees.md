# Importing Attendees

**Audience:** Event Managers · **Required role:** Administrator · **Feature status:** ✅ Available · **Last verified:** Admitto 0.4.13

## 🎯 What this page helps you do

Validate and import many attendees from CSV or XLSX while controlling duplicates and updates.

## ✅ Before you start

- Download the current CSV template from **Import attendees**.
- Configure ticket types and custom attendee fields before preparing their columns.
- Read [Import File Reference](42-Import-File-Reference) for every supported column.
- Remove practice data and confirm that the source file is approved for this event.

## 🪜 Steps

You check the file first, with **Dry run** on. Then you turn **Dry run** off and commit.

### Open the import page

<p align="center">
  <img src="assets/importing-attendees-1-more-actions.png" width="896" alt="The Attendees page with the More actions menu open. Badge 1 marks the page title and badge 2 marks the Import item.">
</p>

1. Open the event, then **Attendees**.
2. Select **More actions**, then **Import**.

### Upload and check the file

<p align="center">
  <img src="assets/importing-attendees-2-upload.png" width="896" alt="The Import attendees page with a CSV file chosen. Badge 3 marks the file, and badge 4 marks the Dry run switch and the Validate file button.">
</p>

3. Drop a CSV or XLSX file onto the dropzone, or browse to upload.
4. Keep **Dry run** on and select **Validate file**.
   - **Dry run** only checks the file and saves nothing. It cannot be turned off until the file is validated, and its row says so.
   - While the file is checked, the button shows a spinner and a thin bar runs along the file's card. When the summary appears, the keyboard focus moves to its title.

### Review and commit

<p align="center">
  <img src="assets/importing-attendees-3-validation.png" width="896" alt="The validated import. Badge 5 marks the counts, badge 6 the Overwrite existing attendees switch and the Re-validate button, badge 7 the Dry run switch and badge 8 the Commit import button.">
</p>

5. Review the valid, invalid, warning, skipped, create, and update counts, and the sample rows.
6. If the summary is not what you expect, change something and validate again.
   - To change what happens to attendees that already exist, switch **Overwrite existing attendees**, then select **Re-validate**.
   - To fix the data, correct the source file and validate it again. Repeat until you understand the summary.
7. Turn off **Dry run** only when you intend to write the displayed changes. It unlocks once the summary is on the screen.
8. Select **Commit import**. Admitto queues the import for the background worker and shows progress until it finishes.
   - Keep the worker running (`npm run worker` locally, or compose `worker` in deploy).
   - While it runs, **Commit import** shows a spinner and the same bar runs along the file's card.
   - When the **Import complete** card appears (created / updated / skipped), the keyboard focus moves to its title. Select **Import another file** to see **Import history**, which refreshes after the import.

## 🎉 Expected result

New attendees are created, permitted fields on matched attendees are updated when overwrite is on, and every skipped or invalid row has a displayed reason.

## ⚖️ Important decisions

**What the file needs**

- `first_name`, `last_name`, and `email` are always required. A `name` column is not supported and is ignored with a warning.
- External UUID and QR values are optional. Use them only when an external ticket source already owns them.
- **XLSX files.** A formula cell is imported as its last calculated value, and an Excel error cell (such as `#N/A`) as its error text. So the preview shows readable values instead of an unusable object string.
  - Save the workbook in Excel once before uploading, so the formula results are up to date.

**How attendees are matched**

- Matching uses agency identifiers first when present, then email. Conflicting identifiers are skipped.
- With overwrite off, matching attendees are skipped.
- With overwrite on, Admitto can update name, ticket type, company, department, and supplied custom fields. It never overwrites pass status, QR payload, external UUID, or the secure ticket token.

**Capacity**

| Situation | What happens |
|---|---|
| You validate the file | No places are reserved. |
| You commit the import | The final import checks capacity again. It shares the event's capacity budget with manual creation and attendee restoration. |
| Another operation uses the remaining places first | The import is refused, without partially adding attendees. |
| A manual addition or attendee restoration runs during an import | It may wait while the import finishes. Wait for the result before trying again. |
| The wait runs out | Waiting is bounded, so sustained contention can still fail without partially committing attendees. |

<details>
<summary>Technical detail: locks and retries</summary>

Lock acquisition preserves the full time budget for the final capacity check and writes. Slow acquisition attempts may restart before any writes. A transaction that has started writing is never replayed automatically.

</details>

## 🔄 What changes after this action

A committed import changes the attendee list and records an import-history entry, dated on the event's clock. Validation alone writes nothing.

## 🛠️ Common problems

| Problem | What it means and what to do |
|---------|------------------------------|
| **Import failed** | Job status and history show a safe failure category, without database or storage exception details. Check that the worker and storage are available, validate the file and upload again. Capacity, erasure and stopped-worker failures keep their specific recovery messages |
| **Invalid row** | Correct the displayed data error in the source file |
| **Warning** | Review it. Unknown columns are ignored, and duplicate headers use the last value |
| **Skipped attendee** | Read the reason, then decide whether overwrite is appropriate |
| **Unknown ticket type** | Use a configured label or key and validate again |
| **Import history could not be loaded** | The card says so, with a **Retry** that stays busy until the answer is in. An import that already ran is not affected. **Retry** reads the list again |
| **The event's custom columns could not be loaded** | The **Required CSV columns** list says so, with a **Retry**. Select it before preparing the file, because without it the list is missing the event's own columns |
| **Import stopped: someone in this event was erased or removed before it finished** | An erasure or a removal stops every import of the event that is still waiting or running, so that none of them can add the person back, whether or not its file lists them. Nobody from that file was added. If the file lists the person, remove them from it. Then validate it again and run the import again |
| **Event is at capacity** | An Organisation Admin can open **Event settings** and review capacity. A Superadmin-only override is offered only when an authorised exception is required |

## 🔗 Related pages

- [Import File Reference](42-Import-File-Reference)
- [Managing Attendees](08-Managing-Attendees)
- [Ticket Types](10-Ticket-Types)
- [Custom Attendee Fields](11-Custom-Attendee-Fields)
