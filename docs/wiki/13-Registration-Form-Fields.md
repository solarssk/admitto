# Registration Form Fields

**Audience:** Event Managers · **Required role:** Administrator · **Feature status:** ✅ Available · **Last verified:** Admitto 0.8.0

## 🎯 What this page helps you do

Know what a guest sees and can enter for each kind of question on the registration form, and how the rules of a field show up there. The questions on the form are the custom attendee fields of the event that are switched on for the form.

The form opens for an event only when registration is turned on for it, with the **Registration** switch on its **Registration** page. Until then, every address answers "not found". See [Registration Access](14-Registration-Access).

## ✅ Before you start

- Create the fields on the **Fields** tab of the event's **Registration** page, and switch **On the form** on for each question a guest should answer. See [Custom Attendee Fields](11-Custom-Attendee-Fields).
- First name, last name and email are always asked. Company and department are asked only when you switch on **Ask for the company** or **Ask for the department** in the **Form** card, on the **Registration** tab of **Event settings**.
- When the event takes a companion, the form also asks for the companion's name and for your questions about a companion. See [A guest's companion](#a-guests-companion).
- The limits and the format rules of every type are in the [Validation Reference](43-Validation-Reference). This page shows what a guest meets.

## What a guest sees

<p align="center">
  <img src="assets/registration-form-fields-1-form.png" width="600" alt="The registration form of an event, filled in with an invented guest: the name, email and company boxes, a list, a date and a time box, a tick box with a question that waits for it open under it, and a long text box.">
</p>

| Type | What the guest gets | What the guest can enter |
|---|---|---|
| Text | A one-line box. A list of suggestions opens under it when the field has some | A short answer, up to 100 characters |
| Long text | A box four lines tall that can be pulled taller | Up to 1000 characters, with line breaks |
| Date | A text box with a calendar icon at its left, inside the box | One day |
| Date and time | A date box and a time box side by side, each with its icon (a calendar, a clock) at its left inside the box | One day and a time on the clock |
| Phone | A one-line box that opens the number keypad on a phone, with a button with a flag and a country code, and a list of countries, beside it | 3 to 15 digits, with an optional `+` at the start |
| Single choice | A button that opens a list, with a search box past six options, as in the admin | One of your options |
| Yes / No | A tick box. A required one is a list of Yes and No instead, drawn like a single choice | Yes or No |

- The label is the question, so write it as a question. A star marks a required one.
- A guest cannot send the form until every required question is answered. A box that holds only spaces or empty lines counts as empty.
- The line under **Email** says "We send a confirmation link to this address." when **Confirm email addresses** is on, and "We send our messages to this address." when it is off. See [Registration Access](14-Registration-Access).
- Under the date and the place, a row of an icon and a few words says what happens after sending: "Ticket by email once the organisers approve", "Ticket by email after you confirm your address" or "Ticket by email right after you register". It is not a notice: the form shows a notice only for a problem.
- The foot of the form says "Questions? Contact ..." with the first key contact of the event that has an email address, or else the support contact of the organisation. When neither exists, this default sentence is left out. A Superadmin can write another text and hide "Powered by Admitto" under **Organisation settings → Branding**. See [Organisation Settings](34-Organisation-Settings#branding).
- The Administrator of an event can write its own foot for that event, on the **Registration** tab of **Event settings**. A text written by hand is shown as written, and left out only when it is empty or a variable it uses has no value.

## Icons

A question can carry an icon. The organiser picks it from a fixed list (see the [Validation Reference](43-Validation-Reference)). Where it shows depends on the control:

| Question | Where the icon shows |
|---|---|
| Yes / No as a tick box | After the box, before the words |
| Text, Date, Date and time and Phone | Inside the box, on the left |
| Single choice, Long text and a required Yes / No | Nowhere. These controls have no place for one |

A tick box with no icon is the box and its words. When some tick boxes in a block have an icon, the words of the others line up with theirs. A ticked box is highlighted, and so is its icon.

## Questions that wait for another answer

A question can be asked only after another answer is given. For example, "Car registration number" can wait for the tick box "I will arrive by car".

What a guest sees:

1. The question is not on the page at first. It opens in a panel right under the tick box or the list it waits for: when the box is ticked, or when the guest picks the option the organiser named.
2. Every question that waits for one answer sits in that panel, in the order of the fields. Under a list, each question appears for its own option.
3. A question that is not shown is not required. Nothing the guest typed in it is sent.
4. A guest who clears the answer and gives it again finds what they had typed.

Admitto decides this on its own side too. If a changed form sends an answer for a question that is not shown, the answer is ignored and the guest sees no error.

A question that waits for a question that is not on the form is never shown. It is never required either, so it does not keep the form from opening.

## Suggestions

A Text question can have a list of suggestions, for example the usual dietary needs. What a guest sees:

- The list opens under the box when the guest taps it or comes to it, with every suggestion. Typing keeps the suggestions that contain the typed text, in any letter case, and marks the match in bold.
- The last row, `Use "..." as written`, offers the text as it was typed. It is not there when the typed text is a suggestion already.
- The keys work as in any list: the arrows move, Enter picks the highlighted row, Escape closes the list, Tab moves on to the next field.
- The list only helps. A guest can write any text, and Admitto never checks an answer against the list.
- A guest who picks a suggestion sends it exactly as written in the list. Any other text is sent as typed, like the answer to any Text question.

## The hint under a box

The line under a box can hold three things, in this order:

1. Your description of the field.
2. What the rules of the field ask.
3. For a date and time, the time zone.

Rules apply to **Text**, **Long text** and **Phone** fields. This is how they read on the form:

| Rule | What the guest reads |
|---|---|
| Minimum and maximum length | `3 to 6 characters.`, `Exactly 6 characters.`, `At least 20 characters.` or `Up to 500 characters.` |
| Digits only | `Digits only.`, or `3 to 6 digits.` when there is a length. On a phone, the number keypad opens |
| Example | `For example: 1234` |

The rules on the form are hints. The form does not stop a guest from sending because of a rule. Admitto checks every answer when it arrives, and the guest sees a message under the box that did not pass.

## Boxes for phone, date and time

Every form draws its own boxes for these questions, in the style of Admitto, and there is nothing to switch on. If the guest's browser does not run the page's script, the browser's own boxes work instead.

- A phone question shows the button of a country beside the number. The guest opens the list, searches by the name or the code of a country, and picks one with the mouse, a tap or the keys. The guest can also type the number with a `+` and the country code. The answer is saved as the code and the digits, for example `+48500100200`.
- A date question shows a text box with a calendar icon at its left. The icon, or the Down key in the box, opens the calendar under the box, and the calendar floats over the form. The guest picks a day, or types it as `2026-11-04` or as day, month and year in the order of their browser, for example `04.11.2026`.
  - The calendar has the month, the days, and buttons for the previous and the next month, for today and for clearing the date (not offered for a required question).
  - The keys work as in any calendar: the arrows move by a day and a week, Home and End go to the start and the end of the week, Page Up and Page Down by a month, and with Shift by a year.
- A date and time question shows the date box and, beside it, a time box with a clock icon at its left that opens the lists of hours and minutes. On a phone the two boxes are one under the other.
  - The minutes are offered a quarter of an hour apart (00, 15, 30, 45). The list shows AM and PM where the guest's region uses a 12-hour clock.
  - A guest can still type any time, for example `18:07`, `1800` or `6:30 PM`, and it is kept as typed.

<p align="center">
  <img src="assets/registration-form-fields-3-calendar.png" width="600" alt="A date question with its calendar open under the box: the month, the days, the buttons for the previous and the next month, and Clear and Today.">
</p>

A phone question with a digits-only rule or a length rule keeps the browser's box, because a country code would break the rule. A date or a date and time question has no such rule, so it always gets the boxes.

The guest's browser decides the order of day, month and year, the first day of the week and the 12 or 24-hour clock, as the browser's own boxes do. The names of the months and days are in English, like the rest of the form.

## Date and time

A guest's time is read as the clock at the event, in the time zone saved for the event. A date is saved as `2026-11-04` and a date and time as `2026-11-04T18:30`. Admitto saves no time zone with the answer.

The hint says so, in one sentence after your own hint text: `Use the event's local time (Warsaw).` It names the place of the time zone (`Los Angeles` for America/Los_Angeles) and never the technical name. When the event has no time zone saved, the hint names UTC.

The form does not send a date or a time that is only half filled. The guest sees `Enter a valid date.` or `Enter a valid date and time.` under the box, also when the question is optional.

## What the guest reads when an answer is not accepted

For a long text, a date, a date and time and a phone number, the form uses its own sentences. They never repeat what the guest typed.

| Under | Message |
|---|---|
| A required long text, left empty | `Answer this question.` |
| A required date, left empty | `Enter a date.` |
| A required date and time, left empty | `Enter a date and time.` |
| A required phone number, left empty | `Enter a phone number.` |
| A long text that was refused | `Check your answer. Use up to 1000 characters.` When the field has a length rule, the rule replaces the limit, for example `Use 20 to 500 characters.` |
| A phone number that was refused | `Enter a valid phone number.` When the field has a length rule, the rule follows, for example `Use 3 to 6 digits.` |
| A date or a date and time that was refused | `Enter a valid date.` or `Enter a valid date and time.` |

What the guest typed stays in the form, so the guest can correct it.

## A guest's companion

<p align="center">
  <img src="assets/registration-form-fields-2-form-end.png" width="600" alt="The end of the registration form: a phone box with a country button, a date box, a list, the Your guest part with I am bringing a guest ticked and its panel open, the event terms and the Send registration button.">
</p>

When the event takes a companion, the form has one more part after the questions, called **Your guest**. A guest who ticks **I am bringing a guest** opens a panel with:

| What | What the guest can enter |
|---|---|
| Full name | One box, required once the guest brings someone. Up to 100 characters, with no link and no email address |
| Your questions about a companion | The questions of the event that are about the companion and are on the form. They look and work like the guest's own questions, in the order of the fields |

- An event takes one companion at most.
- The companion takes a place of their own, so a guest with a companion needs two places. When only one is free, the registration goes on the waiting list. When the event has no waiting list, the guest is told that the event is full. A guest who comes alone is not affected.
- The panel stays closed until the guest ticks the row. What is closed is not checked and not sent. A guest who unticks the row sends no companion, and what they typed stays in the boxes in case they tick it again.
- A question about the companion can wait for another answer about the same companion. A question about the guest cannot wait for a question about the companion, and the other way round.
- What the guest typed about the companion is kept in the registration, and with the attendee once the guest is accepted. It is deleted with them. An Administrator can correct it or remove the companion on the attendee's page (see [Managing Attendees](08-Managing-Attendees#correct-or-remove-a-guests-companion)).

What the guest reads when something about the companion is not accepted:

| Under | Message |
|---|---|
| The name, when empty | `Enter your guest's full name.` |
| The name, when refused | `Enter your guest's full name, up to 100 characters and without links.` |
| A question about the companion | The same sentences as for a question about the guest |
| The row **I am bringing a guest** | `This event does not take that many guests.` |

## When a guest sends the form

The guest sees `Check your inbox` with the address they typed. The page says the same whether the address is new or already registered, so nobody can use the form to find out who is on the list. A second form for an address that is registered changes nothing: the answers already saved are not replaced. The owner of that address may get a short email that says so ([Registration emails](21-Email-Templates#registration-emails)).

Under the heading, the page says what the message is for. With **Confirm email addresses** on, it says to open the link in the message and that the link works for 24 hours. With it off, it says that the message tells the guest what happens next.

<p align="center">
  <img src="assets/registration-form-fields-4-sent.png" width="600" alt="The page a guest sees after sending the form: Check your inbox, the address the message went to, and a line that says to open the link in it.">
</p>

What Admitto does, in this order:

1. It checks the security check on the page. If it fails, the guest sees a message under the check and can try again.
2. It checks every answer, the companion's included, and shows what is wrong under each box. The guest has to accept the event terms.
3. It saves the registration, with the time the terms were accepted and the extra consents that were ticked.
4. It queues the mail for the registration. The mail is sent a little later, not while the guest waits.

A guest who sends the form twice at the same moment is registered once. An address that is an attendee already, or was rejected, gets the same page and nothing changes.

| What the guest sees | Why |
|---|---|
| `Check your inbox` | The form was accepted, or the address was registered already |
| A message under a box | The answer was not accepted. See above for the sentences |
| `Try again in a moment.` | Many guests are sending at once, the security check could not be made, or an import is running for the event |
| `Something went wrong. Check your details and try again.` | The event is full and has no waiting list, or the form closed while the guest was typing. Open the form yourself to see whether it opens |

## 🛠️ Common problems

| Problem | What it means and what to do |
|---|---|
| A guest sees "Check your answer" under a long text that is short | Text pasted from another program can hold invisible characters, such as a soft hyphen. Admitto refuses them. Ask the guest to type the text again, or to paste it as plain text |
| A guest sees "Enter a valid date" with a date typed in | One part of the date is still empty. Every part must be filled. The text may also be no day of the calendar, for example 31 April, or a date and time may have a date and no time |
| A guest's time is an hour out | The guest may have entered their own local time. The time is read as the clock at the event. Check the time zone saved for the event, and say in the description which clock to use |
| The form says "not found" although registration is on | A required question that the form cannot show keeps it closed, for example a required Single choice field with no options. Add the options, or clear **Required** |
| A question never appears under the tick box or the list it waits for | The question it waits for must be on the form, and must be a Yes / No or a Single choice field. For a list, the condition must name an option that exists, written exactly |
| A field has suggestions, but the guest sees no list | Suggestions fit Text fields only. Check that the field is a Text field, and that its own condition is met |
| A phone question has no list of countries | The question has a digits-only rule or a length rule. Remove the rule, or keep the browser's box for a number such as a desk extension |
| A field has an icon, but the guest sees none | A Single choice, a Long text and a required Yes / No have no place for an icon |
| The form has no part for a companion | Only an event that takes a companion shows it. A required question about the companion that the form cannot show (for example a required single choice with no options) also leaves the part out. The rest of the form stays open |
| A guest registered but got no mail | Admitto limits the mails one address gets in a day (10 for new registrations and 3 repeats), and a daily number of mails for one event (1000, or 3 per seat if that is more). Over the limit the registration is saved without its mail. Ask the administrator of the system to raise the limit |

## 🔗 Related pages

- [Custom Attendee Fields](11-Custom-Attendee-Fields)
- [Validation Reference](43-Validation-Reference)
- [Legal Texts and Consents](12-Legal-Texts-and-Consents)
- [Event Overview and Settings](06-Event-Overview-and-Settings)
