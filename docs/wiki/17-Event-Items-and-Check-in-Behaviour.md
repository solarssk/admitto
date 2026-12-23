# Event Items and Check-in Behaviour

**Audience:** Event Managers · **Required role:** Administrator · **Feature status:** ✅ Available · **Last verified:** Admitto 0.6.4

## 🎯 What this page helps you do

Configure items handled at the entrance and the supported behaviour of the event's check-in screen.

## ✅ Before you start

Agree what operators will physically issue or return. Decide whether operators need a confirmation step, manual lookup, and automatic screen clearing after admission.

## 🪜 Steps

### Event items

1. Open **Event items** in the event menu. It sits just before **Check-in**.
2. New events start with an always-present **Badge** item (legacy events are backfilled). You can disable Badge, but you cannot delete it.
3. Select **Add** for any extra item and enter a short name. Edits open in a centred modal with validation.
4. Open the item and add the description or attendee content fields operators need. The fields to choose from are the ones on the **Fields** tab of the event's **Registration** page. Select-type option lists accept multi-line entry.
5. Enable **Issue on check-in** only when the item should be offered during admission.
6. Mark the item active when it is ready for event use (Active-toggle changes confirm with a toast).

### Check-in behaviour

1. Open **Event Settings**, then **Check-in**.
2. Enable **Issue badge at entry** only when the Badge item is active and has **Issue on check-in** enabled. Admitto keeps that toggle in sync with Badge's Active / Issue on check-in state so the two cannot drift.
3. Enable **Require confirmation on scan** when operators must review a preview before admission is recorded.
4. Enable **Allow manual lookup** when operators may search by attendee name or email.
5. Enable **Auto-advance after valid check-in** when the screen should clear automatically for the next attendee. When the attendee still has items to hand out, the card stays until those actions are done (desktop matches mobile).
6. Select **Save** to apply the changes - unlike Event items, these four settings are not saved individually.
7. Test the complete flow with a synthetic attendee and every required item. On check-in, operators attest with **Mark issued** / **Mark given**, not a free-form instruction.

## 🎉 Expected result

Operators see the intended item actions and check-in flow for the event, including confirmation, lookup, badge issue, and screen clearing.

## ⚖️ Important decisions

- An item action records a real issue or return; configure only actions operators should perform.
- Disabling an item does not erase its earlier issue and return history.
- **Badge** cannot be deleted; disable it when badges are not used at the door.
- **Companion** is an item Admitto adds by itself when it admits a guest who brings a companion. Only guests who have a companion are offered it at check-in, with the companion's name beside it. The operator marks it issued when the companion comes in.
- You can switch **Companion** off. If you delete it, the next guest with a companion adds it again.
- Badge automation cannot be enabled without a usable Badge item.
- Turning off manual lookup affects the check-in screen, not the admin Attendees page.
- Avoid changing these settings while operators are actively admitting attendees.

## 🔄 What changes after this action

Active items and behaviour settings become available on check-in devices. Later changes affect new operator actions; recorded check-ins and item history remain in the event history.

## 🛠️ Common problems

| Problem | What it means and what to do |
|---------|------------------------------|
| **Issue badge at entry is disabled** | Enable Badge and its **Issue on check-in** option first |
| **Badge cannot be removed** | That is expected. Set it inactive instead |
| **Operators cannot search attendees** | Review **Allow manual lookup**. Check-in search matches name and email only (not company or department) |
| **A scan stops at a preview** | Confirmation is required. The operator must confirm the attendee |
| **The result disappears too quickly** | Review **Auto-advance after valid check-in** |

**The Event items page shows a grey card, says "Taking longer than usual", or "Could not load event items"**

The page reads the event's items and its attendee fields together, because the item editor offers the fields as content for an item. A failed read of either one shows the error.

- It shows a grey card of its own shape. It stays invisible for the first fraction of a second, so a quick answer shows no flash. There is nothing to add to until it is in.
- After 30 seconds, or when the read fails, it stops waiting and shows an error with a **Retry** button. The button stays on screen, busy, until the answer is in, and the keyboard focus goes to the page when it works.
- An error that says you do not have access to the event means your role cannot see this event.
- After you add or change an item, the card stays on screen, dimmed and not clickable, while the page is read again. If that fails, the page shows the error instead of a card that may be out of date.
- **Create** and **Save** show a spinner on the button while they work.

## 🔗 Related pages

- [Custom Attendee Fields](11-Custom-Attendee-Fields)
- [Operator Quick Start](27-Operator-Quick-Start)
- [Scanning Tickets and Results](28-Scanning-Tickets-and-Results)
- [Manual Lookup and Corrections](29-Manual-Lookup-and-Corrections)
