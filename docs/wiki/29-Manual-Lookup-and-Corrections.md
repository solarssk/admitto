# Manual Lookup and Corrections

**Audience:** Check-in Operators and Event Managers · **Required role:** Operator for lookup; Administrator for administrative corrections · **Feature status:** ✅ Available · **Last verified:** Admitto 0.4.13

## 🎯 What this page helps you do

Find an attendee without a working QR and correct a recent check-in or item action within your role.

## ✅ Before you start

- Manual lookup must be enabled: the **Allow manual lookup** switch in **Event settings**, on the **Check-in** tab.
- Ask for enough information to identify the correct attendee.
- Use your own account and the correct event.

## 🪜 Steps

1. Enter part of the attendee's name or email in the scan field and press Enter.
2. If several results appear, narrow the search.
3. Select the record and compare the displayed details with the attendee.

<p align="center">
  <img src="assets/manual-lookup-and-corrections-1-matches.png" width="896" alt="Several matches listed under the scan field after the letters an were typed. Each row shows the name, the company and ticket type, and a checked-in tag for guests who are already admitted. Badge 1 marks the scan field, 2 the list and 3 one guest's row.">
</p>

4. Confirm check-in only when the record is correct and the pass is allowed.
5. Immediately after a valid admission on this device, use **Undo check-in** only when that last admission was a mistake. The card goes back to **Ready to check in**, and **Recent scans** gets an **Undone** row.

<p align="center">
  <img src="assets/manual-lookup-and-corrections-2-undo.png" width="896" alt="The Check-in screen right after Undo check-in. The guest's card is back to Ready to check in, and Recent scans lists an Undone row above the original Checked in row. Badge 5 marks the Undone row.">
</p>

6. Ask an Organisation Admin to revoke another admission or reset an issued item when the operator correction is not available.

## 🎉 Expected result

Manual lookup opens the same attendee card and status rules as scanning. Undo returns the last valid admission made on that device to a pre-check-in state.

## ⚖️ Important decisions

- **Undo** is device-scoped and applies to the latest valid admission on that device.
- An admin correction can revoke a specific attendee's admission regardless of device.
- Operators can mark offered item transitions. Resetting an already issued or returned item is an admin action.
- No result does not prove that the person is not invited; confirm spelling and the selected event.

## 🔄 What changes after this action

Manual admission records the manual method. Undo or administrative revoke adds a correction to the event history; it does not delete the original audit trail.

## 🛠️ Common problems

- **Manual lookup is missing:** the event has disabled it; ask an Organisation Admin to review check-in behaviour.
- **Multiple matches appear:** add more of the name or email.
- **No match appears:** check spelling and event selection. Do not create a duplicate at the entrance.
- **Undo is not offered:** the displayed admission may not be the latest one on this device; ask an admin for a targeted correction.

## 🔗 Related pages

- [Scanning Tickets and Results](28-Scanning-Tickets-and-Results)
- [Event Items and Check-in Behaviour](17-Event-Items-and-Check-in-Behaviour)
