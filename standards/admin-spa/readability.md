# Admin SPA readability

Read before changing what a screen shows, in any state (placeholder, error, empty, loaded).

---

## Admin SPA readability

Text must be readable, not only present. The staff SPA is read on a phone at the door as often as at a desk. A screen that is waiting, has failed or is empty is checked like a full one.

Before a PR changes what a screen shows, look at it in real Chrome at 1280px and at 390px:

- In each state the loading standard above describes: the placeholder, the slow note, the error with **Retry**, the loaded page.
- With data as long as real data is: an address as a name, a note with a long word, a row with a time and a person.
- In every tab of the page, not only the first one. The attendee page's Activity log and Notes went through this check empty. On a phone a row left its text a column of 66px and the time of a note stuck out of the card.

Fix these faults:

- **A lone word, or a column of one or two words.** A block of text must not end on a single word ("connection." alone on the second line of a message). It must not be so narrow that a line holds one or two words.
  - Running text inherits `text-wrap: pretty` from `body` (`packages/ui/src/styles/tokens/base.css`). The lines run to the edge of the column and the browser only avoids a short last line.
  - Texts that stand alone (headings, card titles, an empty state, a toast) are `balance`d there. A tooltip is not: its box does not shrink to balanced lines, so the right side stays empty.
  - Do not put `balance` on a description, a hint or a paragraph. It was tried first and made every two- or three-line description a narrow block with an empty strip beside it. A new text needs no rule of its own.
  - Do not give a text a column narrower than about 16 characters. A control that stands beside text (a notice's action, a header's buttons, the toggles of a table) goes under the text on a phone instead of squeezing it. Examples: `.at-notice--has-action`, the notification matrix in `notifications-panel.css`, `.attendee-detail-pageheader`, the rows of the Activity log in `attendees.css`.
- **Click outside a dialog.**
  - A dialog with fields to fill in (a form, an editor, a crop) does not close when the dimmed backdrop is clicked, since a stray click must not throw away what was typed. Use `<ModalBackdrop />` without `onClose`. Cancel or Escape close it.
  - A confirmation, a choice with nothing typed and a read-only view close on a click outside (`ModalBackdrop onClose`). None of them closes while its request runs: `ConfirmDialog` ignores the click outside and Escape while `loading`, as its Cancel is off.
- **A word cut off.** A label, a name or an address is never cut to "Attende…" or "e2e.admin@ex…".
  - Do not put `white-space: nowrap` with `text-overflow: ellipsis` on text that has no other place to be read. The one exception is a table cell on a desktop whose `title` has the whole text. Let the text wrap and let its box grow.
  - A tile or a row that holds text has a `min-height`, never a fixed `height` (`.overview-kpi`, `.users-page__stat`, `.reports-stat`).
  - `overflow: hidden` is a backstop for a single word that cannot fit, not the layout. Text that an ancestor with `overflow: hidden` cuts off without an ellipsis is the same fault.
- **One font on a screen.** The text of a state ("Not set", the mask of a secret key, a status) is words, so it is set in the product font and the size of the text of a field, not in monospace and not a size smaller (`.mail-secret-field__display-value` was both, next to a Site key in the normal font). Monospace is for characters a person has to read one by one, such as a code, a token or an address in a setup guide (`code`). A text area holds words too, so `.at-textarea` is in the product font and the size of a field like every other field (it was monospace, and the guest form had to override it). A hint under a field is `.at-hint`: one size and one grey.
- **A word broken in the middle.** `word-break: break-all` turned "Internal network" into "Interna" / "l network". Use `overflow-wrap: anywhere`, which breaks inside a word only when it does not fit.
  - A hyphenated word may break at its hyphen. That is ordinary typography.
  - A break that leaves one or two letters on the next line ("check-" / "in") means the column is too narrow.
- **A table that squeezes its cells.** A table whose cells take four or five lines each is too wide for its columns. Example: the Active sessions table at 1280px, with the login time and the signer's local time, the address, 117px a row. Drop the column that matters least for what the table is for at that width. Never squeeze every cell.
  - The sessions table has a ladder: below 1024px it keeps every column and scrolls sideways; from 1024px to 1180px Device, IP address and Sign-in drop (`.sessions-col-tablet-hide`); from 1181px to 1499px only Sign-in drops (`.sessions-col-laptop-hide`); all eight columns from 1500px.
  - What an admin reviewing sessions acts on (who, from where, when, and the revoke) stays as long as there is room. The sign-in method goes first (the Account page's own table drops it first too).
  - Widening a column is not the fix. It pushed the Revoke icon out of the table.
- **A list is one table at every width, never a second layout of cards.** Below 1024px it keeps its columns, has a `min-width` equal to their sum, and its wrapper has the class `scroll-table` (`components/scroll-table.css`), so the whole table scrolls sideways. Pin no column: a pinned guest covered what scrolled under it on a 440px phone. Check it in a phone emulation (`isMobile`): a table wider than its box can make the phone widen the page and cut off every dialog.

The pages were checked with a script that walks the text of each state in real Chrome and measures the box of each word. It finds:

- the lines and the words of the last line;
- a word split across two lines;
- a block under 16 characters a line;
- `text-overflow: ellipsis` that is cut;
- text outside an ancestor with `overflow: hidden`.

The script is not part of the repository (it needs a running instance with data), so the rules above are what it looks for. `apps/admin/test/styles/readable-text-css.test.ts` pins the CSS that these rules rest on, which the tests in jsdom cannot see.

- **A field that takes a row it does not need.** In a form, only a field that needs the width (an email, a long text) takes a whole row. Short fields, a select included, share a row two to a line, as in the Add and Edit attendee dialogs (`attendee-fields-grid.css`). A group that belongs together, such as an event's own fields after the fixed ones, gets a `SectionLabel` (a label with a rule, as in the Filters panel) and not a heading of its own making.
- **The guest registration form takes its spacing and its choice control from the admin forms.** `apps/web/src/registration/form-style.ts` puts `--space-4` between fields (the gap of `attendee-fields-grid.css`) and `--space-2` between ticks and option rows, never a size of its own, and the message line under a field takes room only when it has a note or an error (`reg-slot--collapsed`). `apps/web/test/registration/guest-page-css.test.ts` reads the admin grid and fails on drift. A choice is the searchable select (a button and a panel, with a search box past six options) drawn with the classes of `searchable-select.css`, which the CSS generator copies; never a bare `<select>`.
- **One colour for explanatory text.** A line that explains a card, a row or a state (`.settings-card-intro`, the intro and hint of an Event settings card, the description of a Wallets card, `.settings-row__text p`) is `--text-secondary`, never `--text-muted`: muted grey is too faint on a card and on the page background, and three greys for the same kind of text read as three kinds. `--text-muted` is for meta (a timestamp, a placeholder, a caption beside a value). A test in `readable-text-css.test.ts` pins it.
