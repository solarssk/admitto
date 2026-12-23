# Operator Quick Start

**Audience:** Check-in Operators · **Required role:** Operator for the event · **Feature status:** ✅ Available · **Last verified:** Admitto 0.7.4

![Check-in screen showing a fictional successful admission](assets/checkin.png)

## 🎯 What this page helps you do

Prepare your device, scan an attendee ticket, and respond safely to the result shown by Admitto.

## ✅ Before you start

Sign in with your own account and open the assigned event. Confirm the event title and date with an Organisation Admin. Prepare the camera or scanner and scan one approved synthetic test ticket.

On the day of your event, Admitto keeps you signed in by itself (unless your instance administrator has turned this off), even when the tablet sits idle or you close the app.

- Sign in on that day. Signing in the evening before does not count.
- It lasts until 06:00 the next morning, or until the event ends if that is later.
- Select **Sign out** when the event ends.

## 🪜 Steps

1. Open **Check-in**.
2. Scan the attendee's QR code with the camera or connected scanner.
3. Check the attendee name and the result on screen.
4. If confirmation is enabled, confirm only after checking the attendee.
5. Issue each required item shown by Admitto.
6. Wait until the result is complete before scanning the next ticket.
7. Use **Undo check-in** only to reverse the latest valid admission made on that device.
   - Admissions and undo requests on the same event and device are handled in order, including when they involve different guests.
   - If another request has already undone the selected admission, or a newer admission exists, Admitto refuses the outdated undo. Check the current state before trying again.

Use manual lookup only when the event has enabled it and scanning is not possible.

## 🎉 Expected result

A valid ticket is recorded as checked in once, and any required item actions are shown to the operator.

## ⚖️ Important decisions

- Follow the exact on-screen result; do not treat every visible attendee as valid for entry.
- Do not use another person's ticket or create a new attendee record at the entrance.
- Do not share accounts between operators.
- Stop before the next scan if the connection state is unclear.
- Ask an Organisation Admin to make administrative corrections.

## 🔄 What changes after this action

A successful admission updates the attendee and event reports immediately when connected. A repeated scan returns an already-checked-in result instead of creating a second admission.

## 🛠️ Common problems

- **You are asked to sign in again during the event:** you stay signed in only if you signed in on the day of your event and this feature is on. Sign in again, and ask an Organisation Admin to check the event date and timezone, or your instance administrator to check that the feature is turned on.
- **The camera does not scan:** check permission and lighting, or use the configured scanner.
- **The result is already checked in, revoked, or invalid:** pause and follow [Scanning Tickets and Results](28-Scanning-Tickets-and-Results).
- **Manual lookup is not available:** it has not been enabled for this event; ask an Organisation Admin.
- **The page shows Offline or Reconnecting:** stop scanning and follow [Check-in Connection Problems](30-Check-in-Connection-Problems).

## 🔗 Related pages

- [Scanning Tickets and Results](28-Scanning-Tickets-and-Results)
- [Manual Lookup and Corrections](29-Manual-Lookup-and-Corrections)
- [Check-in Connection Problems](30-Check-in-Connection-Problems)
- [Roles and Permissions](03-Roles-and-Permissions)
