# Email Delivery Statuses

**Audience:** Event Managers and Superadmins · **Required role:** Administrator or Superadmin · **Feature status:** ✅ Available · **Last verified:** Admitto 0.6.4

The delivery log records the latest known state reported by Admitto and the configured mail transport.

| Status | Meaning | Usual action |
|---|---|---|
| Queued | The delivery row exists and is waiting to be processed. | Wait and refresh. Investigate if it remains queued unexpectedly. |
| Accepted | The mail provider accepted the message. This is not proof that the recipient opened or received it. | Usually no action. |
| Sent | The transport reported that the message was sent. | Usually no action. |
| Delivered | A later provider update confirmed delivery. | No action. |
| Failed | Sending failed. The record may indicate whether retry is possible. The background worker retries transient failures with backoff up to 8 attempts, then marks the row non-retryable. | Check the address, template, and mail configuration before retrying or using Resend. |
| Bounced | The receiving system returned the message (for example via bounce detection from a forwarded NDR for this event). | Confirm or correct the attendee address before resending. Open delivery details for the SMTP code and reason when available. |
| Rejected | The transport refused the message and it is not treated as retryable. | Correct the cause before attempting another send. |
| Cancelled | An Event Manager stopped a still-draining bulk send (see [Sending Messages and Delivery](24-Sending-Tickets-and-Delivery)) before this attendee's turn. Nothing went wrong; the recipient simply never received this send. | Treated the same as no delivery for filtering and resending - use **Not yet emailed**, or select the attendee directly, to send again. |

The **Status** column of the log uses five words: **Pending** for Queued, **Sent** for Accepted, Sent and Delivered, **Failed** for Failed and Rejected, **Bounced** and **Cancelled**. The **Status** filter under **Filters** lists all eight statuses on their own.

<p align="center">
  <img src="assets/email-delivery-statuses-1-log.png" width="896" alt="The first rows of the Delivery log tab. A warning under the tabs says 1 email bounced. The Status column reads Cancelled, Sent, Failed and Bounced.">
</p>

## Delivery purpose

- **Initial send** is the first ticket delivery claimed for an attendee and event.
- **Resend** is a later explicit delivery. Custom-template bulk sends are also recorded as resends.

Filters show recorded facts; they do not guarantee that a person read the email. Use the attendee detail and delivery log together when investigating.

## Investigating one delivery

Use a row's three-dot menu in the delivery log to look deeper at a single delivery without leaving the page.

<p align="center">
  <img src="assets/email-delivery-statuses-2-menu.png" width="896" alt="The three-dot menu of a Bounced row, with the actions View sent message, View delivery details, Resend and Dismiss bounce.">
</p>

| Action | What it does |
|--------|--------------|
| **View sent message** | Shows the actual subject and body generated for that attendee, including the real ticket link and QR code the recipient received |
| **View delivery details** | Shows the mail provider, message id and attempt count. A Failed, Bounced or Rejected delivery gets a red notice with the SMTP or transport error code and a plain-English explanation. An Accepted, Sent or Delivered one gets a matching green confirmation instead |
| **Resend** | Sends that same template again after you have corrected the cause. Appears only on a Bounced row |
| **Dismiss bounce** | Clears the row from the bounce count in the warning under the tabs without sending anything. Use it for cases already resolved another way (for example, the attendee confirmed the original message). Appears only on a Bounced row |

<p align="center">
  <img src="assets/email-delivery-statuses-3-details.png" width="730" alt="The Delivery details window of a Bounced delivery. A red notice gives the code 550/5.1.1 and says the mailbox does not exist.">
</p>

- Sibling sends and resends for the same attendee stay on Delivery history (attendee page) and the Communication delivery log, not inside the details popup.
- Both dialogs open at once with the recipient's name, and the details or the message follow in a moment. If they cannot be read, the dialog says so with a **Retry**.
- **Resend** and **Dismiss bounce** both grey out on that row once used, until you reload the page. On an archived event they are off from the start, like every action that changes or sends something.
- The row itself stays Bounced as a historical record, so check the attendee's newer deliveries before using **Resend** again.

A warning under the tabs counts the attendees whose latest email bounced, for example **1 email bounced**, and links to the delivery log. The count drops automatically once every bounced attendee has a newer non-bounced delivery, a dismissed bounce, or both.

**The delivery log**

- **Search** (recipient name or email) and the **Template** filter narrow the log alongside Status and Purpose.
- **Export log** downloads the current filtered view as CSV.
- The log refreshes itself every couple of seconds while **Live** is on. Select it to switch to **Paused**.
- If the log cannot be read, the tab says so with a **Retry**. While it is Live, it also comes back by itself once the server answers again.
- When it is the next page that cannot be read, the page buttons stay under the message, so **Previous** takes you back.

## 🔗 Related pages

- [Sending Messages and Delivery](24-Sending-Tickets-and-Delivery)
- [Mail Delivery Administration](36-Mail-Delivery-Administration)
