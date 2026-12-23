# Legal Texts and Consents

**Audience:** Event Managers · **Required role:** Administrator · **Feature status:** ✅ Available · **Last verified:** Admitto 0.8.0

## 🎯 What this page helps you do

Write, publish and copy the texts that guests read before they register for an event: the privacy notice, the event terms and any extra consents. You do this on the **Legal** tab of the event's **Registration** page, which is in the event menu.

## ✅ Before you start

- Every event has its own texts. Nothing is shared between events, so each event can say something different.
- You write the words. Admitto does not provide texts and does not check what they say.
- Guests can read a text only after you publish it. Registration cannot be turned on until the privacy notice and the event terms are published.

## 🪜 Steps

**Write the privacy notice or the event terms**

<p align="center">
  <img src="assets/legal-texts-and-consents-1-legal-tab.png" width="896" alt="The Legal tab of the Registration page. The privacy notice is published, the event terms are a draft, and the Extra consents card holds one consent. Badge 1 marks the Legal tab and badge 2 marks the Edit buttons of the two required texts.">
</p>

1. Open the event, then **Registration**, then the **Legal** tab.
2. Select **Edit** next to **Privacy notice** or **Event terms**, whether the text is written yet or not.

<p align="center">
  <img src="assets/legal-texts-and-consents-2-editor.png" width="896" alt="The editor of the event terms, a draft. Badge 3 marks the Title, 4 the Text and its toolbar, 5 the link button, 6 the Save button and 7 the Publish button.">
</p>

3. Check the title. It is the heading of the page that guests read. The **Page address** beside it cannot be changed.
4. Write the text. The toolbar has undo and redo, three heading levels (**Heading**, **Subheading** and **Small heading**), bold, italic, a bulleted list, a numbered list, a quote, a divider, a table and a link. The **Editor** and **HTML** switch above it shows the same text as HTML.
5. To add a link, select the words, choose the link button, type the address and select **Apply**. A link can be a web address (`https://example.com`) or an email address.
6. Select **Save**.
7. Select **Publish** when the text is ready. Select **View as a guest** to see what guests see.

**Autosave while you write**

The editor keeps your unsaved changes on the server, two seconds after you stop typing. A closed tab or a different computer does not lose them. Guests never see this copy, and it is not the text until you select **Save**.

1. Open the text again. If an autosaved version is waiting, a message shows who wrote it and how long ago, with the date in that person's own time zone.
2. Select **Restore it** to put it back in the editor, or **Discard it** to delete it.
3. Select **Save** to make it the text. Saving removes the autosaved version.

- An autosaved version is removed when you save or delete the text, when you give up the changes with **Back** and **Discard**, and after 30 days without a change.
- It is shared by everyone who manages the event. If someone else autosaves a different version while you are writing, a warning names them and says when, and autosaving pauses so neither version is lost. Select **Use their version** to take theirs into the editor, or **Keep mine** to write yours over it.
- If you close the tab in the first two seconds, the browser still sends the last change. A very long text is the exception: it is not sent, and the copy keeps what the last autosave wrote.
- A new extra consent has no autosave until it is saved once.

**Add an extra consent**

<p align="center">
  <img src="assets/legal-texts-and-consents-3-extra-consent.png" width="896" alt="The Extra consents card with one published consent, Photo consent. Badge 1 marks the Add button and badge 4 marks the Asked switch of the consent.">
</p>

1. Select **Add** in the **Extra consents** card.
2. Enter the **Name**, for example `Photo consent`. Guests read it next to the checkbox, and it is the title of the page the checkbox links to. Admitto makes the **Page address** (here `photo-consent`) from the name, and it cannot be changed later.
3. Write the text, select **Save**, then **Publish**.
4. To make the form ask for the consent, switch on **Asked** in its row in the **Extra consents** card. The switch is off until the consent is published. See [Registration Access](14-Registration-Access).

**Copy the texts of another event**

1. Select **Copy from another event**.
2. Choose the event. You must be able to manage it.
3. Read what will happen to each text.
4. Select **Copy texts**.

## 🎉 Expected result

The tab has two cards:

- **Required texts** holds the privacy notice and the event terms, which the form always shows.
- **Extra consents** holds your own checkboxes.

Each row shows whether the text is **Published**, a **Draft** or **Not written**, with **Edit** and a menu (⋮). The menu has **Publish** or **Unpublish**, **View as a guest** (published texts only) and **Delete**; for a text that is not written yet, **Publish** and **Delete** are grey. In the editor, **Back** is in the footer next to **Save**, and **View as a guest** is in the card header.

## ⚖️ Important decisions

**There is one version of each text**

- Saving a published text changes the page that guests read at once.
- Admitto keeps no earlier versions. If you need an old version, keep it in a document of your own and link to it from the text.

**What the editor keeps**

- Headings, bold, italics, quotes, lists, links and tables are kept. The Table button adds a table with a header row; while the cursor is in one, buttons add or delete a row or a column. When you paste from a document or a web page, other formatting (colours, fonts, images) is dropped and the words stay.
- A table that is not built the way a browser builds it (text between its rows, a table inside a table) is saved as plain words, and the HTML view says how many tables that was.
- Admitto cleans the text again when you save it. If it changes something, a notice says so and the editor shows the text as it was saved.
- If a saved text has formatting the editor cannot show, a notice says so when you open it. Saving removes that formatting.

**Copying replaces texts**

- A text in the other event replaces the text with the same name here. A new text starts as a draft.
- A text that is published here stays published, with the copied words, so guests read the copy at once.
- Texts that only exist here are not touched. The consents that the form asks for are not copied.

**Some texts cannot be taken away**

- While registration is on, the privacy notice and the terms cannot be unpublished or deleted. Turn registration off first.
- A consent the form asks for cannot be unpublished or deleted while registration is on. Switch off **Asked** first. With registration off, switching it off is done for you.
- An archived event keeps its texts, and you can read them, but you cannot change them.

## 🔄 What changes after this action

| Action | Result |
|---|---|
| **Save** | The text replaces the one that was saved before. A published text changes on its public page. |
| **Publish** | Guests can open the public page. |
| **Asked** on | The form shows the checkbox. Only a published consent can be switched on. |
| **Unpublish** | The public page stops working. The text stays in the list as a draft. |
| **Delete** | The text is removed for good, and its page stops working. |
| **Copy texts** | The texts are saved here one after another, like your own saves. |

## 🛠️ Common problems

| Problem | What to do |
|---|---|
| **Publish** is grey | The text has unsaved changes. Save it first. |
| "Could not autosave. Your changes are only in this tab until you save." | Select **Save** to keep the text, or check the connection and keep writing. |
| The **Asked** switch is grey | The consent is a draft. Publish it first. |
| **Unpublish** or **Delete** in the menu is grey | The line under it says why: registration is on, or the form asks for the consent. |
| "There is no text left to save once unsupported formatting is removed" | Write some words before you save. |
| A link is refused | Use an address that starts with `http://` or `https://`, or an email address. Other kinds of link, such as phone numbers, are not allowed. |
| "Registration is on for this event and needs this text" | Turn registration off, then unpublish or delete the text. |
| "This event has reached its limit of extra consents" | Delete a consent you do not use, or reuse one. |
| "Copied 1 of 3 texts, then it stopped" | Run the copy again. Copying the same texts twice does no harm. |
| The texts could not be loaded | Select **Retry**. If it keeps failing, check **System logs**. |

## 🔗 Related pages

- [Custom Attendee Fields](11-Custom-Attendee-Fields)
- [Event Overview and Settings](06-Event-Overview-and-Settings)
- [Roles and Permissions](03-Roles-and-Permissions)
- [Reports and Archiving](07-Reports-and-Archiving)
