# Loading recipes: lists, logs, reports and record pages

Read when you touch a card list, the delivery log, a modal that reads one record, a Reports tab, the Attendees list, the events picker or the attendee page. The shared rules are in [loading.md](loading.md).

---

### Lists and grids inside a card

A list or a grid inside a card whose title and actions are already there loads through `useCardLoad(list)` (`apps/admin/src/hooks/useCardLoad.ts`).

- It is built on `useListLoad`: the placeholder gate with its 8 second note, and `useRetryKeepingError`.
- A list that is enabled and has no answer and no error yet is waiting too. Its request starts in the next effect.
- A list that is not enabled, because its tab is closed, is `idle`. No timer runs for it and it draws its placeholder held, never an empty list. The 200ms and 8 seconds are counted from the request that opening the tab starts, also when the tab was left before the first answer.

What each state shows:

- First load: `RowsSkeleton`. For the image library, which loads through `usePanelLoad` because its list is also changed locally, use its own grid of placeholders, `AssetGridSkeleton`.
- Failure: `RetryEmptyState`. Its Retry hands the focus to the `.at-card` that holds the list, which stays, so the next Tab goes on from there and not from the top of the tab (`useRetryFocusHandover(retryRef, landmark)`).
- Later page: `RefetchRegion` (rows blocked and dimmed, never replaced).
- Pager: `PaginationFooter` stays mounted and passes `busy={list.refreshing}`. The page number it shows is the one asked for, so the rows on screen are those of the page before until the answer is in.

More rules:

- The wallet push history (`useWalletPushHistory`) is such a list. It is enabled only while the Wallet tab is open and read again each time it is.
- A panel with an imperative handle that refreshes its data after another card has changed it (`EventBounceIngestPanel.refresh`) draws its placeholder for the first read only and keeps its form for a refresh. It uses the `useRetry` Retry and `PanelLoadError`.
  - Its newest read owns the panel: a read that starts aborts the one before it, a save that has returned drops the reads that started before it, and leaving the panel aborts the read.
  - So an older snapshot or an older failure never replaces a newer one or a form that is on screen.
- A button that adds the result of an earlier step (Add image after the file was picked and uploaded for cropping) has a busy flag of its own. Once it has done its job (the form is empty again) it goes off with `aria-disabled`, not `disabled`, so it keeps the focus.

### Live list in a card (Communication delivery log)

A live list in a card is a card list like the others. The example is the Communication delivery log: it is read as soon as the page is there so the number on its tab is current, and refreshed every 1.75 seconds while **Live** is on.

It is built from:

- `useDeliveryLog` on `useListLoad`, and `useCardLoad` in the tab;
- `DeliveryLogSkeleton` with the real column headings, in the table's or the cards' layout, and rows as tall as the real ones;
- a `RetryEmptyState`, a `RefetchRegion`, and a `PaginationFooter` with `busy`.

Its refresh is `list.poll()` from an interval. The poll:

- Shows no sign of itself (no dimming, no `refreshing`).
- Starts nothing while a request somebody waits for is on its way. It never takes over from a page, a search or a Retry.
- Starts nothing while the previous tick is on its way. The answer of a server that is slower than the interval is applied when it comes, and the log is not asked again meanwhile.
- Has no 30 second limit of its own. A server that is slow but does answer is waited for: the limit is for what an operator waits for.
- Is abandoned when **Live** is switched off (`poll(until)`, with one `AbortController` for each stretch of Live). The tick on its way has its request cancelled and its answer dropped, so a log that says Paused is never changed by it.
- Is abandoned when a read somebody waits for starts. A Retry goes ahead of a tick that has not answered, so one that hangs never holds the next ones back.
- Is abandoned by an action that has just changed what the list reads (`poll(undefined, { supersede: true })`, which the Registration requests call after a decision). The tick on its way started before the change and would bring back what it changed, so its request is cancelled and its answer dropped, and a fresh one starts.
- Ignores its own failure. It does not even tell the connection state: `onError` is for the reads that are waited for. The fetcher is told that a request is a tick (`ListFetcher`'s `{ poll: true }`), so that a 401 on a missed tick does not hand the browser to the login page. The next read somebody waits for does.
- Replaces the answer on screen with its own, also the error of a read that failed, so a log that could not be read comes back by itself.

The rest of the screen:

- The empty states, the number on the tab and the pager follow the answer on screen.
- The pager sits outside the ladder of placeholder, error and rows. A page that fails to load replaces the rows with the error and leaves the pager that was pressed on screen with its focus, Previous being a way back. The pager is `busy` while a page is on its way (`list.refreshing || list.loading`).
- An answer whose page is gone is waited out like a first load while the page steps back (`useCardLoad(list, { alsoWaiting })`), so it never says "No matches". This covers a log that got shorter, and a page that came back with no rows although the total says it exists (which steps back one page).
- The number on the tab leaves with a list that has given way to an error. It stays away until the answer that follows is in, also through the Retry of that error, which keeps the error on screen while the answer left behind is the previous query's (`list.loading`).
- The search box asks the server, and goes back to the first page, only when its text differs from what the rows were asked with. A debounce tick that changes nothing, and a character typed and deleted again, never move the operator off the page they are on.
- **Clear filters** goes off with `aria-disabled` (it turns itself off on the press that clears the filters).
- **Export log** is `Button loading`.

### Modal that shows a record it reads when it opens

A modal that only shows a record it reads when it opens (`DeliveryDetailsModal`, `SentMessagePreviewModal`) follows these rules.

- It keeps its header from the first frame: the title and the recipient and, in the details modal, the actions of its footer that do not need the record.
- It reads the record once through `usePanelLoad` (the same 200ms, 8 second note and 30 second limit) and shows what `panelView(panel)` says:
  - the placeholder `DeliveryModalSkeleton`: the real section titles over grey pairs and lines as tall as the real ones, measured in Chrome and named for assistive tech by its status region, held invisibly for the first 200ms;
  - a `Notice` alert whose `action` is a busy **Retry** (with `actionBusy`, so a repeat failure is announced again);
  - or the record.
- The modal is keyed by the record it was opened for (`<Body key={…}>` inside the exported component). Another record is a fresh modal and its load never follows a changing prop.
- The focus recovery of `useModalFocusTrap` moves the focus to the dialog's first control when a Retry that worked removes the button that held it.

### Reports: Event day

A page whose first tab is a report with a live feed (Reports > Event day) follows these rules.

- The page is keyed by the event (`ReportsPage` renders `ReportsPageBody key={eventId}`).
- The first read of the tab is `usePanelLoad` (the 30 second limit and a Retry). `failReportLoad`:
  - tells the connection state;
  - hands the browser to the login page on a 401 (no error flashes up first);
  - remembers a 403, so that the error says the viewer has no access.
- The tab is a `<section aria-label>` that stays whatever the read is doing. `RetryEmptyState` takes its selector as `landmark`, so the focus of a Retry that worked goes there.
- The section holds one of:
  - the placeholder `ReportsEventDaySkeleton`: the tiles, the chart, the breakdowns and the log with their real titles and headings, measured in Chrome against the real report, 1329px against 1329px;
  - the error;
  - the report. Like its empty state, it sits in a wrapper (`reports-eventday__ready`, a column with the section's own rhythm) that fades in over 150ms (`at-fade-in`).
- The silent refresh that a live check-in schedules stays a fetch of its own. It applies its answer with the optimistic count it captured when it started, so a read (and its Retry) cancels it first (`cancelReconcile`). A refresh that landed after a read had reset the count would drive it negative.
- The Export menu's trigger is the control that holds the keyboard focus once the menu has closed on a click, so a CSV export shows on it: `Button loading`, and the menu stays shut meanwhile, as on Attendees. The rows of the menu are plain, because a row of a menu that closes on click is gone while it works.

### Reports: Wallets, Custom fields and Mail tabs

The other tabs of Reports (Wallets, Custom fields, Mail) are lazily loaded. Each reads its own aggregate endpoint once, when the tab is first opened, and keeps its answer while it stays mounted underneath the others (`apps/admin/src/reports/ReportsTabs.tsx`).

- The code of a report (Recharts is in it) travels with its data, in one read: `Promise.all([fetch, import(report)])` through `useReportFetch` (on `usePanelLoad`).
  - The wait then has one placeholder, one 8 second note, one 30 second limit and one Retry.
  - A chunk that cannot be loaded is a failed read, not the application's error screen.
- Do not put a `Suspense` fallback of its own in front of a tab that then loads its data. The fallback and the tab's own placeholder would each hold their 200ms, so a grey shape that had been shown would blink out and come back.
- The tab is a `<section aria-label>` that stays (`ReportTab`). It holds the placeholder, a `RetryEmptyState` with the section as its `landmark`, or the report in a wrapper, `reports-tab__report`, a column with the section's own rhythm that fades in over 150ms with `at-fade-in`.
- The placeholder is `ReportTabSkeleton`, driven by a spec of the tab's rows in `tabSkeletons.tsx`.
  - The spec has each card's real title, how many lines its description takes and what it holds: a donut, a list, a chart, a comparison or a funnel.
  - The rows are measured in Chrome against the real tab, to the pixel at 1100px.
  - A card whose title depends on the data, a custom field's name, shows a bar.
- A failure goes through the same `failReportLoad` as Event day's: the connection state hears of it, a 401 hands the browser to the login page, a 403 says that the viewer has no access.

### Attendees list

The Attendees list (`AttendeesPage` and `AttendeesTable`) is the one list that does not run on `useListLoad`, because its request depends on the page, the filters, the sort and the selection. It follows the time rules by hand.

- Every request goes through `loadWithTimeout`: 30 seconds, then the error below, never a skeleton or a dimmed list for ever. The `timedOut` flag of `reportLoadListError` tells that from the page leaving.
- The first read's skeleton has one status region, shared by the table and the cards (`AttendeesSkeletonStatus`): a visually hidden "Loading attendees" and, after 8 seconds (`useDelayedLoading` with `SLOW_NOTICE_MS`), `SLOW_NOTICE_TEXT` in view, in the same region, so it is announced too.
- A failed list is a `RetryEmptyState` on `useRetryKeepingError(loadError, loadList)`. It sits in a persistent `<section class="attendees-list-section" aria-label="Attendee list">` that also holds the table (the landmark that takes the focus when the Retry works).
  - The table must not take the error's place at the click. In "refresh" mode with no rows it says "No attendees yet" or "No matches" for a list that has not answered.
- A refetch over the rows (filter, search, page) has the 30 second limit too, but its bar does not say it is slow yet.

### Screens before an event is chosen (events picker, check-in entry)

The screens that open before an event is chosen (the events picker `EventsPickerPage` for administrators, `CheckInEntryPage` for door operators) and the start of the session (`AuthProvider`) read once. They follow the page rules without `useListLoad`.

- The request has the 30 second limit. The picker uses `loadWithTimeout`. The check-in entry keeps its own timer and abort, which a test holds to leave no timer behind.
- The loader is `SectionLoader` ("Loading events", "Loading check-in events") behind `useLoadingGate`: held invisibly for the first 200ms, kept for at least 400ms once drawn, with `SLOW_NOTICE_TEXT` as its `caption` after 8 seconds.
- What replaces it, the list or the error, fades in (`at-fade-in`, on a wrapper that stays through a Retry so that it plays once). The failed start fades in too.
- A failed read is a `RetryEmptyState` on `useRetryKeepingError(error, load)`. Only an answer clears the error, never the click. A Retry is not a first load, so the loader must not take the error's place (`loading && !failure.running`).
- The picker and the check-in entry put the loader, the error and the list in one persistent `<section aria-label>` (`events-picker-body`, `checkin-entry-body`), which is where the focus goes when the Retry works. The session start has no region to hand it to and passes none.

### Attendee page

The attendee page (`AttendeeDetailPage`) reads its record once and follows the page rules without `useListLoad`.

- `loadDetail` goes through `loadWithTimeout` (30 seconds).
  - `loadAttendeeDetailData` gives its signal to both requests, and `rejectOnAbort` ends the wait for a read that ignores it.
  - A read that is abandoned because the page was left says nothing and does not end the wait of the one that follows. StrictMode runs the page's effects twice in development.

The first read's placeholder is `AttendeeDetailSkeleton` (`attendees/AttendeeDetailSkeleton.tsx`), in the shape of the page and on its own classes, so the stylesheet lays it out at every width as it lays out the page. It draws:

- The header. Its Back is real, so a slow read can be left. Edit and More actions are bars.
- The status chips: four, and Wallet as a fifth only when the event offers a wallet platform. The event the page already has says it (`hasWalletStatusChip`, the question the page's own strip asks too), so the strip has the rows it will have at every width.
- The three tabs by their real names, the one the address asks for marked as the open one (`?tab=activity`, `?tab=notes`). Any other value is Overview, as the page reads it: `AttendeeDetailPage` passes the tab it parsed, so a deep link never shows the placeholder of a tab that is not the one that opens.
- The body of that tab:
  - Overview: the cards by their real titles over bars.
  - Activity: the rows of the log (a dot, two lines, the time and the actor, each line of text a bar in a line of the height of the text, `Line`) with the pager under them.
  - Notes: the hint in its real words, the composer as bars and one note.

Details of the skeleton:

- Bars drawn straight on the page are as light as its background, so the cards are what make them show. The two lines and one rectangle that stood here before were all but invisible.
- The header, the chips, the Profile and Event items cards, the Activity rows and pager and the Notes composer were measured against the real page in Chrome (the rows to within two pixels at 1280px and at 390px).
- A bar has a width of its own, so the columns of the page's rows that hold bars may shrink (`min-width: 0`). A bar then yields to the room there is on a phone instead of sticking out of the card.
- It has one status region: a visually hidden "Loading attendee" and, after 8 seconds, `SLOW_NOTICE_TEXT` in view, in the same region. The region takes back the page's row gap until the note is in it.

Errors and the erased view:

- A failed first read is a `RetryEmptyState` on `useRetryKeepingError(error, loadDetail)`. It sits in the page's own element, a `<section aria-label="Attendee">` that the error, the not-found notice and the loaded page share (the same key, so the element stays). That is where the focus goes when the Retry works.
- A Retry is not a first load (`loading && !detail && !failure.running`), so the skeleton must not take the error's place.
- An erased attendee's page, which the same read can end in, keeps the three tabs. `ErasedAttendeeView` takes the strip from the page, and its Activity log and Notes tabs say that the history and the notes were erased. So the placeholder is never followed by a page that has dropped them.

### Lists that are searched, filtered or paged (useListLoad)

A list that is searched, filtered or paged, or refreshed after an action, loads through `useListLoad` (`apps/admin/src/hooks/useListLoad.ts`, used by the three Users & roles tabs).

What leaves the placeholder in its place:

- Only the first load, or the load after a failed one.
- A changed query or a refresh keeps the rows (`refreshing`, in a `RefetchRegion`).

When a refresh fails:

- A refresh of the same query that fails keeps the rows and says so (`refreshError`, a `RefreshWarning` whose Retry is busy from its own click).
- What an action has just saved or deleted is applied to the rows first (`update`, with the pure changes in `apps/admin/src/pages/users/list-changes.ts`, before the `reload`). Apply only what the action knows exactly, checked against the query the list was asked with, so a person who no longer fits the filter leaves it. A refresh that fails then does not make a saved change look lost.
- When the action changed rows in a way the page cannot tell, use `reload({ keepRowsOnFailure: false })`. It replaces them with the error instead. Examples: a bulk revoke that reports a count, not which sessions; an invite, whose place in the list is the server's.
- A list that has given way to an error no longer shows its number on the tab label.
- A changed query that fails replaces the rows with the error, because they no longer answer what was asked. This holds also when a `reload` took over from a changed query that was still on its way: the rows on screen belong to the previous query.
- Each request has the 30 second limit, and an answer that is no longer the latest is dropped.

Empty states and pages:

- The empty states describe the answer on screen (carry `filtersActive` in the fetched value), never the search still on its way.
- They sit inside the `RefetchRegion` too, so a refetch that starts from an empty state is blocked, dimmed and announced like one that starts from rows.
- An answer with no rows although there are some, because the page it was on is gone (`pastTheEnd`), is waited out like a first load while the list steps back to the page that exists. It never says "No …".

Failures:

- `ListFailure` shows a failed load or refresh. It is given the title.
- A failed load is a `RetryEmptyState`: the glyph over a title, the message and a Retry that stays on screen, busy, until the answer is in. The Retry hands the focus to the card when it works. This is the placeholder of every failed load.
- So the three tabs and the Archiving list go through `useCardLoad(list)` (with `{ alsoWaiting }` for a page that is gone).
- The placeholder is not drawn while a Retry runs.
- The tab's number leaves with the error and stays away until the answer is in. Use `failure.error`, not `list.error`, which a Retry clears.
