# Admin SPA loading and busy states: the standard

Read before adding or changing any wait, spinner, placeholder, busy button, Retry or failed-load state in `apps/admin`. Per-screen recipes: [settings-and-pages](loading-settings-and-pages.md), [lists-and-reports](loading-lists-and-reports.md), [flows-and-dialogs](loading-flows-and-dialogs.md), [registration](loading-registration.md).

---

## Admin SPA loading and busy states

Every wait in the staff SPA uses the shared kit from `@admitto/ui` and the same timing. Do not write a one-off spinner, shimmer, "Loading…" line or `saving ? "Saving…" : "Save"` label.

| Situation | Use | Shows |
|---|---|---|
| Whole screen: app start, session check, switching event | `PageLoader` (the logo, 88px, with a line under it saying what is loading) | from the first frame |
| Panel, card or dialog whose shape is not known | `SectionLoader` (a 32px ring and the same line, no logo) with `minHeight`, at most one per view | after 200ms |
| Shape is known: table rows, KPI tiles, forms, a dialog's content | `Skeleton` in the same shape | after 200ms |
| Data is already on screen and is refetched (filter, search, page) | keep the data, block clicks and keys at once (see the note under the table), dim it and run `<TopProgressBar placement="container">` along the card (`RefetchRegion` does all of this for a list) | dim and bar after 200ms |
| Page change | `TopProgressBar`, the old page stays (after 8s it also says it is taking longer than usual, `note`) | after 200ms |
| The user clicked a button | `<Button loading>`, with `loadingLabel` only when it is no longer than the label at rest (a row in a More actions menu: `<MoreActionsMenuItem loading>`, same rule) | immediately |
| Door actions: scan, confirm, manual search | inline "Checking…" with `Spinner` | immediately |
| Long job: send, import, upload | determinate bar with a count or percent (for an upload with no progress report, see the note under the table) | immediately |

Notes on the table:

- **Blocking a refetched card:** block keys with `inert`. When the card holds the control that started the work and `inert` would take keyboard focus off it, swallow click and submit in the capture phase instead (`refetchCardProps` in `apps/admin/src/utils/refetch-card.ts`). The Attendees list still blocks the pointer only, which is a known gap for its row actions.
- **An upload that reports no progress** (a `fetch` of a file) is an indeterminate bar along the zone it goes into, see [the settings panel recipe](loading-settings-and-pages.md#settings-panel).

### Timing

Use `useLoadingGate(isLoading)` from `apps/admin/src/hooks/useDelayedLoading.ts`.

- An indicator appears after 200ms and stays at least 400ms once it has. Gate the content branch on `showContent`, not on the raw `isLoading`, otherwise the 400ms minimum has no effect.
- After 8s add "Taking longer than usual…".
- After 30s stop waiting and show an error with **Retry**. `loadWithTimeout` in `apps/admin/src/utils/load-timeout.ts` gives the request a signal that does it, and tells a timeout from the page leaving.

Fades and motion:

- Content fades in over 150ms (`at-fade-in`). A skeleton whose 200ms have not passed yet is already in the page but invisible (`at-loading-hold`), so its space is reserved.
- Every page fades in over 150ms when the router puts it in the content area (`.content > *` in `loader.css`).
- The content of a tab fades in the same way whenever a tab is chosen, wherever the tabs are: the sibling after a tab strip, or a `role="tabpanel"`, in `loader.css`. A list that swaps its body under one strip is keyed by the tab so that it mounts again.
- A dialog fades in over 150ms with its backdrop while its panel rises 8px over 180ms (`dialog[open]`).
- A dialog that closes fades out over 120ms. `installDialogExitFade` in `apps/admin/src/utils/dialog-exit-fade.ts` leaves a still, unreachable copy behind while it does. It is skipped for reduced motion.
- A notice that is in a dialog when it opens comes in with the dialog instead of sliding by itself.
- App start waits until the mark's tick has finished drawing (about 0.65s after the splash appeared, skipped for reduced motion), then fades the loader out over the already mounted app (250ms) instead of cutting to it.
- The splash, `PageLoader` and `SectionLoader` share one animation clock (`loaderElapsedMs`, aligned with the splash in `main.tsx`). The tick keeps drawing, and a panel's ring keeps turning, when one replaces another instead of restarting.

Rules:

### A failed load is an error state with Retry

- A failed load is an error state with Retry (`EmptyState`, see [feedback-and-errors.md](feedback-and-errors.md)), never an empty state such as "No attendees yet". Announce every failed load the same way, as an alert, with one of:
  - `<EmptyState variant="error">`. It carries the glyph an error has everywhere else, `circle-x` in the error colour, unless an `icon` is given, so that a failure is never taken for an empty list.
  - a `Notice` with `role="alert"`.
  - for a compact line inside a card or a dropdown that has its own layout, `role="alert"` on its container.
- `Notice` and `Toast` always had the error glyph. A failure that is a text of its own carries it through `FailureIcon` (`apps/admin/src/components/FailureIcon.tsx`): the one-line hint `RetryHint` (inline before the message), the Identity editor's load error and the log console's (a large one over the message, `failure-icon--large`), the notification bell's, and the application's own error screen. A new one of these starts with it too.
- A failure in a card is the placeholder above, never a line of text with a button under it, which reads as unfinished.
- The Retry of a failure is a plain small `Button` where there is a block for it. In a one-line hint it is a word at the end of the sentence that still reads as an action: link colour, semibold, a refresh glyph and a tint on hover, and no underline (an underline is a link's and looked like a hack).
- An empty list without data stays a plain `EmptyState`, which is only a status.
- When the visible message lives in something that exists only while it is open (the Attendees Filters panel), an always-mounted, visually hidden `role="alert"` says it as well. It is then heard when it happens, not only when the panel is opened (`CatalogFailureAnnouncer` in `AttendeesTable.tsx`).

### A Retry inside a form or dialog

- A Retry inside a form or dialog (`Notice` with an `action`) reruns only the request that failed, never the whole dialog.
  - What the operator has typed and the other requests' results stay.
  - The error and its `Button loading` stay on screen until the answer is in. The button stays busy for at least 400ms (`useMinimumBusy`), so a retry that fails again at once still shows it ran.
  - The form is not held back or covered again (only the first load of a dialog is gated).
  - A recovery that says "reopen the dialog" is not a Retry.

### A Retry that fails again must be announced

- A Retry that fails again with the same message must still be heard by assistive tech, and the focus it had must not fall to `<body>`.
- Pass the flag you give the Retry button as `loading` to its `Notice` as `actionBusy`. When the retry ends with the error still there, `Notice` mounts the message afresh (never the button), so the live region announces it again.
- Focus handover needs no code of its own in a dialog. When the focused control leaves a dialog (the Retry once it worked), `useModalFocusTrap` moves focus to the dialog's first control. A control that is only disabled while it works gets focus back when it is enabled again.
- A popover built on `useDropdownMenu` (a menu, a filter panel) does the same through the shared `useFocusRecovery`.
- Outside a dialog the same holds for the one-line "could not load" hint beside a field. Use `<RetryHint>` (`apps/admin/src/components/RetryHint.tsx`) with the `useRetry` hook (`apps/admin/src/hooks/useRetry.ts`) for the request it re-runs.
  - A Retry keeps the error and its busy button on screen until the answer is in. A hint that goes away on the click takes the focus with it.
  - Only a retry's own run is busy, never the first load that failed.
  - A repeat failure is announced again.

### A Retry keeps the error and its busy button on screen

- A Retry of a failed load keeps the error and its busy button on screen until the answer is in, wherever the load is: a settings panel, the console of System logs, the Audit and Security lists, a Health check report, the Users lists, the Archiving list, the attendee page, the Account page.
- `useRetryKeepingError(error, run)` (`apps/admin/src/hooks/useRetryKeepingError.ts`) gives:
  - the error to show (the one that was there, while the request runs again and has already cleared it);
  - `retrying` for the button's `loading` (400ms at least);
  - `running` for the placeholder to stay away.
- Without it the click replaces the error with a placeholder (the Retry and its focus go) or, worse, with "No entries yet" for a load that has not answered.
- When the retry works, the error and the Retry that holds the focus go away. `useRetryFocusHandover(retryRef)` (`apps/admin/src/hooks/useRetryFocusHandover.ts`, what `PanelLoadError` uses) moves the focus to the tab panel.
- A message that a retry did not clear is mounted afresh (`useBusyEndCount`, `key`) so a live region says it again. `EmptyState` takes an element as its `description` for that.
- A live view (System logs, the Audit and Security lists) loads its first snapshot, or the one after a failed one, as a placeholder of its own shape: lines in the dark console, rows in the list.
  - The placeholder is held for 200ms, "Taking longer than usual" after 8 seconds, and the 30 second limit applies to a load somebody is waiting for, never to a silent poll tick.
  - A changed filter or page keeps the lines or rows on screen in a `RefetchRegion`. A changed filter that fails replaces them with the error.

### Data on screen does not disappear while it is refetched

- Data that is already on screen does not disappear while it is refetched. Saving something must not unmount the page it was saved from.
- When refreshes can overlap (every action on the page ends in one), drop an answer that is no longer the latest request, so an older snapshot never replaces a newer one (`accountRequestRef` and `sessionsRequestRef` in `AccountPage.tsx`).
- What an action has just saved becomes the baseline before the refresh, so a refresh that fails does not make it look unsaved.

### A busy button keeps keyboard focus

- A busy button keeps keyboard focus. `Button loading`, `IconButton loading` and `MoreActionsMenuItem loading` are `aria-disabled`, never `disabled`, and swallow the click (so no second run, no form submit, nothing reaches a clickable parent).
  - `IconButton loading` is an icon-only button: a spinner takes the icon's place, and `loadingLabel="Marking…"` is its name while it works.
  - Why: browsers drop the focus of a button that becomes `disabled`, so a keyboard user would lose their place the moment they pressed it and not be back on it when the work ends.
- Do not make the control `disabled` yourself while it works. Do not put your own `disabled={busy}` on a raw `<button>` that starts an action. A `disabled` passed together with `loading` is ignored for as long as it is busy.
- A link-style `<button className="link-btn">` has no kit component. It keeps `disabled` for what cannot change (no permission). While it works, set `aria-disabled` and return early in `onClick`.
- A button that is only disabled because another control is busy (the one the user pressed is a different one, or its menu has closed) may keep `disabled`. The ratchet below lists those, each with its reason.
- A button that is off only because it sits at the end of its range, or while the next page loads, takes `aria-disabled`, never `disabled`. Examples: a pager's Previous on the first page, Next on the last (`PaginationFooter`, the Attendees list and the notes pager).
  - The button the user just pressed is the one that turns off on the same commit.
  - `Button` swallows the click of any `aria-disabled` button and draws it dimmed with a full-strength focus ring.
- A list that is fetched page by page keeps its `PaginationFooter` mounted while the page loads and passes `busy` (the rows stay on screen, dimmed). A footer hidden behind `!loading` unmounts the pressed button, and its focus with it, whatever its attributes.

### One busy flag per action

- One busy flag per action. Two buttons that can run independently must not share one `loading` state.
- A busy button never changes width.
  - A button with an icon reserves room for both labels. A `loadingLabel` longer than the label at rest ("Save" → "Saving…") would make it wider than it needs to be all the time. Give one only when it is not longer ("Send tickets" → "Sending…"). Otherwise leave it out and let the spinner replace the icon.
  - A button without an icon is covered by the spinner while it works. Its `loadingLabel` is only spoken (it takes no room), so a short label such as "Export log" is as wide as its text.
  - A row in a More actions menu swaps its text instead of reserving both. The menu is as wide as its widest row, so a longer busy text would widen it while the job runs and shrink it afterwards.
- `apps/admin/test/styles/loading-label-length.test.ts` checks it.

### Reserve the final size

- Reserve the final size (`SectionLoader minHeight`, not less than 8rem so the line and the 8s message fit under the ring, or a `Skeleton` of the same shape) so nothing jumps when the content arrives.

### The spinner takes the colour of its parent

- The spinner draws in the colour of its parent (the brand colour by default), so it also works on primary buttons.
- The logo is only for a whole screen (`PageLoader`). Never use it in a card, a dialog or a button: repeated in every card it is too much, and its drawn tick looks like a checkbox the user is meant to tick.
- A panel gets a `SectionLoader` (a ring) at most once per view. A view with several cards gets a `Skeleton` in each card, never several rings. Anything small gets a `Spinner`.

### Loaders say what they are waiting for

- `PageLoader` and `SectionLoader` always say what they are waiting for. The required `label` ("Loading sessions", without an ellipsis) is shown as a line under the mark or ring ("Loading sessions…"), in the app's own text style: the page font at 16px medium in the dark text colour, like the title of an empty or error state.
- The 8s message under it is --text-secondary, because muted grey is too faint on the page background.
- Other loading text is for assistive tech (`aria-label`, `aria-busy`). The only other visible text is the 8s message, the label of a busy button, the inline "Checking…" of a door action, and the row inside a list of remote options.

### Reduced motion

- `prefers-reduced-motion` slows the loaders and stops the shimmer. It never freezes them completely.

### Icons stay invisible until the font has loaded

- Icons (`<i className="ti ti-…">`) are glyphs of a ~460 kB font. They stay invisible, keeping their room, until it has loaded (`apps/admin/src/utils/icon-font.ts`, called from `main.tsx`). A slow connection then never shows them as empty boxes next to the SVG icons that are already there.
- Do not add a `<link rel="preload">` for the font to `index.html`. Measured on Slow 4G it competed with the script and stylesheet and delayed the start of the app by about 2 seconds.
- The font is requested when the app starts, while the connection is otherwise waiting for the first API answers.

### The splash and server-rendered pages

The two places that render before the bundle or without React use plain inline CSS instead (the staff CSP allows inline styles, not inline scripts). They are the splash inside `#root` in `apps/admin/index.html` and the server-rendered pages in `apps/web`.

- The splash keeps the mark, size, position, label ("Loading Admitto…"), font stack and colour of `PageLoader`, so the hand-over to React moves almost nothing. It lists Inter first and falls back to the system font until the stylesheet has brought Inter in.
- While the start loader fades out over the app, its line is hidden, because the app underneath may be waiting with a different one.
- The admin build gives every `<link rel="stylesheet">` `media="print"` (`apps/admin/build-html.ts`). A browser paints nothing until the head's stylesheets have downloaded, so on a slow connection the splash would otherwise never show.
- `main.tsx` switches the stylesheets on once they have loaded (`enableDeferredStylesheets`) and only then starts React, so it never mounts unstyled.
- The links must stay in `<head>`, ahead of the page stylesheets Vite appends there later. Of two rules with the same specificity the later stylesheet wins, and putting the main one at the end of `<body>` made base styles override page styles.

### The ratchet

`apps/admin/test/styles/loading-standard.test.ts` enforces the mechanical parts. The admin source has no other findings, so a new violation fails the test, with a hint of what to use instead. It fails on:

- a `*spin*` or `*shimmer*` `@keyframes`, and an `at-spin` animation, in admin CSS;
- `Loading…` text;
- a hand-made busy-label ternary: a "Saving…" style literal in either branch, so `!saving ? "Save" : "Saving…"` counts too;
- an `EmptyState` that shows a failed load (a Retry, or a "Could not load …" title) without `variant="error"`;
- a Retry, Retry now or Reload button outside an alert, an `EmptyState` or a `Notice` action;
- Retry or Reload written inside a raw `<button>`;
- a Retry or Reload `<Button>` whose `loading` does not follow a running state: missing, bare, a string, a constant such as `{false}`, `{true}` or `{undefined}`, a negated flag such as `{!retrying}`, one forced by an operand such as `{retrying || true}`, or followed by a `{...spread}` that may override it. The one exception is the error screen's "Reload page", which reloads the browser's page and is listed with its reason;
- a raw `<button disabled={busy}>`, unless it is listed with a reason in `DISABLED_WHILE_ANOTHER_ACTION_RUNS` (it is not the busy control).

The test reads the shape of the code, not what a name stands for. That a `loading` really is the retry's running state is shown by the screen's own test of its busy Retry.
