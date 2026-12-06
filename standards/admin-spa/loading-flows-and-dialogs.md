# Loading recipes: step flows, dialogs and lookups

Read when you touch the send panels, Add attendee, Import, the setup wizard, the custom field editor or any dialog that offers options from its own lookup. The shared rules are in [loading.md](loading.md).

---

### Panels with two independent actions (send panels)

- A panel with two buttons that start independent actions (Count recipients and Send in the two send panels) has one busy flag for each.
  - Each button is `loading` for its own action (`loadingLabel` only when it is not longer than the label at rest).
  - The other button is `disabled`, which is right because it is not the one that holds the focus.
- The control that holds the keyboard focus goes away with the step it started:
  - Send, when the progress replaces the form;
  - Stop, when the result replaces it;
  - Send another, when the form replaces it.
- Those three report that they hold the focus (`useFocusHandover`, `onFocus`). The focus then moves to the next step's first control (Stop, the status that says a Wallets message is on its way, Send another, the checked recipient card) once the step has changed. It moves only when it has really fallen to the page by then, so an operator who has moved on is left alone.
- Nothing else in the panel is a step. A recovery that took any control that goes away (`useFocusRecovery` on the panel) would throw the focus to the top of the panel when an attendee chip is removed or a list closes.
- The create and edit dialogs of a template follow the plain rule:
  - **Create** and **Save** are `Button loading` with the label they have at rest.
  - The dialog that edits one tells Save from Delete by what the operator started (`pending`, since the page's busy flag covers both).
  - A field that Enter submits goes `readOnly` while it works, since a `disabled` field loses the focus.

### Add attendee dialog

- The Add attendee dialog (`AddAttendeeModal`) reads the ticket types and the custom fields as it opens. The form appears as one piece once both are in.
  - Its fields are in the dialog but invisible, so it has its size. `FieldsSkeleton` is drawn over them after 200ms and kept for at least 400ms.
  - Each read has the 30 second limit of its own and ends in an error with a Retry that reruns only that read.
- The placeholder has one status region, `add-attendee-modal__loading-status`: a visually hidden "Loading attendee form" and, after 8 seconds of the first wait, the shared `SlowNote`.
  - It sits between the fields and the buttons, not in the skeleton. The skeleton has exactly the size of the fields and cannot make room for a line.
  - The 8 seconds are counted again for each opening and each event: `useDelayedLoading(open && firstLoad, SLOW_NOTICE_MS, eventId)`. A close that left a read unfinished must not keep the old count running.
- The check-in history works the same way.
  - The placeholder of `CkRecentScans`, in the sidebar (`ScanHistoryList`) and in the phone camera view (`CameraOverlay`), has a status region (`ck-recent__loading-status`: "Loading recent scans" and the note after 8 seconds).
  - On the dark overlay the note takes the light text of its neighbours (`.ck-overlay__aside .slow-note`).
- A failed first load of the history is a `Notice` with a busy Retry (`ScanHistoryError`). Where the keyboard focus goes when that Retry works depends on the screen:
  - The page puts it on the scan field (`CheckInPage`, when the status goes from error to ready and the focus has fallen to `<body>`). It does this straight away, not through `focusScan`, which waits for an animation frame and would pull back an operator who moved on in it. Why: a keyboard-wedge scanner types into whatever holds the focus, and a focus that fell to the page would swallow the next scan.
  - The phone camera view has no scan field, so it hands the focus to its list (`landmark=".ck-overlay__aside"`, `useRetryFocusHandover`).

### Import: a flow of steps with a long job

A page that is a flow of steps with a long job (Import: choose a file, Validate, Commit) follows these rules.

- One busy flag for each action (`validating`, `committing`). Each shows it on its own button (`Button loading`), none longer than its label at rest:
  - **Validate file** and **Re-validate** say "Validating…";
  - **Commit import** says "Importing…".
- What cannot be used meanwhile and is not the busy control stays `disabled`: Re-validate while Commit runs, Commit while Re-validate runs, the switches, the remove-file chip.
- Neither action reports progress (the file goes to the server, and the commit is a job that is polled). The card of the file runs an indeterminate `TopProgressBar placement="container"` from the click, named for what happens ("Validating file", "Importing attendees"), with no 200ms hold: the operator has just asked for it.
- The Validate button is replaced by the summary and the Commit button by the done step, so both report that they hold the focus (`useFocusHandover`).
  - The focus moves to the summary's title or the done step's title (a `span` or a heading with `tabindex="-1"`), and from **Import another file** to the drop zone.
  - It moves only when it has really fallen to the page.
- The page is a body keyed by the route's id (`ImportPage` renders `ImportPageBody key={eventId}`). Another event is a fresh page, without the file, the summary or the history of the previous one.
  - A validation or a commit that was still on its way is aborted with the old body (`previewImport` takes a signal), so it never toasts, or fills a summary, on the new page.
- The history is a card list (`useListLoad` and `useCardLoad` in `ImportHistoryCard`):
  - `ImportHistorySkeleton` with the real column headings, measured in Chrome;
  - a `RetryEmptyState`;
  - a `RefetchRegion` for the refresh that follows an import, which keeps the rows;
  - a `RefreshWarning` when that refresh fails.
- The event's custom columns, a lookup of their own, are `useOptionsLoad` with `CustomColumnsStatus` (a placeholder, and a `RetryHint` when it failed). A table without the event's own columns must not pass for the whole list.

### Setup wizard: one footer for every step

A wizard whose footer drives every step (the setup wizard) has one footer for all of them. The button that holds the keyboard focus when the wizard moves on is then the same element on the next step (Continue becomes Open dashboard, Back stays Back) and keeps it. Its buttons follow the plain rules:

- **Save & Continue** is `Button loading` ("Saving…").
- Step 4's **Continue** has no busy label, because "Creating…" would be longer than "Continue" and make the button wider all the time. Its spinner covers the label, and a visually hidden status (`workStatus`) says what is happening.
- **Open dashboard** is `Button loading` ("Finishing…").
- **Back** and **Skip for now** are `disabled` while the step is being saved, since they are not the busy control. An active Back could take the wizard to another step in the middle of a save.
- **Continue** goes off for a reason of the step (the system checks have not passed, the first event's form is empty) with `aria-disabled`, never `disabled`. The button that has just moved the wizard on turns itself off on the same commit when the next step is not ready.
- These are plain `Button loading`: the test-send button of the mail step ("Sending…"), **Create event** in the New event dialog ("Creating…"), and **Continue** of the device label step ("Saving…").
- The device label field, which Enter submits, goes `readOnly` while it saves, since a `disabled` field loses the focus.

### Editor whose Save depends on a lookup (custom field editor)

An editor whose Save depends on a lookup of its own follows these rules. The example is the custom field editor, on Requirements and the Registration page: how many attendees hold each option of a choice field decides whether a rename or a removal is risky.

- Read the lookup through `useOptionUsage` (on `useOptionsLoad`, read when the editor opens, with the 30 second limit). Never turn it into a label of the Save button: "Checking usage…" is a busy-label swap.
- Each row's count is a bar in the real pill's size (`OptionsEditor` `usageLoading`).
  - It is held invisibly for the first 200ms and kept for at least 400ms once drawn. What the row says is gated on `showContent`, not only on the counts being in.
  - One always-mounted status region says that the counts are being read, once the bars are drawn. It is visually hidden, and not used for an answer that comes at once.
  - After 8 seconds it shows the shared note "Taking longer than usual" in that same region, so that it is announced too. The note is `SLOW_NOTICE_TEXT` from `useDelayedLoading(usageLoading, SLOW_NOTICE_MS)`, a visible line above the rows.
- A failed read is a `RetryHint` (busy, kept on screen, announced again). Every count says "Unknown", never "Unused". Save and the remove buttons stay off while the counts are not known.
- Save (and Create field) is `Button loading` with the label it has at rest.
- The fields that Enter submits (the label, the description, the option fields) are `readOnly` while it works, not `disabled`, which would drop the focus of an operator who pressed Enter in one of them.
- The submit handler ignores a second submit while it works. Enter does not go through the button, which swallows a click.

The System status menu follows the same ideas:

- A row that is still being checked ends in the kit's `Spinner` (`aria-hidden`, since the row's own text says "Checking…"), not an icon glyph that is spun by hand.
- The menu's trigger never says "All systems normal" before every row has answered. While no row has failed and some are still being checked it says "Checking systems…" with a neutral dot (`worstRowState` returns `pending`). A failure that is already known is shown at once. It is held invisibly for the first 200ms and kept for at least 400ms once drawn (`useLoadingGate`).
- The reads behind it that somebody waits for have the 30 second limit (`loadWithTimeout`): the first read of the checks and a Retry of it, and the first read of an event's mail transport. A tick of the 30 second poll has none.
- Checks that do not answer are rows saying "Unavailable", with a **Check again** item in the menu (its Retry).
  - It is a `role="menuitem"`, so that the arrow keys, Home and End reach it.
  - It is busy like `<Button loading>`, with `aria-disabled` and a spinner, and kept on screen until the answer is in.
- An always-mounted visually hidden `role="alert"` says that they did not answer (the panel exists only while it is open). It is a new element again when a retry ends with the failure still there. The next tick asks again by itself as well.
- The reads overlap (a tick falls due while a retry is on its way), so they are numbered (`pollRead`). An older answer never replaces a newer one. A failure of a read somebody waits for is not reported when an answer has been applied while it ran.
- A superadmin in an event has the Email sending row being checked until that event's own answer is in. The organization's status is only the fallback for a read that failed or ran out of time, never a stand-in for one on its way.

### Options a dialog offers from a lookup

The options a dialog offers from a lookup of their own (the events, the organizations of a scope picker, a short list such as Recent logins) follow these rules.

- Load them through `useOptionsLoad` (`apps/admin/src/hooks/useOptionsLoad.ts`; `useEventOptions`, `useOrganizationOptions`, `useRecentLogins` are its uses). Read while the dialog is open, each with the 30 second limit.
- The field's place is a `LookupSlot`: a placeholder of the field's size, invisible for the first 200ms. It says "Taking longer than usual" with `SlowNote` once `useOptionsLoad` reports the lookup `slow`.
  - The 8 seconds count from the request on screen. A lookup that replaces one still on its way starts its 8 seconds again.
  - The other placeholders of a lookup, Recent logins and the import's custom columns, do the same.
- A failure is a one-line `RetryHint` that reruns that lookup only.
- A failed lookup is never an empty list. "No organizations available" and "No recent logins" are for an answer that says so.
- What a lookup names (a scope chip) shows a placeholder, or the kind of thing ("Event"), while the lookup is on its way or failed. The chip's remove button is off then, since chips of a kind look alike. An id is only the fallback for a scope that an answer does not hold.
- A lookup shows nothing of an earlier answer once it starts again or fails (`useOptionsLoad` clears its items).
- When several Retry hints can be on screen, each Retry has its own accessible name (`RetryHint retryLabel`).
- The action a confirmation runs says its failure inside the `ConfirmDialog` (`errorMessage`), which sits above the dialog that opened it. A message on the dialog behind is hidden by the confirmation's backdrop.
- A save that went through in part (the profile, but not every role change) keeps the dialog open for a retry. It lets the list hear of what was saved when the dialog closes, because telling it sooner would hand the dialog a new person and reset what is still staged.
- The ticket types that the "By ticket type" recipient filter of the Communication and Wallets send panels offers are such a lookup too (`useTicketTypeOptions`). It is read as soon as the panel is there, so the field is rarely a placeholder by the time the filter is chosen. While that lookup failed, the field is there but off.

### Setup wizard: steps that read their data

The steps of the setup wizard read their data when they open. Each first read follows the panel rules inside the body of the step (`pages/wizard/WizardStepLoad.tsx`).

- `WizardStepPlaceholder` is the status region around the shapes of the step: named after what loads, invisible for the first 200ms, with the 8 second note.
- `WizardRetryNotice` is the error with a Retry that is busy while it works. It hands the focus to `.setup-wizard__body` when it worked (`useRetryFocusHandover`).
  - The page names that body after the step (a `<section aria-label>`, which is a region) so that the hand-over is announced.
  - The one-line `RetryHint` of step 4's lookup does the same through its optional `landmark`. A hint that has no region to hand the focus to, such as one in a dialog, passes none and gets no hand-over.
- What replaces the placeholder of a step (the checks, the mail form, the branding form) fades in over 150ms (`at-fade-in` on the root of the ready content, as the settings panels do).
- The system checks of step 1 are a `useListLoad`: rows with the real labels and a skeleton for each icon and result, measured against the real rows in Chrome (196px against 196px).
  - A re-run keeps the results in a `RefetchRegion`.
  - A run that fails keeps them and says so in the one notice that holds the Retry. A `RefreshWarning` beside it would be a second Retry that runs the same checks, busy independently of the first.
  - A read that failed is never a list of checks, so the step is not ready then.
- The mail and branding steps are `usePanelLoad`. A step whose form a read fills in shows no form until that read has answered.
  - A form that looks empty because the read failed is a form whose save overwrites what is stored. Show an error, not the empty form: a Save & Continue on the empty step 3 form would clear the logo.
  - So the step's save does nothing before the form is there.
- The lookup of the events that exist already in step 4 is a `useOptionsLoad` of its own. The form is there from the first frame. A failure is a `RetryHint` that reruns only that lookup. Until it works the wizard behaves as with no events, because nothing says there are some.
