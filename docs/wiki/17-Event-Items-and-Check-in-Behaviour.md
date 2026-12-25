# Event Items and Check-in Behaviour

**Audience:** Event Managers · **Required role:** Administrator · **Feature status:** ✅ Available · **Last verified:** Admitto 0.6.4

## 🎯 What this page helps you do

Configure items handled at the entrance and the supported behaviour of the event's check-in screen.

## ✅ Before you start

Agree what operators will physically issue or return. Decide whether operators need a confirmation step, manual lookup, and automatic screen clearing after admission.

## 🪜 Steps

### Event items

1. Open **Event items** in the event menu. It sits just before **Check-in**.
2. Find **Badge**. Every event has it from the start. You can turn it off, but you cannot delete it.
3. Select **Add** for any other item, type a short name and select **Create**. A name that another item already has is refused.
4. Switch an item off with its **Active** switch when operators should not see it. A new item is active at once. A toast says "Item enabled" or "Item disabled".
5. Select the pencil of the item to open its window.

<p align="center"><img src="assets/event-items-and-check-in-behaviour-1-list.png" width="896" alt="The Event items page with the items Badge and Lunch box. Badge 2 marks the Badge row, 3 the Add button, 4 the Active switch of Lunch box and 5 its pencil."></p>

6. Give the item a **Description (shown to operators)**. It appears under the item's name on the check-in card. You can also pick an icon for the card.
7. Under **Attendee data field**, tick the attendee fields to show next to the item at check-in, for example the dietary requirements next to a lunch box. The list holds the fields from the **Fields** tab of the event's **Registration** page, except sensitive ones. A field can be shown on one item only.
8. Turn on **Requires return** when the item must come back, for example a headset. The **Badge** window also has **Issue on check-in**, which marks the badge as issued when the guest is admitted.
9. Select **Save**.

<p align="center"><img src="assets/event-items-and-check-in-behaviour-2-window.png" width="594" alt="The window of the Lunch box item. Badge 6 marks the description, 7 the list of attendee fields with Dietary requirements ticked, 8 the Requires return switch and 9 the Save button."></p>

### Check-in behaviour

1. Open **Event Settings**, then **Check-in**.
2. Enable **Issue badge at entry** to issue the Badge item by itself when a guest is admitted. The switch works only while the Badge item is active and its **Issue on check-in** is on. If you turn either off, Admitto turns **Issue badge at entry** off too.
3. Enable **Require confirmation on scan** when operators must review a preview before admission is recorded.
4. Enable **Allow manual lookup** when operators may search by attendee name or email.
5. Enable **Auto-advance after valid check-in** when the screen should clear automatically for the next attendee. When the attendee still has items to hand out, the card stays until those actions are done (desktop matches mobile).
6. Select **Save** to apply the changes - unlike Event items, these four settings are not saved individually.

<p align="center"><img src="assets/event-items-and-check-in-behaviour-3-behaviour.png" width="896" alt="The Check-in tab of Event settings with the four switches and the Save button. Badge 1 marks the Check-in tab, 2 to 5 the four switches in the order of the steps, and 6 the Save button."></p>

7. Test the complete flow with a synthetic attendee and every required item. The check-in card lists the **Items to hand out**. The operator hands an item over and then selects **Mark issued**, or **Mark returned** for an item that must come back. The button records a hand-over that has happened; it does not start one.

<p align="center"><img src="assets/event-items-and-check-in-behaviour-4-card.png" width="640" alt="The check-in card of a guest with two items to hand out, Badge and Lunch box, each with a Mark issued button. The guest's dietary requirement, Vegetarian, is shown next to Lunch box. Badge 7 marks the Mark issued button of Lunch box."></p>

## 🎉 Expected result

Operators see the intended item actions and check-in flow for the event, including confirmation, lookup, badge issue, and screen clearing.

## ⚖️ Important decisions

- An item action records a real issue or return; configure only actions operators should perform.
- Disabling an item does not erase its earlier issue and return history.
- You cannot switch an item off while an attendee holds it as issued. For an item with **Requires return**, record the returns first. For any other item, including Badge, an administrator resets the attendee's issued items to pending with **Revoke items** in **More actions** on the attendee's page.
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
| **An item will not switch off** | An attendee still holds it as issued. For an item with **Requires return**, record the returns with **Mark returned**. For any other item, including Badge, an administrator resets the attendee's issued items: **More actions**, then **Revoke items**, on the attendee's page. Then switch the item off |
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
