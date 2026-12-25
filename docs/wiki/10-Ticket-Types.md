# Ticket Types

**Audience:** Event Managers · **Required role:** Administrator · **Feature status:** ✅ Available · **Last verified:** Admitto 0.5.1

## 🎯 What this page helps you do

Create the event's ticket-type catalog (label + colour). Attendee forms, imports, filters, check-in, and reports read only from this catalog.

## ✅ Before you start

Decide which groups genuinely need different preparation, communication, check-in display, or reporting. Use short labels that operators can recognise quickly.

## 🪜 Steps

<p align="center">
  <img src="assets/ticket-types-1-add-type.png" width="896" alt="The Ticket types tab with a new type, Volunteer, added and not yet saved. Badge 1 marks the tab, 2 the Add button, 3 the new row, 4 a row whose label and colour can be edited, 5 the Save button and 6 the trash icon of a row.">
</p>

1. Open **Event settings**, then **Ticket types**.
2. Select **Add** (its tooltip reads **Add ticket type**). A new row appears under the existing types.
3. Type the intended label and choose a colour with the swatch, one that helps staff distinguish the type. Press **Enter** in the label field, or click outside the row, to add it. **Esc** or an empty label drops the row.
4. Add the remaining types needed by the event, or edit an existing type's label or colour in its row.
5. Select **Save** to apply the new types and any label/colour edits, or **Reset** to discard them. Leaving the page with unsaved additions or edits prompts for confirmation.
6. Review attendee counts before removing an existing type. Select its trash icon and confirm - removal takes effect immediately and does not wait for Save.
7. Use the configured label or key in attendee imports.

## 🎉 Expected result

The ticket type appears consistently in attendee forms, imports, filters, communication, check-in, and reports.

## ⚖️ Important decisions

- A ticket type is an operational category, not an access role.
- Labels must be unique within the event.
- The stored key is created with the type and remains stable when its visible label changes.
- A type cannot be removed while attendees still use it.
- Do not create several labels for the same group only to correct spelling; rename the existing type.
- Adding a type or editing its label/colour is staged in the page until you select **Save**; it is not sent to the server before that. Removing a type is the exception - it takes effect immediately once confirmed.

## 🔄 What changes after this action

New types become available for attendee assignment and event filters. Label and colour changes update how the type is presented throughout the event without changing attendee identity.

## 🛠️ Common problems

- **The label is already used:** choose a distinct label or edit the existing type.
- **The type cannot be removed:** reassign every attendee that still uses it, then try again.
- **An import rejects the value:** use the configured label or key and validate the file again.
- **The event is archived:** ticket types are read-only until a Superadmin restores the event.

## 🔗 Related pages

- [Custom Attendee Fields](11-Custom-Attendee-Fields)
- [Import File Reference](42-Import-File-Reference)
- [Importing Attendees](09-Importing-Attendees)
- [Sending Messages and Delivery](24-Sending-Tickets-and-Delivery)
