# Create an Event

**Audience:** Event Managers · **Required role:** Administrator · **Feature status:** ✅ Available · **Last verified:** Admitto 0.5.0

## 🎯 What this page helps you do

Create the event workspace before adding attendees, messages, event items, or operators.

## ✅ Before you start

Prepare the event title, calendar date, timezone, and optional location.

> [!NOTE]
> Admitto gives every new event a random link name (a 26-character code). The server makes it, never from the title. You do not choose it, it is not shown in the settings, and it cannot be changed.
> - The guest form, legal-text and agency ticket addresses use it (`/r/{link-name}`, `/legal/{link-name}/…`, `/t/{link-name}/a/…`). Copy the whole address from the page that shows it.
> - Ordinary tickets use `/t/{token}` without the link name.

## 🪜 Steps

<p align="center">
  <img src="assets/create-an-event-1-events-list.png" width="896" alt="The Events page with two event cards. Badge 1 marks the page title and badge 2 marks the New event button.">
</p>

1. Open **Events**. Cards list events by date (past active events first, then upcoming).
2. Select **New event**. On an empty list, the button can read **Create event**.

<p align="center">
  <img src="assets/create-an-event-2-new-event-dialog.png" width="592" alt="The New event dialog. Badges 3 to 8 mark the Event title, Event date, Event hours, Event timezone and Location fields and the Create event button.">
</p>

3. Enter the **Event title**.
4. Select the **Event date**.
5. Optionally set **Event hours (start)** and **Event hours (end)**, in your account's selected 12-hour (AM/PM) or 24-hour format.
   - Set either value alone, or both for a range. Leave both blank to omit event hours.
   - The value appears on tickets and, when configured, on wallet passes. It does not change the calendar date itself.
6. Select the **Event timezone** (shown with a **UTC±N** offset).
   - Search by city (for example Warsaw). Admitto saves the official region clock for that place (shown as `Europe/Warsaw`), so event times and reports stay correct.
7. Optionally add **Location**. Start typing a venue name or address and pick a match, or type free text.
   - If search finds nothing useful, you can still create the event. Set the map pin and coordinates later under **Event settings**, **Location** tab.
8. Select **Create event**. While it works, the button shows a spinner and the dialog stays open. You cannot close it until the event is created or the creation fails.

## 🎉 Expected result

Admitto creates an active event and opens its **Overview** page directly.

<p align="center">
  <img src="assets/create-an-event-3-overview.png" width="808" alt="The Overview page of the new event, with its name, date and place in the sidebar and no attendees yet.">
</p>

## ⚖️ Important decisions

- **Date and hours.** The **Event date** is a calendar date. **Event hours (start/end)** is a separate, optional time-of-day range shown on tickets (and later wallet passes). Set it if attendees need a specific start and end time, not just the day.
- **Capacity.** It is not part of this dialog. New events stay unlimited until you set a capacity in **Event settings**.
- **Timezone.** It controls event-day timestamps and reports. Do not use the browser default without checking it.
- **Location.** It is optional at create time.
- **Attendee fields.** A new event has no custom attendee fields. To start from a ready set of questions about travel, parking, accommodation and accessibility needs, select **Add suggested questions** on the **Fields** tab of the event's **Registration** page. See [Custom Attendee Fields](11-Custom-Attendee-Fields#suggested-questions).

## 🔄 What changes after this action

The event becomes visible to Superadmins and Organisation Admins for its organisation. No attendees, operators, event items, attendee fields, or messages are created automatically.

## 🛠️ Common problems

| Problem | What to do |
|---|---|
| **An event with a similar name already exists** | Change the title slightly and submit again. |
| **The wrong date or timezone was saved** | Open **Event settings**, then **General**, and correct it before sending tickets. |
| **Capacity is missing** | Set it later in **Event settings**. Leave it blank there for unlimited capacity. |
| **Location search found nothing** | Create the event, then open **Event settings**, **Location** tab, to drop a pin and fill coordinates (and the display name) by hand. |

## 🔗 Related pages

- [Event Overview and Settings](06-Event-Overview-and-Settings)
- [Custom Attendee Fields](11-Custom-Attendee-Fields)
- [First Event Checklist](04-First-Event-Checklist)
