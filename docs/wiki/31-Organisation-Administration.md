# Organisation Administration

**Audience:** Organisation Admins · **Required role:** Administrator · **Feature status:** ✅ Available · **Last verified:** Admitto 0.5.1

## 🎯 What this page helps you do

Understand the organisation scope and manage its events without changing instance-wide settings.

## ✅ Before you start

Confirm that your account has the Admin role for the organisation that owns the event.

## 🪜 Steps

1. Open **Events** to see active and archived events in your organisation. Each event card shows:
   - a map preview, when maps are enabled and the event has a pin
   - a short status, for example **Needs archiving**, **Today**, or **In N days**
   - the location and the attendee count
   - a weather chip on the map, when weather is enabled and the event has coordinates
   - a placeholder in place of the map when there is none to show, for example **No location** for an event without a pin

   Archive and restore stay in **Event settings** and in organisation Event archiving, not on the card.

   **How the weather chip works**

   - It shows the temperature within the active provider horizon, or "Forecast available N days before the event" further out.
   - Once the event day has passed, it shows the last forecast Admitto saw for that day, labelled **Last forecast**. Weather providers cannot look back, so Admitto saves the latest forecast whenever someone opens the Events list, the event, or the check-in event list while the day is still ahead.
   - If no forecast was ever saved (for example, an event that ended before this existed, or one nobody opened in the days before), the chip is hidden. It never shows an error for an event that is over.
   - The chip uses °C or °F from your computer's timezone (`Europe/…` gives °C, typical US and Americas zones give °F), not the browser language.

<p align="center">
  <img src="assets/organisation-administration-1-events.png" width="896" alt="The Events page with the tabs Active events and Archived events and three event cards. Each card shows a date, a short status such as In 4 days, the title, the location and the attendee count. Badge 1 marks the first card and 2 the New event button.">
</p>

2. Select **New event** to create an event, or open a card to manage its attendees, event items, communication, reports, and settings.
3. Open **Users & roles** to review assignments available to your administration scope.
4. Give operators event-scoped access only to the events where they work.
5. Review event capacity, ticket types, custom fields, and check-in behaviour before event day.

## 🎉 Expected result

The Organisation Admin can manage organisation events and their staff access but cannot open Superadmin-only instance controls.

## ⚖️ Important decisions

- An **organisation** owns events. An **event** owns attendees, operator assignments, event items, templates, and check-in history.
- Organisation Admin access applies only to events in the assigned organisation.
- Event **Mailing** and **Wallet** tabs are Superadmin-only, even when other event settings are available to Organisation Admins. On the **Registration** tab, a Superadmin also sets the access method, the bot protection and the limit of Company SSO to one company.
- Map thumbnails on the Events list show a **© OpenStreetMap** credit on the card. Ticket and mail maps still burn the credit into the PNG. CARTO appears in that burn-in only if you configure CARTO tiles under Organisation Settings → External services.

## 🔄 What changes after this action

Event and access changes take effect for users in the affected scope. They do not change other organisations.

## 🛠️ Common problems

| Problem | What it means and what to do |
|---------|------------------------------|
| **An event is missing** | Check that it belongs to your assigned organisation and is not under **Archived events** |
| **A settings tab is missing** | It may be Superadmin-only |
| **An operator cannot see an event** | Review the event-scoped role assignment |

## 🔗 Related pages

- [Roles and Permissions](03-Roles-and-Permissions)
- [Users and Roles Administration](32-Users-and-Roles-Administration)
- [Event Overview and Settings](06-Event-Overview-and-Settings)
