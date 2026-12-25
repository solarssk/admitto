# Email Templates

**Audience:** Event Managers · **Required role:** Administrator · **Feature status:** ✅ Available · **Last verified:** Admitto 0.7.4

## 🎯 What this page helps you do

Prepare, preview, save, and test the message sent to attendees, and the four emails a guest gets when they register through the event's form.

## ✅ Before you start

Confirm the event title, date, timezone, location, attendee data, and effective mail transport. Keep the default ticket template available for ticket delivery.

## 🪜 Steps

1. Open **Communication**, then the **Templates** tab.
2. Pick the ticket template or another named template in the picker at the top. To start a blank template of your own, select **New template**, give it a short label and select **Create**.
3. Edit the **Subject**.
4. Write the body in **Visual**, the view the card opens in. Type the text. The toolbar makes a title, a small text, bold, italic, a link, a bulleted list and centred text, and adds a button, an image or a divider.
   - A selected block shows its kind and has a gear for its settings (the label and link of a button, the picture and its description for an image), arrows to move it and a bin to delete it. The blocks slide into their new places.
   - The tiles under **Add a block** add a text, a button, an image or a divider.
   - For a layout Visual cannot make, switch to **MJML** at the top of the card; see [Advanced Email Templates](22-Advanced-Email-Templates).
5. Select **Insert variable**, the button at the right end of the row above the body, search or scroll, and pick a chip. The chips are grouped as Attendee, Event, Ticket & QR, Wallet, and Branding, plus an Images group when the event has extra named images.
   - A chip goes where you worked last: the Subject, a text field of a button or image block, the address of a link, or the body text.
   - In the body text, an Image chip adds an image block and a Wallet chip adds a wallet badge button. Anywhere else a chip adds only its `{{name}}` token, so click in the body text first to add an image or a badge.
6. Check the **Preview** beside the editor. It follows what you type. When the template has an error, a message appears under the editor, and the preview says it is not updated and shows the last version that worked. Resolve every message before you save.

<p align="center">
  <img src="assets/email-templates-1-editor.png" width="896" alt="The Templates tab with the Welcome pack template open in the Visual view, next to its preview. Badge 2 marks the template picker, 3 the Subject, 4 the toolbar, 5 the Insert variable button and 6 the preview.">
</p>

7. Select **Save**. An asterisk (`*`) on the **Templates** tab and on the button marks changes that are not saved yet. The button reads **Saved** once everything is saved. The first save of the built-in **Ticket email** asks you to confirm with **Continue**, and the event then has a ticket email of its own.
8. In **Send test**, enter a test address such as `docs.test@example.com` and select **Send test**.

<p align="center">
  <img src="assets/email-templates-2-save.png" width="896" alt="The Save button, which shows an asterisk while changes are not saved, and the Send test card with a test address filled in. Badge 7 marks the Save button and 8 the Send test button.">
</p>

9. Check the message in a normal email client, including event details and responsive layout.
   - The ticket button and QR image in a test message are placeholders. The button goes nowhere, and the QR is a sample picture.
   - So use the test to check layout only. The real link and QR appear in a message sent to an attendee.

## 🎉 Expected result

The saved template previews without errors. The test message shows your layout and event details with a placeholder ticket button and QR image (they are not live); for another named template, it reflects whatever content and links you built into it.

## ⚖️ Important decisions

- **Visual** and **MJML** are two views of the same source. Switching between them changes nothing in the template and asks for no confirmation.
- A template opens in Visual only when Visual can write it back exactly as it is. Otherwise it opens as MJML, and a note says why, for example that it holds an element Visual has no block for. Nothing is lost: the MJML stays as it was typed, and going to MJML and back changes nothing. While Visual cannot show the template, its button is off and a tooltip gives the reason.
- In Visual a variable is a pill in the text. Pasted text is plain text, without the fonts and colours it came with.
- Required variables are marked by the editor. Only the ticket template requires valid ticket and QR URLs; other named templates do not.
- Image and Wallet chips insert ready-to-use markup, an image element or a wallet badge button linking to the placeholder, when you worked in the body text last. Anywhere else they add a bare token, which does not display a picture or a button by itself.
- Select the pencil icon next to the template picker to rename the template, change its icon, or edit its description. This does not change the subject or body.
- Preview uses safe sample values. A template test validates rendering and mail delivery but does not send to attendees.
- Preview has a desktop/phone switch for the width and a sun/moon switch to check how the message looks in a light or dark email client. Dark is a simulated rendering. It is not a guarantee of how any specific real email app's own dark mode will render the message. Different apps can render dark mode differently from this preview and from each other.

## 🔄 What changes after this action

Saving changes the source used for later previews, tests, initial sends, and resends for this event. Messages already sent are unchanged.

Saving or reverting a registration email changes every one of its emails that is not sent yet. Emails already sent are unchanged.

## Registration emails

A guest who registers through the event's form gets up to six emails of their own, besides the ticket. They are at the end of the template picker, under your own templates. Each one runs on the built-in English text until you save your own.

<p align="center">
  <img src="assets/email-templates-3-picker.png" width="896" alt="The template picker open on the Templates tab. It lists the ticket email, the template Welcome pack and then the registration emails, each with a short description.">
</p>

A guest gets these emails only when registration is turned on for the event. See [Registration Access](14-Registration-Access).

| Email | Sent when |
|-------|-----------|
| Registration: confirm email | The guest has to confirm their email address first. The link in it works for 24 hours |
| Registration: received | The registration waits for your decision, and the guest did not have to confirm the address first |
| Registration: waiting list | The event is full and the registration goes on the waiting list |
| Registration: declined | You decline a registration and choose to let the guest know |
| Registration: accepted | The guest is accepted and the event sends the ticket later (the switch **Send the ticket with the acceptance** is off). The ticket email follows when you send it |
| Registration: already registered | Someone sends the form again with an address that is registered already, and the registration waits for your decision, is on the waiting list or was accepted |

**What the guest does with the confirmation link**

- Opening the link shows a page with a button, **Confirm my address**. Nothing is confirmed until the guest selects it. Mail security scanners open the links in a message too, and this keeps them from confirming for the guest.
- After the button, the guest sees where the registration stands: registered, waiting for your decision, or on the waiting list. When the event sends the ticket later, the registered page says that the ticket comes closer to the event. A second click shows "Your address is already confirmed" and sends no second email.
- The link works for 24 hours after the guest sent the form. After that, the guest sees "This link has expired" and a button to register again.
- A guest who sends the form again with the same address while the link still works gets the same link in a new email. This happens at most once in 10 minutes. An address also gets at most 3 emails of this kind in 24 hours, across all events.
- When the address is registered already, the page says the same as for a new address, and the owner of the address gets the short email *Registration: already registered*.
  - Anyone can send the form with any address, so the email names no status and holds no ticket, link or name from the new form.
  - It follows the same limits as the link above, and it waits while an earlier email to the guest is queued or failed, so it never hides a failure that you can still send again.
  - A declined guest, a guest whose ticket was revoked and an address that only an imported attendee holds get nothing.
- The link keeps working while registration is on for the event. It stops when you turn registration off, archive the event, or the event is over.

**Change one**

1. Open **Communication**, then the **Templates** tab, and pick the email. The badge reads **Default template** while it runs on the built-in text.
2. Edit the subject and the body as for any other template. The chips for the confirmation link and for the contact are in their own groups, **Confirmation** and **Contact**.
3. Select **Save**, then **Continue**. The email now has a text of its own for this event, and the badge reads **Last edited**.
4. In **Send test**, enter a test address such as `docs.test@example.com` and select **Send test**. The button in a test email goes nowhere.

**Go back to the built-in text**

1. Pick the email and select **Revert to default**.
2. Confirm. Your saved text is discarded, unsaved changes included, and the event uses the default text again.

What is different from your other templates:

- You cannot send them to attendees. They are not offered on the **Email** tab, and a bulk send of one is refused.
- The registration emails are not listed in the **Delivery log**. The revoked ticket email is, because it goes to an attendee.
- Their name, icon and description are fixed, so the pencil next to the picker is off.
- The confirmation email must keep `{{confirm_url}}`. No registration email can use the ticket, QR, Wallet or ticket type variables. The editor flags them. See [Template Variables](23-Template-Variables).
- A guest's name stays empty until the guest has confirmed the address or you have decided about the registration, so it is always empty in the confirmation email. Write a greeting that reads well without a name, as the built-in emails do ("Hello,").
- Preview and **Send test** show your event's own contact in `{{contact_line}}`, or nothing when the event has no contact.

## Revoked ticket email

When you revoke a pass, you can tick **Tell the guest by email**. The guest then gets the email **Ticket: revoked**: "Your ticket for the event was cancelled", with the contact of the event. It is at the end of the template picker too, and you edit it like a registration email. The box is off every time the dialog opens, so a guest is told only when you choose to.

- It works for every attendee, also one you imported or added by hand.
- It names no one and has no ticket link, because the pass no longer works. The editor refuses the guest's name in it.
- An erased attendee gets nothing. When the event's mail is not set up, the pass is still revoked and a message says that the email could not be queued.
- Restoring a pass sends no email.
- You find it in the guest's **Delivery history** and in the **Delivery log** like any other email. Once it left, it cannot be recalled.

## 🛠️ Common problems

| Problem | What it means and what to do |
|---------|------------------------------|
| **MJML validation failed** | Read the listed errors and use [Advanced Email Templates](22-Advanced-Email-Templates) |
| **A variable is rejected** | Use an exact variable offered by the editor. A registration email cannot use the ticket, QR, Wallet or ticket type variables, and only the confirmation email can use `{{confirm_url}}` |
| **A registration email is not on the Email tab** | That is by design. A registration email answers one guest's registration and is never sent in bulk. Edit it on the **Templates** tab |
| **The QR does not render** | Insert `qr_image_url` with the image chip and preview again |
| **The Wallet badge does not open a pass when tested** | That is expected. Preview and Send test always show a placeholder link, by design, no matter how this event's Wallet is configured. Only a real message sent to an attendee uses the actual link. See [Template Variables](23-Template-Variables) |
| **Test send fails** | Check template validation first, then ask a Superadmin to review the effective mail transport |

**Communication shows grey cards, says "Taking longer than usual", or "Could not load template"**

The event's templates are being read from the server.

- The title and the tabs stay on screen, and the open tab shows grey cards of its own shape.
- If the read fails, or when 30 seconds have passed without an answer, it shows an error with a **Retry** button. The button stays on screen, busy, until the answer is in.
- An event you have no access to says so, in its own words.
- **Save** and **Send test** show a spinner on the button while they work.

## 🔗 Related pages

- [Advanced: Editing MJML](22-Advanced-Email-Templates)
- [Template Variables](23-Template-Variables)
- [Sending Messages and Delivery](24-Sending-Tickets-and-Delivery)
