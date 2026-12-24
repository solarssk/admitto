# Logs and Audit

**Audience:** Superadmins · **Required role:** Superadmin · **Feature status:** ✅ Available · **Last verified:** Admitto 0.5.5

## 🎯 What this page helps you do

Use the three log views to investigate supported administration and sign-in problems.

## ✅ Before you start

Define the event, user, action, and approximate time you are investigating. Use the event timezone for event activity and the timestamps shown by each log view.

## 🪜 Steps

1. Open **Organisation settings**, then **Logs**.
2. Switch between **System**, **Audit**, and **Security** with the shared view toggle (one panel, not three separate cards). The page address keeps the view (`?tab=logs&log=audit`), so a refresh, a bookmark or a link you send opens the same one.
3. Use **System logs** for a near-real-time feed of recent application and subsystem messages (API, database, cache, mail, admin actions, background worker, wallet, external services). This view keeps a bounded recent window and resets when the app restarts.

<p align="center">
  <img src="assets/logs-and-audit-1-system.png" width="896" alt="The System view of the Logs tab. A dark panel lists recent application messages, each with a UTC time, a level, a source and a message. Above it are a search box, the source and level filters, the buttons Export logs and Live, and the switch between System, Audit and Security.">
</p>

4. Use **Audit logs** for administration actions across settings and events. Rows can show a dot coloured by severity, actor local time, event-scope filtering, and offline country (and city, when the dataset resolves one) for IP addresses.

<p align="center">
  <img src="assets/logs-and-audit-2-audit.png" width="896" alt="The Audit view of the Logs tab. A table lists administration actions with their time, action, scope, user, IP address and details, under a search box, a date range and the filters.">
</p>

5. Use **Security logs** for durable sign-in, MFA, OIDC, logout, access-denied, and notification-delivery entries retained in the database (default **30 days**, `SECURITY_AUDIT_LOG_RETENTION_DAYS`).
   - Each row keeps the staff member's email and display name from the moment of the event, even if the account is later deleted.
   - For a notification-delivery row, the User column shows who the alert was for when it had exactly one recipient. When an alert reached several administrators, each one's name and email is listed in that row's Details instead.

<p align="center">
  <img src="assets/logs-and-audit-3-security.png" width="896" alt="The Security view of the Logs tab. A table lists sign-ins with their time, action, user, IP address and details.">
</p>

6. Use **Live** / **Paused** on each view. If the connection degrades, Admitto shows a banner until you resume or refresh.
7. Apply search, action, event, and date filters before exporting.
8. Superadmins can **Export logs** (CSV) from Audit and Security. Copy or export only the minimum rows needed for the approved investigation.

## 🎉 Expected result

The selected view shows a bounded, relevant sequence of events without requiring access to deployment consoles.

## ⚖️ Important decisions

- System logs are a recent operational view, not a permanent audit record. Their timestamps stay in **UTC** so every viewer sees the same instant and can match container or stdout logs.
- Browser error reports in System logs show only a fixed category: render failure, uncaught error, unhandled rejection, resource load failure, or CSP violation. They do not include exception text, stacks or page URLs. Detailed browser diagnostics remain local in development.
- Audit and Security logs have different actions and filters (Security's **Action** column and filter list sign-ins, two-factor checks and denied access). Security survives restarts; System does not.
- On Audit and Security, Time shows **UTC on top**. The line below, marked with a **user** icon, is the local time in the time zone of the person who acted. When no zone was recorded (older entries, actions run from the command line), Security shows your browser's time zone instead, and Audit shows UTC only. Health check **Generated** is browser-local only.
- A missing row does not prove an action never happened if it is outside retention or the selected filters.
- Log exports can contain staff identifiers. Handle them as controlled operational data.

## 🔄 What changes after this action

Viewing does not change product state. Exporting can create an audit entry and produces a file that must be stored and removed according to policy.

## 🛠️ Common problems

| Problem | What it means and what to do |
|---------|------------------------------|
| **No rows appear** | Clear filters and confirm the date range |
| **Live updates pause** | Choose **Live** again or refresh the view |
| **The error needs infrastructure detail** | Move to the approved technical incident process without copying secrets or attendee data |
| **The list shows grey rows, or says "Taking longer than usual"** | The entries are being read from the server. Wait a moment and check your connection. See the notes below the table |

**While the list loads:**

- After 30 seconds it stops waiting and shows an error with a **Retry** button.
- The button stays on screen, busy, until the answer is in.
- While you change a filter or the page, the rows stay on screen (dimmed, and not clickable) until the new ones arrive.
- On Audit and Security, **Export logs** shows a spinner while the file is made.

## 🔗 Related pages

- [Organisation Settings](34-Organisation-Settings)
- [Identity and SSO](37-Identity-and-SSO)
- [Technical Documentation](47-Technical-Documentation)
- [Help and Troubleshooting](46-Help-and-Troubleshooting)
