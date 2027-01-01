# Sending Messages and Delivery

**Audience:** Event Managers · **Required role:** Administrator · **Feature status:** ✅ Available · **Last verified:** Admitto 0.6.4

## 🎯 What this page helps you do

Choose the intended recipients for a ticket or named template, count them before sending, and investigate delivery results.

## ✅ Before you start

Save and test the selected template. Review attendee pass status, email addresses, ticket types, and attendance values used by the recipient filter. Keep the Admitto **worker** running (`npm run worker` in development, or the compose `worker` service in deploy) so queued sends leave the queue.

## 🪜 Steps

1. Open **Communication**, then the **Email** tab, and pick the template in the **Template** picker. A selected-attendee send can also start from **Attendees**.
2. In **Send to**, choose who gets the email. Some choices add a field, for example **Ticket type**.
3. Select **Count recipients** and compare the count with your expectation. It reads, for example, "2 recipients matched".
4. If the count is wrong, cancel and correct the filter or attendee data.
5. Select **Send**. The send starts at once; there is no further confirmation.

<p align="center">
  <img src="assets/sending-tickets-and-delivery-1-send.png" width="896" alt="The Send to card on the Email tab with the option By ticket type chosen, the ticket type VIP selected and the result 2 recipients matched. Badge 2 marks the chosen option, 3 the Count recipients button and 5 the Send button.">
</p>

6. Watch **Sent**, **Failed**, and **Remaining** progress until the batch completes. If you spot a mistake mid-send (wrong template, a typo, the wrong audience), select **Stop** and confirm: attendees not yet emailed are skipped, but anyone already sent the message keeps it - a send in progress cannot be recalled. When the send ends, the card says **Send complete** or **Send stopped**, and **Send another** starts a new one.

<p align="center">
  <img src="assets/sending-tickets-and-delivery-2-progress.png" width="896" alt="A send in progress: Queued 2, sending in progress, with the tiles Sent 0, Failed 0 and Remaining 2, a progress line and the Stop button. Badge 6 marks the tiles and the Stop button.">
</p>

7. Open the **Delivery log** tab. Use **Filters** to narrow the log by status, purpose or template, or search by recipient name or email. A row's three-dot menu opens the sent message or the full delivery details for that attendee.

## 🎉 Expected result

The batch completes with a recorded status for every attempted delivery - including **Cancelled** for any recipient skipped by a Stop. The delivery log identifies initial sends and resends.

## ⚖️ Important decisions

| Recipient option | Meaning |
|---|---|
| All attendees | Every attendee in the event. Use carefully, because previous delivery does not exclude a person |
| Not yet emailed | Attendees without a queued or successful delivery for the selected template. For the ticket template, this means no active initial ticket delivery. Failed, bounced, rejected, or cancelled attempts do not count as successful delivery |
| By attendance status | Attendees whose current attendance status matches the selected status |
| By ticket type | Attendees whose stored ticket type matches the selected configured type |
| By wallet status | Attendees whose wallet pass matches the selected status, as last known (see below) |
| Specific attendees | Search by name or email and pick individual attendees one at a time, or check them directly in the **Attendees** list. Use this for a small, named group instead of a broad filter |

**The three wallet statuses.** They are the same three-way split as the **Registration state (last known)** card on Reports' Wallets tab.

- **Registered (last known):** registered on at least one wallet platform this event offers, as of the last check.
- **Previously registered (last known):** has real installation history, but is not registered on an offered platform any more. Either it was genuinely removed, or its platform has since been turned off in Wallet settings.
- **Never installed.**

**Specific attendees.** Like **All attendees**, previous delivery does not exclude anyone selected this way. An attendee who already has a ticket gets a resend, and an attendee who does not gets a first ticket, in the same action.

Custom-template bulk sends are recorded as resends. A recipient count is a dry run and sends nothing.

## 🔄 What changes after this action

Sending creates delivery records and can issue the attendee's ticket when needed. Later resends create new delivery records; they do not erase earlier results.

## 🛠️ Common problems

| Problem | What it means and what to do |
|---------|------------------------------|
| **The count is zero** | Verify the selected template, filter, and attendee data |
| **Ticket types fail to load** | The **Ticket type** field stays off and says so, with a **Retry** under it. Retry before sending, and do not fall back to all attendees by guesswork |
| **Some deliveries fail** | Open that row's **View delivery details** for the exact provider error, then review [Email Delivery Statuses](26-Email-Delivery-Statuses), correct the cause, and use the permitted resend |
| **The batch stays queued** | Ask a Superadmin to review mail configuration and logs |
| **You started a send by mistake** | Select **Stop** while the batch is still draining. Anyone not yet emailed is left as Cancelled and can be sent to again immediately. Anyone already emailed keeps that delivery, since it already left and cannot be undone |

## 🔗 Related pages

- [Email Templates](21-Email-Templates)
- [Email Delivery Statuses](26-Email-Delivery-Statuses)
- [Mail Delivery Administration](36-Mail-Delivery-Administration)
- [Sending Wallet Messages](25-Sending-Wallet-Messages)
