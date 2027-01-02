# Which control, where the words stand

Read this before you add a setting, a choice or a card to a settings page. It comes from the designer review of the Registration page (the Access method, Fields, Legal and Checklist tabs). The Notice spacing rule is in [ui-gotchas.md](ui-gotchas.md), the surfaces for feedback in [feedback-and-errors.md](feedback-and-errors.md).

## Choosing a control

- **Segmented** (`src/components/Segmented.tsx`) is for one value out of two to four short, static options that the person picks and then saves with the page (Off / Automatic / With approval; Link / Password / Company SSO). The explanation of the chosen option stands under the control. Never use it for navigation, and never for a plain on/off (use a Switch).
- **Tabs** switch between views of a page. A tab never holds a value the person chooses, and a filter is not a tab.
- **Switch** is one independent on/off. It sits in a `settings-row settings-row--switch`: label and one sentence of description on the left, the switch on the right, no On/Off text beside it.
- **Dropdown** (`SearchableSelect`, `MultiSelect`, `PhoneCountrySelect` in `src/components/`) is for five or more options or a list that comes from data, never for two to four static options. Check those components before writing a picker.
- **A row that opens a window or another page** has one secondary button at the right, of the normal size like the buttons of the other rows. `settings-row settings-row--switch settings-row--go` keeps it beside the text on a phone and makes it small there (under 640px, as in the Danger zone), so the markup has no `size="sm"`.
- **The words of those buttons:** rows that edit settings say **Edit**, a row for another page says **Open**, and only a secret that is set or not says **Set**, then **Change**. The row says in a sentence what is set now.
- **Two kinds of question get two cards.** Do not put two Segmented controls under each other for a state and a way; give each its own card with its own title.

## Where the words stand

- A card that needs one sentence of explanation puts it directly under the card header, before the controls (`settings-card-intro`). A long explanation may also sit in the hint tooltip of the title, but the one sentence is never only in a tooltip.
- The description of a setting stands under its label, inside its row. The explanation of the value chosen in a control, and the reason a control is off, stand directly under that control: a tooltip does not work on touch, and a disabled button gets no hover.
- A control that is off because of a decision made elsewhere (a way in that a superadmin has not allowed) stays visible and disabled, with the reason as a line under it. A superadmin gets a link to where it is turned on, anyone else gets the name of who to ask.
- A row for something that is not there is left out, not greyed: the Company and Department rows of the details from the company account exist only while the form asks for the field. One line under the rows says where they come from.

## Card header actions

- The `actions` slot of `Card` holds at most two buttons, both small and secondary, usually with an icon. The slot sets the size itself, so a call site does not repeat `size="sm"` (`card-actions-standard.test.ts`). Labels stay within about three words, since the header has a fixed height.
- On a phone (480px and down) the actions of a card that has `className="card-actions-icons"` stay in the row of the title and keep only their icons (`components/card-actions-icons.css`). Each such button carries its words as `title`. A card does not wrap its buttons under the title or stretch them to the card.
- An action stands in one place. Turning registration on or off is the Registration page header's (the main button and the menu); the Checklist banner and the menu do not offer it a second time.
- A state badge or count in a card header (the actions slot or the `meta` of a collapsible card) is filled with the colour of its state and has white words, like the Live chip; one palette of mid tones, white words only, never black on a bright fill (`packages/ui` styles it by the slot, so a call site only picks the variant). The badge of a row in a table stays soft.
- A primary (filled) button is not used in a card header. The primary action of a screen is the page's own Save, or the one button of an empty state.
- A header holds an action or a summary, not both: a count such as "6 of 9 done" is text in the slot and no button stands beside it.
- A control that acts on more than one field of the card (the Insert variable menu fills the Subject and the body) is a small button (`size="sm"`) at the right end of the row above the body, the same place in every view of the body. It is not a default-size button, which is out of scale with the toolbar or the hint beside it, and it stays out of the header slot, which holds the switch between the views.

## Colour of text

- Explanatory text (a description, the detail line of a checklist row, the line that says what to do next) is `--text-secondary`. `--text-muted` is for hints under a field and for meta text.
- The "what to do next" line has one look: a link in the link colour at the size of the detail line when there is a place to go, otherwise a plain sentence in the colour of the detail, in the same paragraph. Never a separate darker span.
- Labelled groups inside one card use `SectionLabel`, not a heading of their own.

## Empty states

Anything that can be empty (a list, a card with a list, a table) shows `EmptyState`: an icon, a short title, one sentence, and one button when there is an obvious next step. A plain paragraph is not an empty state.

## Layout of a settings page

- A settings page is a stack of cards in the order of the questions the person asks: what happens, who may, what is asked, how it behaves. One card holds one kind of thing.
- A technical setting that needs knowledge of DNS, HTTPS or an identity provider goes on a separate tab for the people who set it up, with instructions written for them. A status or checklist is its own tab, not a card between the settings it points at.
- A change of one control must not move anything else: a line that appears when a setting is dirty has its room reserved (`<Reveal>` slides a block in and out, see [ui-gotchas.md](ui-gotchas.md)) or is shown away from the content below it.

## Dialogs

- A dialog starts with `<DialogHeader>` (`components/DialogHeader.tsx`): an icon in the round blue chip, the title, an optional description and an optional close button. Never write a title, description or icon class of your own.
- The description is 13px muted text, 4px under the title, on the left edge of the panel with the content below it.
- The panel has 24px of padding, no border, 16px between the header and the content and 16px before the actions. `dialog-header-css.test.ts` keeps this.
- Two dialogs keep their own head on purpose: the user edit window (`UserEditModal`, an avatar that will show a public photo, name and email) and the check-in camera (full screen). Do not convert them. A date, time or zone picker is a popover, not a dialog.
- **A dialog that closes gives the keyboard back to the control that opened it.** `useModalFocusTrap` does it (`useFocusReturn`), so a dialog writes no `.focus()` and keeps no opener of its own. Focus that the page moved on purpose as the dialog closed (`useFocusHandover`, the scan field of check-in) stays where the page put it. `useFocusReturn.test.tsx` holds the cases.
- The panel leaves the page when the dialog closes (`if (!open) return null`). A panel that stays mounted counts as a window under a confirmation, so nothing is given back, and the next Tab starts from the top of the page.
- A menu item that opens a dialog closes its menu with `setOpen(false)` or `close()` of `useDropdownMenu`: the trigger then holds the focus, and it is where the dialog gives the focus back. A menu that leaves the page any other way leaves the dialog no control to return to.
