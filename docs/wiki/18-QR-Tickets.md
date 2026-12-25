# QR Tickets

**Audience:** Event Managers · **Required role:** Administrator · **Feature status:** ✅ Available · **Last verified:** Admitto 0.5.0

## 🎯 What this page helps you do

Prepare and test the browser ticket and QR code used at check-in.

## ✅ Before you start

Prepare a synthetic attendee with an active pass. Save and test the ticket email template, including `ticket_url` and `qr_image_url`.

> [!WARNING]
> Treat ticket links and QR codes as access credentials. Do not publish them in documentation, screenshots, issues, or test files.

## 🪜 Steps

1. Open **Communication**. On the **Email** tab, choose the ticket template in **Template**.
2. Check the preview. It must show the **View your ticket** button and the QR image. In the preview the QR image is a grey placeholder marked "Sample QR preview only"; the real code is in the message you send.

<p align="center"><img src="assets/qr-tickets-1-preview.png" width="896" alt="The Email tab of Communication with the ticket email template chosen and its preview. Badge 1 marks the Template field, and badge 2 marks the View your ticket button and the grey QR placeholder."></p>

3. Open the **Templates** tab, select the ticket template and use **Send test** to send it to an approved test address.
4. Send the ticket to the synthetic attendee. On the **Email** tab, choose **Specific attendees** under **Send to** and pick the attendee. Select **Count recipients** to check, then **Send**. You can also open the attendee and use **More actions**, then **Resend ticket**.
5. Open **View your ticket** from the received message.
6. Confirm that the browser ticket shows the correct event and attendee information. Then check what applies to your event:
   - **Logo:** when a logo is configured for the event or organisation, the ticket shows that logo instead of the generic Admitto wordmark.
   - **Location:** when the event has a saved location, check the address, the directions and accessibility notes, and the map links. A saved map pin adds the map image.
   - **Weather:** when weather is enabled and the pin exists, the ticket also shows the forecast for the event day, in Celsius and Fahrenheit together (for example `18°C (64°F)`). While the day is still outside the provider horizon, it shows "Forecast available N days before the event".
<p align="center"><img src="assets/qr-tickets-2-ticket.png" width="536" alt="The browser ticket of a guest with the event name, date, time and place, the guest's name and the QR code. The QR code is a sample, not a working ticket. Badge 6 marks the event and guest details, and badge 7 marks the QR code."></p>

7. Scan its QR code in the correct test event.
8. Confirm the expected check-in result, then correct the synthetic check-in if needed.

## 🎉 Expected result

The email opens a valid browser ticket, the QR image renders clearly, and the code resolves only in the intended event workflow.

## ⚖️ Important decisions

- A ticket is event-specific and belongs to one attendee.
- Active and Confirmed passes can be admitted. Cancelled and Revoked passes cannot.
- A repeated valid scan returns an already-checked-in result instead of recording a second admission.
- The browser ticket's **Add to Apple Wallet** and **Add to Google Wallet** badges create a wallet pass on demand the first time an attendee taps one. Later taps reopen the same pass.
  - The badges disappear from the ticket page once the event is over or archived, and for an attendee whose wallet pass is no longer valid (voided, expired, or removed by an admin). An older link to a wallet badge then simply returns to the ticket, without an error message.
  - If the wallet provider cannot be reached, the ticket reloads with a message asking the attendee to try again.
  - The QR code stays the source of truth for check-in either way.

## 🔄 What changes after this action

An attendee ticket may be issued when the delivery is prepared. Sending or resending creates delivery records; scanning a valid code records check-in separately.

## 🛠️ Common problems

| Problem | What it means and what to do |
|---------|------------------------------|
| **The QR image is missing** | Insert `qr_image_url` with the image button and preview again |
| **The ticket link is invalid** | The browser shows a branded Admitto page with **404** and **Not found** (the same page as other unknown public URLs, not a bare HTML error). Use the latest delivery and ask an Event Manager to review the attendee and template |
| **The code is invalid at check-in** | Confirm the selected event and the on-screen result |
| **The ticket is revoked or cancelled** | Opening the public ticket link shows the event card with a notice that the ticket is no longer valid (no QR code). Review [Pass Statuses](19-Pass-Statuses). Do not create a replacement attendee |

## 🔗 Related pages

- [Email Templates](21-Email-Templates)
- [Sending Messages and Delivery](24-Sending-Tickets-and-Delivery)
- [Pass Statuses](19-Pass-Statuses)
- [Scanning Tickets and Results](28-Scanning-Tickets-and-Results)
