# Advanced Email Templates

**Audience:** Technical Event Managers · **Required role:** Administrator · **Feature status:** ✅ Available · **Last verified:** Admitto 0.6.8

## 🎯 What this page helps you do

Edit the source of an event email when the standard template needs a controlled layout change.

## ✅ Before you start

- Save a copy of the current source outside the editor if you may need to restore it.
- Read [Template Variables](23-Template-Variables) before changing ticket or image placeholders.

## 🪜 Steps

1. Open **Communication**, then the **Templates** tab, and select the template. Switch the card to **MJML** with the switch at the top of its header.
2. Edit one section at a time. The body is MJML (tags such as `<mj-section>` and `<mj-text>`); put your own HTML only inside `<mj-text>` or `<mj-raw>`.
3. Insert placeholders with **Insert variable**, the button above the editor (its search box narrows the list), or type `{{` directly in the body for an autocomplete list of this template's own placeholders. In the body, Image and Wallet chips insert ready-to-use markup (an image or an Add to Wallet badge button), not plain text. In the Subject a chip adds only its `{{name}}` token.
4. Check the **Preview** beside the editor and resolve every validation message. An unrecognized `{{placeholder}}` is also underlined directly in the editor as you type, so you do not have to read the preview to find it.
5. Save the template, then use **Send test** to send it to a test address.

<p align="center">
  <img src="assets/advanced-email-templates-1-mjml.png" width="896" alt="The Templates tab in the MJML view. Badge 1 marks the Visual and MJML switch, 2 the MJML source with an unknown placeholder underlined, 3 the Insert variable button, 4 the error message under the editor and 5 the Save button. The preview says it is not updated.">
</p>

## 🎉 Expected result

The preview renders without validation errors, required ticket values are present, and the test message has the intended layout in a normal email client.

## ⚖️ Important decisions

- Templates are written in MJML only. A template that was saved as HTML in an earlier version keeps its text, wrapped in `<mj-raw>`. The update itself changes no email. Saving the template compiles the wrapped text; after that, later sends and registration emails not sent yet use it, while a ticket email already queued keeps the text it was queued with.
- MJML is compiled before sending. Invalid nesting, such as an image inside `<mj-text>`, can fail validation.
- `ticket_url` and `qr_image_url` are required for a usable ticket message.
- Unknown or malformed `{{placeholders}}` are rejected. Do not invent variable names.
- Wallet chips insert a ready-to-use badge button. In Preview and Send test the link is always a placeholder, by design, since both use fixed sample data instead of this event's real configuration. In a real attendee message, the link resolves once Wallet is turned on and configured for this event.
- **Dark preview.** Preview's sun/moon switch checks the message against `@media (prefers-color-scheme: dark)` CSS:
  - If the body's own dark rules set real colours (background, text, or border), Preview trusts and shows those colours as authored.
  - If the body has no dark-mode CSS at all, or only uses it for something cosmetic (for example swapping a logo image), Preview instead simulates a plausible dark rendering, so there is still something useful to check.
  - Either way, this is Admitto's own simulation, not a specific email client's real dark-mode rendering. Apple Mail, Gmail, and Outlook can each render dark mode differently from Preview and from each other.

<details>
<summary>Example MJML ticket section</summary>

Use the editor buttons to insert the variables in the correct place. This small example keeps the ticket link and QR image separate from ordinary text.

```mjml
<mj-section>
  <mj-column>
    <mj-text>Hello {{first_name}}</mj-text>
    <mj-button href="{{ticket_url}}">View your ticket</mj-button>
    <mj-image src="{{qr_image_url}}" alt="Ticket QR code" />
  </mj-column>
</mj-section>
```

The surrounding template must still be valid MJML. Preview and send a test after every source change.

</details>

## 🔄 What changes after this action

Saving replaces the event template source used by later previews, tests, initial sends, and resends. It does not change messages that were already sent.

## 🛠️ Common problems

| Problem | What it means and what to do |
|---------|------------------------------|
| **The preview is blank or incomplete** | Confirm that the body is valid MJML: it starts with `<mjml>` and has an `<mj-body>` |
| **A required placeholder is missing** | Insert it with the editor button and preview again |
| **An image shows as text** | Use the image placeholder button instead of typing the token as plain text |
| **A wallet badge appears in preview but has no working link** | That is expected. Preview always shows a placeholder wallet link, by design, regardless of this event's configuration. Send a real message to an attendee to see the actual link |
| **The test succeeds but looks different in one client** | Simplify the layout and test again. Email clients support different subsets of HTML |
| **Dark preview does not match a real email app's dark mode** | Expected. Preview's dark rendering is Admitto's own simulation, not that specific app's real behaviour. Add `@media (prefers-color-scheme: dark)` CSS with your own background, text and border colours to the body, for a rendering that Preview trusts as authored instead of simulating |

## 🔗 Related pages

- [Email Templates](21-Email-Templates)
- [Template Variables](23-Template-Variables)
- [Sending Messages and Delivery](24-Sending-Tickets-and-Delivery)
