# Time display in the admin SPA

Read before a screen shows a time: a timestamp, a "last updated", a "Today 14:05".

---

Staff read these screens together, on calls and in screenshots. A time has to be the same text for everyone who looks at it, wherever each of them sits. So the viewer's own time zone does not decide what a screen shows, except in the few places listed below.

## Which time to show

First, which kind of screen it is. An **event screen** is any page under an event: Registration, Attendees, Communication, Imports, Reports, Event settings and the event Overview. A **system screen** is outside any event: the audit log, the system logs, the health check, notifications, sessions, role assignments and the account page.

| The screen is | Show | Use |
|---|---|---|
| An event screen | The event's own clock with its offset, in a cell, a sentence and a notice alike: "24 Nov 2026, 07:57 UTC+1". The tooltip names the other clocks, one to a line: UTC, and the clock of the person who acted when Admitto stored their zone ("Guest's zone: 01:57 (America/New_York, UTC-5)") | `EventTime` in a screen, `formatEventDateTime(iso, event.timezone)` in a text |
| A system screen | UTC: "13:00 UTC". A table of logs puts a UTC time on top and a line under it with the actor's zone when it is stored; where none is stored a table shows the viewer's zone labelled "Your local time", or no line | `formatUtcDateTime(iso)`, or `formatUtcPrimaryTime(iso)` with `ActorOrViewerLocalTimeLine` |
| A fact about the event: its own date, a check-in time, a report that groups by day | The date as it was set, or the time in the event's zone with its offset. It is the clock of the first row | `formatEventCalendarDate(event.date)`, `formatEventDateTime`, `formatEventTime` |

Why the event's clock: the guest form, the check-in and the reports already read on it, so staff, guests and the door share one clock for an event. It is a way of reading, not a claim about where something happened, so the tooltip gives the clock of the person who acted, and UTC. An event can be far from the people who work on it; those clocks are one hover away. A hover does not exist on a phone, so a screen that needs a clock other than the event's shows it in its text.

The helpers add the offset or "UTC" to a time. A date alone has none. The event's own date is a calendar day stored as noon UTC, so it goes through `formatEventCalendarDate`, never through a zone: in a zone far east of UTC a zone would show the next day.

**Still on the older rule:** the Attendees pages, the delivery log, the import and wallet push histories, the Event settings panels and the Overview. They show an action in the zone Admitto stored for it, else UTC (`formatActorTime`). Do not copy that into a new screen. Each pull request that moves a group deletes its name from this list.

## How a time looks

One look for every time, from one stylesheet (`apps/admin/src/components/time-stack.css`). On an event screen a time is an `EventTime`, which wears this look and puts the other clocks in its tooltip. A time with a line under it (a system screen's table of logs) is a `TimeStack`: the primary text, then `ActorOrViewerLocalTimeLine`, or a `LocalTimeLine` of your own when the text under it is not the actor's zone or the viewer's. A time that is only text wears the class `time-text`. Both are in the body font of the row with tabular digits, so a column of times lines up. The zone at the end of a time ("UTC", "UTC+2") is the quiet part: smaller and grey, in its own element (`TimeWithZone`, which `TimeStack` and `TimeText` use), so three capital letters do not catch the eye before the digits do; the text is the same string. Inside a `Notice` the zone is a word of the sentence and keeps its colour and size (one rule in `time-stack.css`). In a test a time is found with the matcher `timeText` of `test/test-utils.tsx`, as its text is in two nodes.

A time is never monospace, and never a hand made "subdued" line: the logs, the timeline and Reports once showed a time in monospace while the sessions did not, and the same moment looked different from one screen to the next. `test/styles/time-look.test.ts` fails on a rule for a selector about a time, a date, a clock or a stamp that sets a monospace font.

## Where the viewer's own zone is still read

The scan in `time-zone-standard.test.ts` lists each such read it finds, with its reason. They are of four kinds:

- A screen read live by the person who just acted: a check-in screen read by the operator who is scanning, a test mail or a health check they have just run.
- The secondary "Your local time" line under a UTC time.
- A default or a unit, not a displayed time: the zone offered first for a new event, Fahrenheit or Celsius, a 12 or 24 hour clock.
- The Recent activity feed on the Overview. It groups its rows under "Today" and day headings in the reader's own zone, and a row that arrives live carries this browser's zone. Every other row follows the rule above.

## What checks this

`apps/admin/test/locale/time-zone-standard.test.ts` is a ratchet with four rules. It fails on:

- a read of the viewer's zone: `getBrowserTimeZone()`, any `.resolvedOptions()` call, `viewerLocalTime()`;
- an `Intl.DateTimeFormat`, `toLocaleDateString` or `toLocaleTimeString` call with no `timeZone` option;
- a zone argument with a fallback other than UTC, such as `actorZone ?? eventZone`.

Its list of exceptions gives the reason for each finding that remains. An entry that no longer matches the code has to be lowered or removed. The scan reads the code as a syntax tree and sees the spellings that its self-test lists, so it guards against drift and is not a proof.

`apps/admin/test/locale/locale-coverage.test.ts` fails on a raw `toLocaleString`, `toLocaleDateString` or `toLocaleTimeString` call outside a short list of files.

To test a time, render it under two browser zones (mock `getBrowserTimeZone` to return each) and expect the same text, as the Wallet card test in `AttendeeDetailPage.walletActions.test.tsx` does. That catches a call of `getBrowserTimeZone`; the scan catches the other spellings. For a time built with `Intl.DateTimeFormat`, check the zone the formatter names, as the chart test in `WalletsReportsTab.test.tsx` does.
