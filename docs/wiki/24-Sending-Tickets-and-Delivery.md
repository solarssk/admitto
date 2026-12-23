# Sending Messages and Delivery

**Audience:** Event Managers · **Required role:** Administrator · **Feature status:** ✅ Available · **Last verified:** Admitto 0.6.4

## 🎯 What this page helps you do

Choose the intended recipients for a ticket or named template, count them before sending, and investigate delivery results.

## ✅ Before you start

Save and test the selected template. Review attendee pass status, email addresses, ticket types, and attendance values used by the recipient filter. Keep the Admitto **worker** running (`npm run worker` in development, or the compose `worker` service in deploy) so queued sends leave the queue.

## 🪜 Steps

1. Open **Communication**, then the **Send** tab, and select the template. A selected-attendee send can also start from **Attendees**.
2. Choose a recipient filter.
3. Select **Count recipients** and compare the count with your expectation.
4. If the count is wrong, cancel and correct the filter or attendee data.
5. Select **Send**.
6. Watch **Sent**, **Failed**, and **Remaining** progress until the batch completes. If you spot a mistake mid-send (wrong template, a typo, the wrong audience), select **Stop** and confirm: attendees not yet emailed are skipped, but anyone already sent the message keeps it - a send in progress cannot be recalled.
7. Open the delivery log; filter by status, purpose, or template, or search by recipient name or email. Use a row's **…** menu to view the sent message or the full delivery details for that attendee.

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
