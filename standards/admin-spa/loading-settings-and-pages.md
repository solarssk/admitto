# Loading recipes: settings panels, editors and whole pages

Read when you touch a settings panel, a modal editor, Event settings, Communication, Overview, Requirements, the Account page or the event deep link. The shared rules are in [loading.md](loading.md). The Registration page and the Registration tab of Event settings are in [loading-registration.md](loading-registration.md).

---

### Settings panel

A settings panel fills its form from a first load that goes through `usePanelLoad` (`apps/admin/src/hooks/usePanelLoad.ts`). It is built on `useListLoad`, so it has the same 30 second limit, "Taking longer than usual" after 8 seconds and Retry.

The sequence:

1. Nothing for the first 200ms.
2. Then a `SettingsPanelSkeleton` with the panel's own cards: their real titles, and a label and a control per field, sized by measuring the panel in Chrome (`intro`, `fields`, `columns`, `controlHeight`, `rows`, `rowHeight`).
3. Then the form, fading in.

A failed load is a `PanelLoadError` and is not also a toast. It is a card with a `Notice` alert: what failed and why, and a Retry that is busy, with the error kept on screen, until the answer is in.

Focus after a retry that works:

- That card and the Retry that holds the keyboard focus go away, and a browser would drop the focus on `<body>`. So `PanelLoadError` moves the focus to the `role="tabpanel"` the panel sits in.
  - It gives the panel `tabindex="-1"` when it has none, and acts only once the form is mounted.
  - Focus that is anywhere else by then, or that was never on the Retry, is left alone.
- A screen reader then says the tab panel's name and the next Tab goes into the form. So a settings panel must be rendered inside a tab panel.

Load and save:

- `fetch` takes the `signal` and returns the data. `apply` puts it into the panel's own state with only the newest answer. Neither needs to be stable. A request that ignores its signal still stops being waited for after 30 seconds (`rejectOnAbort`).
- `retry` is for a failed first load only. A panel that is loaded is never reloaded under its form.
- The Save button of `SettingsFooter` is `Button loading`. Its label does not change, and "Uploading…" is gone: a logo upload shows its own state in its drop zone.
- Save and Reset go off with `aria-disabled`, never `disabled`. The button that has just done its job turns off on the same commit and would lose the keyboard focus.
- A list inside a panel (Archiving) goes through `useListLoad` like the Users lists, and an action applies its result first (`update`).

Skeleton shape:

- An intro that wraps is drawn as `intro: <lines>`.
- A panel whose shape depends on its data (the Mail panel, which has no Sender or transport settings cards until a transport is chosen) draws the commonest shape, with a bar for a title that is not known yet.
- A card that is shown for one event (`EventMailSettingsCard`) is a fresh card for another (`key={eventId}`), so its load never needs to follow a changing prop.

Actions and uploads:

- A panel's own actions (Test connection, Send test, each recipient's test) are `Button loading` or `IconButton loading` with their own flag, like any other. A button that has an `aria-label` of its own gives a busy one too ("Sending test (webhook)").
- A file on its way (a logo in `LogoUploadZone`, a font in a `FontFamilyModal` row) is shown where the file is chosen, not as a changed label.
  - Show a `Spinner` in place of the icon. An empty drop zone is just its spinner, since its invitation to drop a file would be wrong. A zone that shows a logo keeps it and only gets the bar.
  - For a zone, add a `TopProgressBar placement="container"` along its top edge. It is indeterminate: `fetch` reports no upload progress.
  - Say the status once for assistive tech. Use a visually hidden status outside the zone, because the zone is a `role="button"` whose children a screen reader flattens. The zone is named "Uploading logo", `aria-busy` and `aria-disabled` meanwhile. Its Replace image and Edit image buttons use `aria-disabled`, never `disabled`. For a font row, use the spinner's own label.
- The button of a dialog that runs the work (Apply in `CropImageModal`) is `Button loading`.

### Modal editor that fills its form from a record

A modal editor that fills its form from a record it reads when it opens (`CfAccessEditor`, and `IdentityProviderEditor` in edit mode) follows these rules.

- It keeps the modal's own header, with its real title and subtitle, from the first frame.
- It draws the form's own cards as the placeholder (`IdentityEditorSkeleton` in `apps/admin/src/identity/`): the cards with their real titles, a label, a control and a hint per field, sized by measuring the real form in Chrome, held invisible for 200ms, "Taking longer than usual" after 8 seconds.
- The Cloudflare Access editor loads through `usePanelLoad`.
- The provider editor loads through `useProviderLoad`: the same 30 second limit, a 404 is `not_found`, each run owns its `AbortController`.
  - Its state belongs to the provider id it was reached for. A changed id is the placeholder from the very render that has it, and covers the form of the previous provider.
- A failed load is `IdentityEditorLoadError` with a busy Retry. The modal's focus handling (`useModalFocusTrap`, re-run when the view changes) keeps the focus in the dialog when it works: on its first control, the Close button, not in the form.
- A 401 on a load hands the browser to the login page (`redirectToLogin` in `identity/loginRedirect.ts`), so no error flashes first.
  - `orLoginRedirect` wraps a load that goes through `useListLoad` or `usePanelLoad`, and never answers.
  - The scope lookups of the mapping repeater, read after the editor's record, pass `redirectOnUnauthorized` to `useEventOptions` and `useOrganizationOptions` for the same reason.
- A screen that is not an in-page tab (the Identity routes) still wraps its content in a labelled `role="tabpanel"`, so that `useRetryFocusHandover` has a panel to hand the focus of a Retry that worked to.
- An optimistic change that the server may not have taken (a provider's enabled switch) reconciles with `reload({ keepRowsOnFailure: false })`. A refresh that fails too then shows the error and not the unconfirmed value.

### Event settings: tabs that each read their own data

A page whose tabs each read their own data (Event settings) follows these rules.

- It keeps its header and tabs on screen from the first frame (`EventSettingsHeader`).
- It reads the record the whole page needs once, through `usePanelLoad` in a body keyed by the route's id (`EventSettingsPage` renders `EventSettingsPageBody key={eventId}`). Another event is a fresh page, and its first load never has to follow a changing prop.
- Until it has answered, the open tab draws a `SettingsPanelSkeleton` of its own cards (`EventSettingsSkeleton`).
  - The Location, Check-in and Mailing tabs reuse the cards their own panel draws, so the two placeholders look the same.
  - The other tabs are hand-sized cards. General, Location, Ticket types, Check-in and Danger zone were calibrated against the real tab in Chrome.
- A failed read is a `PanelLoadError` inside a labelled `role="tabpanel"`, never a toast and a blank page.
- When the Retry works, the page replaces the error entirely. A focus that has fallen to the page when the error goes (nothing holds it: it was on the Retry) is handed to the page's open tab panel by the page itself, not by `PanelLoadError`, whose own panel is gone with the error. That is `useFocusAfterPageRetry`, below, which leaves focus that is anywhere else alone.
- A reload of the same record after an action (archive, restore, the bulk Danger Zone actions) is `load()`. The page is on screen then, so a failure of it is a toast and the page stays. A 403 or 404 still turns it into "Event not found", as it always did.
- A tab's own panel (`CheckInBehaviourPanel`, `LocationSettingsPanel`) loads through `usePanelLoad` the same way, in a body keyed by `eventId`.
- A list inside a card whose title and actions are already there (`TicketTypesCard`, the Identity providers) shows `RowsSkeleton` (rows of the height of the real ones) and a `RetryEmptyState`, never an empty list before the answer.

### Pages whose first read gates every tab (Event settings, Communication)

A page whose whole first read gates every tab (Event settings, Communication) shares its error and hand-over code.

- `PageRetryPanel` (`components/PageRetryPanel.tsx`) is the labelled tab panel that holds the error. It notes, when the error goes, whether the focus was inside it.
- `useFocusAfterPageRetry(failed, settled, rootRef, errorHadFocusRef, targets)` (`hooks/useFocusAfterPageRetry.ts`) hands the focus to the first existing target (the open tab's panel, the selected tab button, the Back button) only when it was, because the page replaces the error and `PanelLoadError`'s own panel is gone with it.
- The header and the tabs are one component used by the placeholder, the error and the page (`EventSettingsHeader`, `CommunicationHeader`), so they never remount.
- A page keyed by its route's id (`CommunicationPage` renders `CommunicationPageBody key={eventId}`) must also make what was still on its way for the previous id stale when the id changes.
  - Bump the sequence numbers that those guards compare (`saveSeqRef`, `metadataSaveSeqRef` and the other seq refs) in the cleanup of the body. Otherwise a save that finishes after the switch still toasts, because the old instance never sees the new id.
  - The cleanup bumps them only when the route is on another id. `CommunicationPage` keeps the current one in a ref that a layout effect sets, which runs before the old body's cleanup.
  - A navigation straight to another event's other page unmounts the page without re-rendering it. The address bar tells that the router has already moved (`addressBarIsOnAnotherEvent`).
  - So an operator who has just left the page for another page of the same event, or for a page that belongs to no event, still hears how a save or a delete ended.
- A lazily loaded editor's `Suspense` fallback is the editor's own card as grey shapes (`TemplateEditorFallback`, which gates itself with `useLoadingGate`), not a spinner.

### Dashboard: the event Overview

A dashboard that reads one answer for the whole page and refreshes itself (the event Overview) follows these rules.

- The frame that comes from the event (the header, the archived notice and its restore dialog) stays on screen whatever the body is doing.
- The body sits in a `<section aria-label>` that stays. `PanelLoadError` takes its selector as `landmark`, so the focus of a Retry that worked goes there.
- The body is one of three things:
  - The placeholder `OverviewSkeleton`: the KPI tiles with their real labels and a grey bar for each count, the countdown real because it comes from the event, the cards with their real titles. Measured in Chrome against the real page, 939px against 938.5px.
  - The error: one `PanelLoadError`. Never dashes, "No activity yet" or an add prompt, which would pass for an event with nothing in it.
  - The page, which has its answer, so no card needs a loading or an unavailable branch (`assertPresent`). It sits in a wrapper (`overview-stack__page`, a column with the stack's own rhythm) that fades in over 150ms (`at-fade-in`).
- The first read is `useListLoad` with `useCardLoad` (the 30 second limit and a Retry).
- The refresh every 30 seconds and the one after a live signal are `poll()`: silent, with no time limit. A refresh that fails changes nothing on screen. One that works after a failed first read replaces the error by itself.
- The fetcher reports every failed request to the connection state, ticks included, because a session that ended must still send the browser to the login page.
- The page is keyed by the event (`EventOverviewPage` renders `EventOverviewPageBody key={event.id}`). The effect that records which event it shows clears it on cleanup, so a restore or a save that finishes after the route moved touches neither the layout nor the page.
- The Save and Add of the Pinned note, contact and link dialogs are `Button loading` with the label they have at rest ("Saving…" is longer than both). Cancel is `disabled` while they work.

### Page of cards gated by one read (Requirements)

A page of cards that the first read of the whole page gates (Requirements: the event's items and its custom fields, read together, since the edit drawer needs both) follows these rules.

- It is a wrapper that renders a body keyed by the route's id (`RequirementsPage` renders `RequirementsPageBody key={eventId}`). Another event is a fresh page, with no state to reset in an effect.
- Its read is `useListLoad` with `useCardLoad`: the 30 second limit, "Taking longer than usual" after 8 seconds, a busy Retry that keeps the error on screen.
- The header stays. A `<section aria-label>` stays whatever the read is doing (`RetryEmptyState` takes its selector as `landmark`, so the focus of a Retry that worked goes there). It holds one of:
  - The placeholder `RequirementsSkeleton`: the cards with their real titles and column headings over rows in the real cells, so that the stylesheet's own row height applies. Measured in Chrome against the real page, 630px against 630px at 1100px. It has no button to add anything to before the read has answered.
  - The error. A 403 says that the viewer has no access, with a Retry, since access can be granted meanwhile. A 401 goes to the login page through `orLoginRedirect` once the connection state has heard of it.
  - The cards in a `RefetchRegion`, inside an element that fades in over 150ms (`at-fade-in`).
- What an action saves exactly is applied at once (`list.update` for the Active switch).
- What an action adds, changes or deletes somewhere the page cannot tell is read again with `reload({ keepRowsOnFailure: false })`. The cards stay, blocked and dimmed, while it runs. A refresh that fails replaces them with the error, since they may be wrong.
- A dialog's button that starts the work (Create in Add item, Save in the item drawer) is `Button loading` with the label it has at rest ("Creating…" and "Saving…" are longer).
  - It goes off for a reason of the form with `disabled`. A `disabled` passed with `loading` is ignored while it is busy.
  - The field that Enter submits is `readOnly` meanwhile. The submit handler ignores a second submit while it works, because Enter does not go through the button, which swallows a click.

### Account page

The Account page (`AccountPage`) reads its account, its sessions and its notification preferences once, each with the 30 second limit.

- A failed read keeps its error and a busy Retry on screen (`useRetryKeepingError`).
  - The gate does not count a running Retry as a wait.
  - The cards follow `failure.error`, not `error`, which a Retry clears while the older answer is still held. A stale list or an empty grid is then never shown meanwhile.
- The errors of the sessions and the notifications are a `RetryEmptyState` inside their card, which stays, so the focus goes to the card when the Retry works.
- The error of the account itself gates every tab. It is a `RetryEmptyState` in a `PageRetryPanel`, and the focus goes to the open tab's panel (`useFocusAfterPageRetry`). It sits inside the one element (`pageRef`) that holds the placeholder, the error and the page.

### Event deep link (EventLayout)

The event of a deep link (`EventLayout` in `App.tsx`, when the navigation did not hand the event over) is read once. It follows the page rules without `useListLoad`.

- The read goes through `loadWithTimeout` (30 seconds).
  - `rejectOnAbort` ends the wait for a read that ignores the signal.
  - Leaving the page, or moving to another event, aborts it and says nothing. So does the first run of StrictMode's double effect.
- The loader is `PageLoader` ("Loading event", from the first frame). It has `SLOW_NOTICE_TEXT` as its `caption` after 8 seconds, counted again for another event (the restart key of `useDelayedLoading`).
- The status of a failure decides what it means:
  - A 401 hands the browser to the login page (`redirectToLogin`, no error flashes first).
  - A 403 or 404 goes to the picker: the event is not there for this viewer.
  - Anything else, the 30 seconds included, is a `RetryEmptyState` on `useRetryKeepingError(loadError, loadEvent)`. It sits in a `shell-loading at-fade-in` box that stays through a Retry, with a **Back to events** button below it (there is no shell yet, so no menu to go back with).
- No focus is handed over when the Retry works: the whole shell replaces the error, as it does at the start of the session.
