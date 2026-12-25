# Pass Statuses

**Audience:** Event Managers and Check-in Operators · **Required role:** Administrator for changes; Operator for check-in results · **Feature status:** ✅ Available · **Last verified:** Admitto 0.5.1

Pass status controls whether an attendee may use the event ticket. It is separate from attendance confirmation, email delivery, and check-in state.

```mermaid
flowchart TD
    attendee[Attendee record] --> pass[Pass status]
    attendee --> attendance[Attendance confirmation]
    attendee --> delivery[Email delivery status]
    attendee --> checkin[Check-in status]
    pass --> admission[Admission allowed or blocked]
```

Pass status controls whether the ticket is eligible for admission. Attendance confirmation and email delivery do not change that eligibility. Check-in status records whether admission has already taken place.

| Displayed status | Meaning | Check-in |
|---|---|---|
| Active | The attendee has a normal registered pass. | Allowed. |
| Confirmed | The attendee has a confirmed pass. | Allowed. |
| Cancelled | The attendee's pass is cancelled. | Blocked. |
| Revoked | An Event Manager revoked the pass. | Blocked until restored. |

## Revoke or restore a pass

1. Open the attendee detail page.
2. Open **More actions**.
3. Select **Revoke pass**, or **Restore pass** when the pass is revoked.

<p align="center"><img src="assets/pass-statuses-1-menu.png" width="896" alt="An attendee page with the More actions menu open. Badge 1 marks the attendee's name, badge 2 marks the More actions button, and badge 3 marks Revoke pass."></p>

4. Read the confirmation. When you revoke, tick **Tell the guest by email** if the guest should know. It is off by default. See [Revoked ticket email](21-Email-Templates#revoked-ticket-email).
5. Select **Revoke**, or **Restore** when you restore a pass, to complete the action.

<p align="center"><img src="assets/pass-statuses-2-revoke.png" width="496" alt="The Revoke pass window with Tell the guest by email ticked. Badge 4 marks the tick, and badge 5 marks the Revoke button."></p>

6. Check that the **Pass** tile at the top of the page shows the new status before you send or scan the ticket.

<p align="center"><img src="assets/pass-statuses-3-revoked.png" width="896" alt="The same attendee page after the pass was revoked. Badge 6 marks the Pass tile, which now reads Revoked. Badge 3 marks Restore pass, which replaces Revoke pass in the More actions menu."></p>

Restoring a pass can be blocked by event capacity. A Superadmin can use the displayed capacity override only for an authorised exception.

A guest who opens the ticket link of a revoked pass sees "Ticket revoked" and no QR code.

<p align="center"><img src="assets/pass-statuses-4-guest.png" width="536" alt="The browser ticket of a guest whose pass was revoked. It shows the event details and a red notice, Ticket revoked, and no QR code."></p>

## Important distinctions

- Revoking a pass blocks admission; it is not the same as revoking an earlier check-in.
- Restoring a pass does not automatically check the attendee in again.
- When the event has Wallet configured, revoking a pass also voids the attendee's wallet pass automatically, and restoring the pass restores the wallet pass the same way, unless the event is already over (a wallet pass is never made valid again after the event).
- Attendance confirmation describes the attendee's response and does not replace pass status.
- Delivery status describes a message attempt and does not prove that the pass is active.

## 🔗 Related pages

- [Managing Attendees](08-Managing-Attendees)
- [QR Tickets](18-QR-Tickets)
- [Scanning Tickets and Results](28-Scanning-Tickets-and-Results)
- [Manual Lookup and Corrections](29-Manual-Lookup-and-Corrections)
