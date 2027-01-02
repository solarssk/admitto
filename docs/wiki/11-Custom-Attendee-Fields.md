# Custom Attendee Fields

**Audience:** Event Managers · **Required role:** Administrator · **Feature status:** ✅ Available · **Last verified:** Admitto 0.6.4

## 🎯 What this page helps you do

Define event-specific attendee information for forms, imports, exports, filtering the attendee list, and supported operator views.

## ✅ Before you start

Decide which information is necessary for this event. Choose a stable field name before importing data and avoid collecting information that the event does not need.

## 🪜 Steps

<p align="center">
  <img src="assets/custom-attendee-fields-1-fields-tab.png" width="896" alt="The Fields tab of the Registration page, with six attendee fields in the list. Badge 1 marks the Fields tab and badge 2 marks the Add button.">
</p>

1. Open the event's **Registration** page, then the **Fields** tab. The **Attendee fields** card lists the fields.
2. Select **Add** (its tooltip reads **Add field**). The **Add custom field** window opens.

<p align="center">
  <img src="assets/custom-attendee-fields-2-add-field.png" width="736" alt="The Add custom field window, filled in for a Single choice question called Dietary requirements. Badge 3 marks the Display label, 4 the Required button, 5 the Description, 6 the Applies to choice, 7 the Field type and its options, 8 the Sensitive switch, 9 the Registration form section, and 10 the column name in an import file and the Create field button.">
</p>

3. Enter a clear **Display label**.
4. Mark the question **Required**, with the asterisk button beside the label, only when everyone who is asked the question must have a valid value. A question about a companion is asked only when the guest brings one.
5. Add an optional **Description** when operators need context.
6. Under **Applies to**, choose **Guest** for a question about the guest, **Companion** for a question about the person the guest brings, or **Both** for a question that is asked of each. See [Questions about a companion](#questions-about-a-companion).
7. Under **Field type**, choose **Text**, **Long text**, **Date**, **Date and time**, **Phone**, **Single choice** or **Yes / No**. See [Types of answer](#types-of-answer).
   - For a Single choice field, select **+ Add option** for each value attendees can choose, and drag a row's handle (or, with it focused, use the up/down arrow keys) to reorder the list.
   - For a Text, Long text or Phone field, you can limit the answer under **Format rules**. See [Format rules](#format-rules).
8. Switch on **Sensitive** when the answers should not be seen by everyone. See [Sensitive questions](#sensitive-questions).
9. Under **Registration form**, you can give the question an icon, show it only for a certain answer to another question, and, for a Text field, offer suggestions. See [Icon, condition and suggestions](#icon-condition-and-suggestions).
10. At the bottom of the window, left of **Cancel** and **Create field** (**Save** when you edit a field), check the **column name in an import file**. It is the field ID, Admitto makes it from the label, and it cannot be changed later. Select **Create field**, then test it with a synthetic attendee or dry-run import.

## 🎉 Expected result

The field appears in supported attendee and import workflows with the label, type, options, and required state you selected.

## ⚖️ Important decisions

**Field ID and import**

- The field ID is the column name in an import file. It is made from the label when you create the field, is shown at the bottom left of the field editor, and cannot be changed after creation.
- Use the field ID, not only the display label, as the import column name.
- A required field can prevent incomplete attendee data from being saved or imported.
- Select values must match an allowed option.
- A field used by an event item cannot be deleted until that reference is removed. Open the item on the **Event items** page and uncheck the field under **Attendee data field**.

### Types of answer

| Type | The attendee enters | In the attendee form |
|---|---|---|
| Text | A short answer, up to 100 characters | A line of text |
| Long text | A longer answer, up to 1000 characters, line breaks included | A box of several lines, with a count of the characters |
| Date | A calendar day | The date picker |
| Date and time | A day and a time of day. It is the time on the clock at the event, in the event's time zone | The date picker and a time field, with the time zone named under them |
| Phone | A phone number of 3 to 15 digits | A country picker (flag and dialling code) and a telephone field beside it. With **Digits only** set, the telephone field alone |
| Single choice | One of the options you list | A list |
| Yes / No | Yes or no | A list of Yes and No |

The registration form for guests asks the same types in its own way. See [Registration Form Fields](13-Registration-Form-Fields). The exact limits are in the [Validation Reference](43-Validation-Reference).

### Format rules

Text, long text and phone fields can limit what an answer looks like. Open **Format rules** in the field editor. All the rules are optional, and you never type a pattern.

| Rule | What it does |
|---|---|
| **Shortest answer** | The answer has at least this many characters |
| **Longest answer** | The answer has at most this many characters. Leave it empty to keep the limit of the type |
| **Digits only** | Only the digits 0 to 9. No spaces, dashes or letters |
| **Example** | A hint for the person answering. Admitto never checks an answer against it |

- A length counts characters as a person sees them. An emoji is one character.
- A phone number is counted the way Admitto saves it: an optional + and the digits. **Digits only** refuses a number that starts with +.
- In the attendee form, a phone number pasted with its country code, such as +48 601 200 300, sets the country picker and fills the number box.
- The editor checks the rules before you save. It refuses a length above what the type holds (100 for text, 1000 for long text, 16 for a phone number), a shortest answer longer than the longest, and phone lengths that no number can meet. The line under the two length boxes says which.
- Date, Date and time, Single choice and Yes / No fields take no format rules. When you change a field to one of them, its format rules are removed. An icon and a condition that the field has stay.

### Suggested questions

**Add suggested questions** gives an event a ready set of questions about travel, parking, accommodation and accessibility needs. You press it yourself. Admitto never adds these questions on its own: a new event has no custom fields until you add them.

The button is on the **Fields** tab of the event's **Registration** page, next to **Add**. The page is in the event menu.

| Question | The guest answers | Notes |
|---|---|---|
| How will you get here? | Single choice: Car, Train, Plane, Other | |
| Arrival (date and time) | Date and time | The description tells the guest that an estimate is fine |
| Do you need a parking space? | Yes / No | |
| Registration number | Text, up to 12 characters | Asked only when the answer to the parking question is Yes |
| Do you need accommodation? | Yes / No | |
| Do you have any accessibility needs we should know about? | Long text | Optional, and created **sensitive** (see below). The window warns that answers about accessibility can be health data |

<p align="center">
  <img src="assets/custom-attendee-fields-3-suggested-questions.png" width="616" alt="The Add suggested questions window, with the six questions, each marked Will be added. Badge 2 marks the status of a question and badge 3 marks the Add 6 questions button.">
</p>

1. Open the **Fields** tab and select **Add suggested questions**.
2. Read the list. Each question says what will happen to it: **Will be added**, **Already in your list** or **Not added**.
3. Select **Add** and the number of questions, for example **Add 6 questions**.

- Every question is optional and is on the registration form. Change or delete it afterwards like any other field.
- The questions go to the end of the list, in the order above.
- Press the button again whenever you like. A question that is in the list stays exactly as you left it. Only a question you deleted comes back.
- The accessibility question can hold health data, which is special-category personal data. Your organisation decides whether it may ask for it and on what basis; Admitto adds no consent of its own. That is why the question is created sensitive: its answers are hidden in lists and exports and shown only to an Administrator on request. You can delete the question, or turn **Sensitive** off, like any other field.
- The button is off for an archived event, like **Add**.

What the window does when something is in the way:

| Situation | What you see | Result |
|---|---|---|
| The event has a field with the same ID as a suggested question | **Already in your list** | That field is left as it is |
| The event's own **parking** field is not a Yes / No question on the registration form | **Not added** on the registration number, with the reason | The other questions are added. Fix the field and press the button again |
| The questions would take the event over 20 fields | **Would be added** on each question, and a warning that says how many fields to delete | Nothing is added. Delete fields, or add the questions you want one at a time with **Add** |

### Sensitive questions

Turn on **Sensitive** in the field editor for a question whose answers should not be seen by everyone, for example one about health or accessibility. It is off by default, and the list of fields marks a sensitive question with a lock icon, whose tooltip reads **Sensitive**. The info icon next to **Sensitive** in the editor lists the places where the answers are hidden.

- The answers are hidden in lists, search, filters, exports, reports, wallet passes, emails and on the operator card. The guest still answers the question on the registration form.
- Only an Administrator of the organisation or a Superadmin can see the answers, by selecting **Show** on the attendee's page or in the request window. Every click is recorded in the audit log: who, when and which questions, never the answers. See [Roles and Permissions](03-Roles-and-Permissions#sensitive-answers).
- Deleting the question deletes its answers.
- When you turn **Sensitive** on for a question that already has answers, exports that are ready and include it are cancelled when you save. A question that an item still shows on the Event items page cannot be made sensitive: the editor says so, and you uncheck the field on the item first.
- A question that the wallet field mapping names cannot be made sensitive either, because passes already issued keep its answer: the editor says so, and you remove the question from the mapping in Event Settings → Wallet first.
- When you turn **Sensitive** off, the answers already given are visible again in lists and exports. The editor warns you before you save.
- In the forms where staff add or correct answers, the box of a sensitive question is always empty and says **Hidden after saving**. Type a new value to replace the answer; leave the box empty to keep the current one. An empty box never clears an answer, and a required question does not stop you from saving an edit.

### Questions about a companion

When an event lets a guest bring a companion (the setting on the **Registration** tab of **Event settings**), you can ask questions about that person. Under **Applies to**, choose **Companion** instead of **Guest**. The **For** column of the field list says **Companion** for such a question.

| | A question about the guest | A question about the companion |
|---|---|---|
| Asked | On the registration form, of the guest | In the companion's part of the form, only when the guest brings someone |
| The answer is kept | With the attendee | With the companion |
| Used in | The attendee form, imports, exports, filters, reports and wallet passes | The companion's card on the attendee's page, and the request window |
| Can wait for | A Yes / No or Single choice question about the guest | A Yes / No or Single choice question about the companion |

- A question never waits for a question about the other person. The list under **Show only when** holds only the questions about the same person.
- **Both** is offered in the **Add custom field** window only. It makes two separate questions with the same label, type, options and rules: one about the guest, and a copy about the companion whose field ID ends in `_companion`. A condition is not copied. After you save, each question is edited on its own.
- A question about the companion follows the other rules of a field: a **Required** one must be on the registration form, and it counts toward the limit of 20 fields. A **Required** question about the companion has to be answered only by a guest who brings a companion; a guest who comes alone is not asked it.
- You can move an existing question to the other person. Answers already given are not moved: they stay with the person who gave them, and the question is not asked of the other any more. Use this only before guests have answered.
- You cannot move a question that other questions are shown for, or a question that is shown for an answer to a question about the other person. The editor says why and keeps **Save** off.
- A question about the companion cannot be used as a hint on an event item, because a hint shows the attendee's own answer.
- An Administrator corrects the answers on the attendee's page. See [Correct or remove a guest's companion](08-Managing-Attendees#correct-or-remove-a-guests-companion).

### Icon, condition and suggestions

Under **Registration form** in the field editor, every field can have an icon and a condition. A Text field can also have suggestions and take its answer from the company account. All of them are optional, and none of them changes what an answer may be.

| Setting | What it does | Fits |
|---|---|---|
| **Icon** | A small picture drawn next to the question on the registration form. Choose one of 16, or **No icon** | Every type |
| **Show only when** | The question is asked only when a guest gives a certain answer to another question. Leave it at **No condition** to ask everyone | Every type |
| **Suggestions** | Texts offered while a guest types. A guest can still type any text | Text |
| **Fill from the company account** | The claim of the identity provider that gives the answer when a guest signs in with a company account. The answer is filled in and locked | Text, about the guest |

The icons are Parking, Car, Food, Accessibility, Accommodation, Extra guest, Group, Company, Calendar, Clock, Telephone, Email, Location, Flight, Train and T-shirt.

To set **Show only when**:

1. Choose the other question. The list holds the Yes / No and Single choice questions of the event that are about the same person and have no condition of their own.
2. Choose the answer. For a Yes / No question it is **Yes**. For a Single choice question, choose one of its options.

- The registration form draws an icon next to an optional Yes / No question and next to a one-line answer (Text, Date, Date and time, Phone). A Single choice, a Long text and a Required Yes / No question show none. You can still save an icon for them, and the editor says so under the icons.
- A question that is not shown is not required, and a guest's answer to it is never saved.
- On the registration form, a question with a condition appears in a panel under the question it depends on, as soon as a guest gives the answer.
- The field list says "Shown only when “Parking” is Yes" under a question that has a condition. A question that hangs under the one it waits for says "Shown only if the answer above is Yes".
- A question with a condition can be on the registration form only together with the question it depends on. If you add or edit a question that is on the form, the list marks a question that is not on the form with "(not on the form)". The editor holds back the save until you choose another question, or put that question on the form first.
- A question that other questions are shown for cannot have a condition itself. Its **Show only when** control is off, and the line under it names those questions.

**Questions that other questions are shown for**

A Yes / No or Single choice question can have other questions that wait for one of its answers. For such a question:

- You cannot change its type, move it to the other person (**Applies to**), or remove or rename an option that a question is shown for.
- You cannot delete it.
- Before you save, the editor names those questions and the answer each waits for, and keeps **Save** off. The **Delete** dialog says the same and keeps **Delete** off.
- To go on, open the other question and set **Show only when** to **No condition**, or undo your change.

**Suggestions**

- Up to 30 suggestions, each 1 to 100 characters on one plain line. The same suggestion twice is refused, whatever its capital letters.
- Select **+ Add suggestion** for each one. Drag a row's handle, or with it focused use the up and down arrow keys, to change the order.
- They only suggest. A guest can still type any text, and Admitto never checks an answer against the list.
- On the registration form the list narrows as a guest types. It keeps the suggestions that contain what was typed.
- The line under the list says what is wrong before you save.
- When a Text field becomes another type, its suggestions are removed. Its icon and condition stay.

**Fill from the company account**

- It works for an event whose access method is **Company SSO**. The picker offers the claims of the identity provider you chose for the event, the same list as in the window **Details from the company account** (the row **Details from the account** of the **Company SSO** card). A Superadmin lists extra claims, such as a job title, under **Identity** in Organisation settings.
- On the **Fields** list, a question that takes a claim has a small account icon after its name. Its tooltip names the claim.
- A guest who signs in sees the answer filled in, with a lock. The server takes the value from the sign-in when the form is sent, so a changed form does not change it. If the account has no value, or the value breaks a rule of the question, the box stays open and the guest types the answer.
- The answer is saved like a typed one, with the attendee, and is erased with the attendee's other answers.
- The picker is grey, with the reason under it, for a question about the companion (a companion has no account), for a sensitive question, and when five other questions of the event already take a claim. A Long text, Date or other type has no picker. A question with a claim that the event cannot use any more, for example after a change of provider, says so, and **Not filled: the guest types it** removes the claim.
- **Both** makes the companion's copy without the claim. When a Text field becomes another type, or the question is moved to the companion or made sensitive, the claim is not saved.

**Wallet passes**

- Single choice and Yes/No fields can also be mapped onto a wallet pass field in Event Settings → Wallet (Field mapping). The other types are not offered there.
- A field mapped this way cannot be made sensitive until you remove it from the mapping.
- A field mapped this way and later deleted, or changed to free text, simply stops being sent to the pass.
- See [Wallet Passes PassCreator Setup](20-Wallet-Passes-PassCreator-Setup).

**Select options**

- Renaming or removing a Select option is a real content change, not a display tweak. Any attendee currently holding that exact value stops matching it and needs to be reassigned.
- Clearing an option's text down to nothing has the same effect as removing it.

**Order of fields**

- An event's fields have one order. It is the same in the field list, the attendee forms, imports and exports, the Reports tab and the registration form.
- A new field goes to the end of the list.
- To change the order, drag a row's handle in the field list, or with the handle focused use the up and down arrow keys. A question that is shown for another one stays under it.

**Registration form**

- The registration form asks a guest only for the fields that are set to appear on it. A field that was created before the registration form is not on it.
- In the field list, the **On the form** switch of a row puts the question on the registration form or takes it off.
- A guest cannot answer a field that is not on the form. For that reason, once an event accepts registrations, a field cannot be **Required** and also left off the form. Admitto refuses to save that combination. Put the field on the form, or clear **Required**.
- An event that does not accept registrations is not affected.
- The label is the question the guest reads, so write it as a question. The description is shown under the field as a hint.
- A **Text** field is a box for a short answer of up to 100 characters. A **Select** field is a list, and the guest picks one option.
- An optional **Yes/No** field is a checkbox. A guest who leaves it unticked sends no answer, so Admitto does not record a "No". A **Required** Yes/No field is a list of Yes and No instead, because the guest has to answer.
- A guest cannot send the form until every **Required** field is answered.
- A question can be shown only when another yes/no or select question has a certain answer. A question that is not shown is not required, and a guest's answer to it is never saved. Admitto keeps an answer that was saved while the question was shown. Set it under **Registration form** in the field editor, see [Icon, condition and suggestions](#icon-condition-and-suggestions). The rules are in the [Validation Reference](44-Validation-Reference-Attendees#custom-attendee-fields-registration-page).

## 🔄 What changes after this action

The field becomes part of the event's attendee data. Editing its label, description, type, required state, or options affects later data entry and validation. Existing values are not rewritten automatically.

**Changing the type or the rules of a field that already has answers.** Saved answers are not converted. They are checked against the new type and rules the next time someone edits that attendee. The field editor shows a warning when you change the type or a rule of a field that exists.

An attendee whose saved answer no longer fits cannot be edited until that answer is replaced or cleared. For example, a Text field that held "next week" and became a Date field leaves that attendee uneditable until the date is entered again.

A phone number is saved as a + and its digits. A number saved earlier in another form, such as "+1 555 0100" in a field that was a Text field, must be entered again after the field becomes a Phone field.

**A question that is not shown.** The Add attendee dialog and an attendee's edit form hide it. They do not ask for it, even when the field is Required, and they do not send an answer typed for it. What was typed stays in the form while you work, so it is back when the answer shows the question again. An answer that was saved while the question was shown stays on the attendee.

**Editing a Select field.** When you reopen an existing Select field, each option shows how many attendees currently have it selected.

- Renaming or clearing an option that is in use flags it in place. When you select **Save**, Admitto asks you to confirm. It lists exactly which options and how many attendees are affected.
- Removing an option outright (its **×** button) asks for confirmation the same way before it disappears.
- None of this applies to a brand-new option that has not been saved yet.

## 🛠️ Common problems

| Problem | What it means and what to do |
|---------|------------------------------|
| **The field ID is not what you need** | Delete and recreate the unused field before importing data. It cannot be renamed later |
| **A Select field cannot be saved** | Add at least one option |
| **An import value is invalid** | Use the field ID as the column and match the selected type or option |
| **The field cannot be deleted** | Open the event item that uses it, on the **Event items** page, and uncheck the field under **Attendee data field**. Also remove the condition of any field that depends on it |
| **A Required field cannot be saved because of the registration form** | The event accepts registrations, and a guest cannot answer a field that is not on the form. Put the field on the form, or clear **Required** |
| **The editor says a change can't be saved when you move a question to the other person** | Other questions are shown for an answer to it, or it is shown for an answer to a question about the other person. Open those questions and set **Show only when** to **No condition**, or undo the move |
| **The editor says a change can't be saved because other questions are shown for an answer to this field** | Open each of those questions and set **Show only when** to **No condition**, or undo the change. The same applies to deleting the field |
| **The editor says a question shows no icon** | The registration form draws an icon only next to an optional Yes / No question and next to a one-line answer. For a Single choice, a Long text or a Required Yes / No question the icon stays saved and is not drawn. Choose **No icon**, or change the type or **Required** |
| **Add suggested questions says a question is not added** | The registration number waits for a Yes / No question with the ID `parking` that is on the registration form. The event has a field with that ID that is something else, or is off the form. Change that field, or add the question by hand |
| **Add suggested questions would take the event over the limit** | An event can have 20 fields. Delete the number of fields the warning names, or add the questions you want one at a time with **Add** |
| **Add suggested questions is off** | The event is archived. A Superadmin can restore it |
| **Show only when is off** | The field is one that other questions are shown for, or the event has no Yes / No or Single choice question without a condition. The line under the control says which |
| **A suggestion is refused** | Read the line under the list. A suggestion is 1 to 100 characters on one plain line, and the same text twice is refused whatever its capital letters |
| **The editor does not accept a rule** | Read the line under the two length boxes, or under **Example**. A length has to be a whole number from 1 to what the type holds, and the shortest answer cannot be longer than the longest |
| **An attendee cannot be saved after a field was changed** | A saved answer does not fit the new type or rules. Open the attendee, replace or clear that answer, and save again |
| **A Date and time answer is refused** | Choose both the date and the time. The time is the time at the event |
| **An attendee's Select value now shows as unset** | Someone renamed or removed the option it used to match. Open the attendee and choose a current option to reassign it. The confirmation shown when the option was edited names which attendees were affected |

**A Select field's Save button is off, or its options say "Unknown"**

When you edit a Select field, Admitto reads how many attendees use each option, so that it can warn you before a rename or a removal affects them.

- The counts are grey bars until they arrive. After 8 seconds, a line above the options says it is taking longer than usual.
- If they cannot be read (after 30 seconds, or on an error), the options say **Unknown**. An error with a **Retry** button appears. It stays on screen, busy, until the answer is in.
- **Save** and the remove buttons stay off in that state, because the numbers decide whether a change is risky.
- **Save** and **Create field** show a spinner while they work.

## 🔗 Related pages

- [Registration Form Fields](13-Registration-Form-Fields)
- [Validation Reference](43-Validation-Reference)
- [Import File Reference](42-Import-File-Reference)
- [Importing Attendees](09-Importing-Attendees)
- [Event Items and Check-in Behaviour](17-Event-Items-and-Check-in-Behaviour)
- [Managing Attendees](08-Managing-Attendees)
