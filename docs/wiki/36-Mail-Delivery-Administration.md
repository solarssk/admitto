# Mail Delivery Administration

**Audience:** Superadmins · **Required role:** Superadmin for organisation transport; Superadmin for event Mailing settings · **Feature status:** ✅ Available · **Last verified:** Admitto 0.5.1

- [What this page helps you do](#-what-this-page-helps-you-do)
- [Before you start](#-before-you-start)
- [How Admitto chooses a transport](#how-admitto-chooses-a-transport)
- [Steps](#-steps)
- [Expected result](#-expected-result)
- [Important decisions](#%EF%B8%8F-important-decisions)
- [What changes after this action](#-what-changes-after-this-action)
- [Common problems](#%EF%B8%8F-common-problems)
- [Bounce detection (delivery failures)](#bounce-detection-delivery-failures)
  - [What you need](#what-you-need)
  - [Set it up](#set-it-up)
  - [What you should see](#what-you-should-see)
  - [Good to know](#good-to-know)
  - [Bounce detection problems](#bounce-detection-problems)
- [Concurrent retry and cancellation](#concurrent-retry-and-cancellation)
- [Related pages](#-related-pages)

## 🎯 What this page helps you do

Select, test, and troubleshoot the supported mail transport used by event messages. Optionally, configure per-event bounce detection from forwarded delivery-failure mail.

## ✅ Before you start

Obtain approved provider details through your organisation's secure process. Do not paste secrets into issues, screenshots, or this Wiki.

## How Admitto chooses a transport

```mermaid
flowchart TD
    start["Send an event message"] --> override{"Dedicated event transport configured?"}
    override -->|Yes| eventTransport["Use event transport"]
    override -->|No| organisationTransport["Use organisation transport"]
    eventTransport --> provider{"Selected provider"}
    organisationTransport --> provider
    provider -->|SMTP| smtp["SMTP delivery"]
    provider -->|Microsoft Graph| microsoftGraph["Microsoft Graph delivery"]
    provider -->|Power Automate| powerAutomate["Power Automate delivery"]
    smtp --> record["Create delivery record"]
    microsoftGraph --> record
    powerAutomate --> record
```

An event uses its dedicated transport only when one is configured. Otherwise, it uses the organisation transport. Every send creates a delivery record.

| Transport | Connection model | Important configuration |
|-----------|------------------|-------------------------|
| SMTP | Direct mail server connection | Host, port, credentials, and sender |
| Microsoft Graph | Microsoft 365 application-only sending | Application credentials and mailbox |
| Power Automate | Webhook-based delivery | Flow URL and secret key |

## 🪜 Steps

1. Open **Organisation settings**, then **Mail**.
2. Select the supported transport: **SMTP**, **Microsoft Graph**, or **Power Automate**. The other two choices are **Not configured** and **Export only**.
3. Enter the fields required by the selected transport, and the sender in the **Sender** card. Secret fields show only whether a value is configured.
4. Save the transport.
5. For SMTP, use **Test connection** on the SMTP connection card to verify host, port, and credentials without sending mail. Save first if the form has unsaved changes.
6. Send a transport test to a test address: enter it as **Recipient** in the **Send test email** card and select **Send test**. The test uses the saved settings, so save first.

<p align="center">
  <img src="assets/mail-delivery-administration-1-mail.png" width="896" alt="The Mail tab of Organisation settings with the transport cards, the Sender card, the SMTP connection card and the Send test email card. The host, port and username are typed and not saved yet, so Test connection and Send test are greyed out. Badge 2 marks the SMTP card, 3 the SMTP host field, 4 the Save button, 5 the Test connection button and 6 the Send test button.">
</p>

7. For an event that must use a different transport, open **Event settings**, then **Mailing**, and select **Dedicated** under **Mail transport**. Dedicated SMTP also has **Test connection**.
8. Test the event transport before sending an event template.

## 🎉 Expected result

**Test connection** reports that the SMTP account was verified (no message is sent). **Send test email** reports the selected provider and a successful send. Event templates then use the event transport when configured, otherwise the organisation transport.

## ⚖️ Important decisions

- SMTP is offered as the recommended general transport in the UI.
- **Test connection** (SMTP only) checks reachability and login. It does not send a message. **Send test email** delivers a real test message to the address you enter.
- Microsoft Graph uses application-only sending and a configured mailbox.
- Power Automate uses a configured webhook. Its URL and key are secrets.
- Selecting **Organization** again under **Mail transport** returns an event to the organisation settings and removes its dedicated override.
- A successful transport test does not validate an event template. Send a template test too.
- **System emails carry their pictures.** The test email, the bounce check and the notification emails show the logo and the severity icon even when Admitto is not on the internet, if they go through SMTP or Microsoft Graph.
  - With Power Automate or export only, they link to the pictures on your Admitto server, so the reader's mail program must reach it.
  - A logo kept at another web address stays a link. So does an uploaded logo that cannot be read in time, is over 256 KB or is not the picture its name says.
- **A self-hosted mail server on your own private network is blocked by default in production.** This stops Admitto from being tricked into reaching internal systems.
  - Ops can allow specific trusted hostnames through the `MAIL_PRIVATE_DESTINATION_ALLOWLIST` environment variable, set on both the app and the background worker.
  - It is not an in-app setting. If your organisation runs its own private mail server and the transport test keeps failing, ask ops to add it to the allowlist.

## 🔄 What changes after this action

Future test and attendee messages use the newly effective transport. Existing delivery records keep their recorded status and provider result.

## 🛠️ Common problems

| Problem | What it means and what to do |
|---------|------------------------------|
| **Test failed** | Recheck the required fields and use the safe error shown by Admitto. Do not publish raw provider responses |
| **Test fails only for a self-hosted, in-house mail server** | The destination likely resolves to a private network address, which production blocks unless ops added it to `MAIL_PRIVATE_DESTINATION_ALLOWLIST` |
| **The wrong sender is used** | Verify organisation versus event scope, and the provider's mailbox and from settings |
| **Event mail fails while the organisation test works** | Inspect the event's dedicated override |

## Bounce detection (delivery failures)

Admitto can read a mailbox for forwarded delivery-failure emails (NDRs) and mark the matching send for **this event** as **Bounced**.

Sending tickets and reading bounces are separate steps. The bounce mailbox can be the **same account** you send from, or a **different inbox** if your send and receive setups differ.

### What you need

- Superadmin access.
- An IMAP mailbox Admitto can reach: host, port 993 (TLS), username and password.
- The ability to set a return address with a sub-address on the sending mailbox (for example `you+admitto@example.com`), and an inbox rule that forwards matching delivery-failure messages to that IMAP mailbox.

### Set it up

1. Open the event → **Event settings** → **Mailing**.
2. Scroll to **Bounce detection** (below **Mail transport**; **Last automatic check** and **Send test email** follow it).
3. Enter **IMAP host** and **Port** (default 993). These stay separate from SMTP, because the IMAP hostname is often different even when the account is the same.
4. Either enable **Use SMTP username & password** (only when this event's effective mail transport is SMTP), or enter a dedicated IMAP username and password.
5. Adjust **Folders to check** if needed (default `INBOX, Junk Email`).
6. Turn the master switch **On**, then Save, then **Test connection**. It tests the connection only. It does not process messages.
7. Complete the one-time mail-app setup described on the panel: the sub-address, plus a forward rule so failure replies land in that mailbox.
8. Use **Run check now** when you want an immediate mailbox poll. **Last automatic check** and **Recent checks** show the run history for this event.
9. Optional: under **Send test email**, turn on **Also verify bounce**. Enter an address that will hard-bounce (for example, a nonexistent local part on a domain that returns an NDR) and send. Admitto waits up to 90 seconds for a matching hard bounce to appear in the bounce mailbox. Like a plain Send test, this does not create an attendee or a delivery history row.

<p align="center">
  <img src="assets/mail-delivery-administration-2-event-mailing.png" width="896" alt="The Mailing tab of Event settings with the Mail transport, Bounce detection and Send test email cards. Badge 2 marks the Bounce detection card, 3 the IMAP host, 4 the switch that reuses the SMTP login, 5 the folders to check, 6 the master switch, 8 the Run check now button and 9 the Also verify bounce switch.">
</p>

### What you should see

When a hard-failure NDR is forwarded into the mailbox, the next ingest run updates the matching **real** attendee delivery to **Bounced**. Communication and Delivery details show the status. The details include the SMTP code and a short plain-English explanation.

**Also verify bounce** confirms that IMAP and parsing can see that kind of failure for the address you entered, without creating a guest record.

### Good to know

- Bounce settings are **per event**, so the same recipient in two events does not create an ambiguous match.
- Soft or temporary SMTP failures (`4xx`) are logged. They do not flip a successful send to Bounced.
- Messages are not deleted from the mailbox. Admitto records the processed IMAP UIDs, so an accidental "mark as read" in a mail client does not skip a bounce.
- **Last automatic check** on the bounce panel shows the latest bounce-ingest run for this event (not Test connection). When more than one run exists, **Recent checks** lists the latest history. Both show their times on the event's clock. Organisation Settings → Health includes soft Bounce detection and Background worker rows for enabled automation.
- **Check every** sets how often bounce detection should poll this event's mailbox. The Admitto **worker** process wakes on a short tick and skips events that are not yet due. The Health check tab uses both Check every and the worker tick when it decides whether a successful run looks stale.
- Bounce detection can append run outcomes to **Organisation Settings → Logs** (System Logs, mail source) when the worker has `BOUNCE_INGEST_APP_URL` (or `ADMITTO_INTERNAL_URL`) and the same `OPS_HEALTH_TOKEN` as the app. A missing URL or token skips this bridge. It does not block mailbox polling.

### Bounce detection problems

| Problem | What it means and what to do |
|---------|------------------------------|
| **Test connection failed** | Check the host, port and credentials, and that the first configured folder exists on the server |
| **Status never becomes Bounced** | Confirm the forward rule, that ingest is On, and that the NDR contains a supported diagnostic format: RFC 3464 delivery-status fields, or a recognized provider diagnostic line such as Postfix, mailhop or Synology |
| **No bounce lines in System Logs** | Confirm the worker environment has the app base URL and `OPS_HEALTH_TOKEN`, and that Settings → Logs is filtered to source **mail** |
| **Health check shows Background worker degraded** | Start the Admitto worker (`npm run worker` locally, or the compose `worker` service in deploy). Without it, bulk send stays queued, and bounce detection and retention do not run automatically |

## Concurrent retry and cancellation

The worker and the CLI coordinate each delivery separately. Other deliveries can continue while one is busy.

- If another sender is already processing a delivery, the CLI counts that retry as **skipped**.
- A cancelled batch's messages that have not reached the sender are skipped. This includes the case where a new send has already refreshed that delivery. Only the fresh revision is eligible for the next drain.
- Messages already handed to the mail provider cannot be recalled. Ambiguous provider acceptance still does not guarantee exactly-once delivery.
- Snapshot retention rechecks that a message is still terminal and old before clearing it, which preserves a newly queued message.
- It also skips a delivery while a retry is sending it, so the provider outcome can be recorded. Skipped old snapshots are reconsidered on the next cleanup run.

## 🔗 Related pages

- [Email Templates](21-Email-Templates)
- [Email Delivery Statuses](26-Email-Delivery-Statuses)
- [Logs and Audit](35-Logs-and-Audit)
