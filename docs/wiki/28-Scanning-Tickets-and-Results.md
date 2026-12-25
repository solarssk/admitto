# Scanning Tickets and Results

**Audience:** Check-in Operators · **Required role:** Operator for the event · **Feature status:** ✅ Available · **Last verified:** Admitto 0.6.4

## 🎯 What this page helps you do

Scan tickets and respond consistently to every supported check-in result.

## ✅ Before you start

- Open the assigned active event and set a clear device label when asked.

<p align="center">
  <img src="assets/scanning-tickets-and-results-1-device-label.png" width="576" alt="The Device label step that appears before check-in opens on a new device. The field holds the label Entrance tablet 1, and the buttons are Continue without label and Continue.">
</p>

- Test the camera or hardware scanner with an approved test ticket.
- Confirm whether the event requires a second confirmation before admission.

## 🪜 Steps

1. Open **Check-in**.
2. Choose how to scan:
   - **Use camera.** The desktop viewfinder is QR-sized and opens under the scan field. **Disable camera** turns it off, and so does the **×** in the viewfinder.
   - A hardware scanner.
   - The focused scan field. On a phone or tablet, tapping it opens the on-screen keyboard so you can type a name or email.
   - You can also paste or type a ticket token, URL, or agency QR and press Enter.

   A torch button appears next to the camera controls once the camera is on, on devices whose camera supports it. That is most phones' rear camera, but not laptops or iPhones. Use it to light up a ticket in dim venue lighting.
3. Point the camera at one QR code, or scan one ticket. Admitto plays a short beep (and vibration where the device supports it), with distinct tones for valid, already checked in, and invalid results.
4. Read the status, attendee name, and ticket type before acting.

<p align="center">
  <img src="assets/scanning-tickets-and-results-2-camera.png" width="896" alt="The Check-in screen with the camera on. The viewfinder shows a sample QR code, and a warning says This code is not valid for this event. Badge 2 marks the Disable camera button and the scan field, 3 the viewfinder and 4 the result.">
</p>

5. Confirm check-in when the screen shows **Ready to check in**.
6. Mark required items with **Mark issued** / **Mark returned** when the attendee card offers those actions (attest after the physical hand-over).
7. Open a row in **Recent scans** when you need to reopen that attendee's card.

## 🎉 Expected result

One of these results appears:

| What the screen shows | Meaning | Operator action |
|---|---|---|
| **Ready to check in** | The attendee was found and the event requires confirmation. | Confirm only after checking the person and ticket. |
| **Valid** | Check-in was recorded. | Continue with any item actions, then scan the next ticket. |
| **Already checked in** | The attendee is already admitted. | Do not record a second admission. Ask an Organisation Admin if correction is needed. |
| **Revoked** | The pass was revoked or cancelled. | Do not admit. Escalate to an Event Manager. |
| **Invalid ticket** | The code is not valid for this event. A warning says so. | Check the QR or use manual lookup when enabled. |

A code that you type or paste into the scan field is tried as a name or email when it is not a valid code, so an unknown code there ends with the warning **No attendees matched that search.**

<p align="center">
  <img src="assets/scanning-tickets-and-results-3-results.png" width="616" alt="Two results that stop the line. The first card says Already checked in, the second says Revoked and its item buttons are greyed out. Badge 4 marks the result of each card.">
</p>

## ⚖️ Important decisions

- A green result belongs only to the attendee shown on screen.
- Item buttons record a real hand-over or return; do not press them before the physical action.
- Do not create a replacement attendee or use another person's ticket to bypass a blocked result.

## 🔄 What changes after this action

A valid admission records the attendee, time, device, and method in the event history. Item actions update the attendee's event-item state.

## 🛠️ Common problems

- **The camera does not start:** check browser camera permission or use the hardware scanner.
- **The code is hard to read in low light:** tap the torch button next to the camera controls, if it appears. If it does not appear, that device's camera does not expose torch control to the browser - use the venue's lighting or a separate flashlight instead.
- **The scanner types but does not submit:** refocus the scan field and try one complete code.
- **The wrong event is open:** stop scanning and return to the event list.

## 🔗 Related pages

- [Operator Quick Start](27-Operator-Quick-Start)
- [Manual Lookup and Corrections](29-Manual-Lookup-and-Corrections)
- [Check-in Connection Problems](30-Check-in-Connection-Problems)
