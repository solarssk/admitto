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
- **A word broken in the middle.** `word-break: break-all` turned "Internal network" into "Interna" / "l network". Use `overflow-wrap: anywhere`, which breaks inside a word only when it does not fit.
  - A hyphenated word may break at its hyphen. That is ordinary typography.
  - A break that leaves one or two letters on the next line ("check-" / "in") means the column is too narrow.
- **A table that squeezes its cells.** A table whose cells take four or five lines each is too wide for its columns. Example: the Active sessions table at 1280px, with the login time and the signer's local time, the address, 117px a row. Drop the column that matters least for what the table is for at that width. Never squeeze every cell.
  - The sessions table has a ladder: cards up to 768px; from 769px to 1180px Device, IP address and Sign-in drop (`.sessions-col-tablet-hide`); from 1181px to 1499px only Sign-in drops (`.sessions-col-laptop-hide`); all eight columns from 1500px.
  - What an admin reviewing sessions acts on (who, from where, when, and the revoke) stays as long as there is room. The sign-in method goes first (the Account page's own table drops it first too).
  - Widening a column is not the fix. It pushed the Revoke icon out of the table.

The pages were checked with a script that walks the text of each state in real Chrome and measures the box of each word. It finds:

- the lines and the words of the last line;
- a word split across two lines;
- a block under 16 characters a line;
- `text-overflow: ellipsis` that is cut;
- text outside an ancestor with `overflow: hidden`.

The script is not part of the repository (it needs a running instance with data), so the rules above are what it looks for. `apps/admin/test/styles/readable-text-css.test.ts` pins the CSS that these rules rest on, which the tests in jsdom cannot see.
