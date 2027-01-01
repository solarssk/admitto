# First Event Checklist

**Audience:** Event Managers · **Required role:** Administrator · **Feature status:** ✅ Available · **Last verified:** Admitto 0.5.1

Use this checklist before an event. It is a practical starting point, not a replacement for your organisation's event policy.

## Plan the event

- [ ] [Create the event](05-Create-an-Event) with the correct title, date, time zone, and optional location.
- [ ] Open [Event Overview and Settings](06-Event-Overview-and-Settings) and set capacity if the event has a limit.
- [ ] Add the [ticket types](10-Ticket-Types) and [custom attendee fields](11-Custom-Attendee-Fields) that attendee data needs.
- [ ] Configure [event items and check-in behaviour](17-Event-Items-and-Check-in-Behaviour) for operators.
- [ ] Confirm that managers and operators have the right organisation and event access.

## Prepare attendees and tickets

- [ ] Prepare a clean attendee file using the [Import File Reference](42-Import-File-Reference).
- [ ] Validate it with [Importing Attendees](09-Importing-Attendees) and resolve invalid, skipped, and unexpected warning rows before committing.
- [ ] Review the attendee list and correct important records.
- [ ] Create or review the [ticket email template](21-Email-Templates), including its required ticket variables.
- [ ] Send a test message to a synthetic or approved test address.
- [ ] [Send tickets](24-Sending-Tickets-and-Delivery), count the intended recipients, and monitor delivery status.

## Let guests register (only if the event takes registrations)

- [ ] A Superadmin has saved the Turnstile keys (or turned bot protection Off) and the way guests sign in, and the mail sending works ([Organisation Settings](34-Organisation-Settings)).
- [ ] IT keeps the guest pages public at the gateway, and an event with an address of its own has it checked ([Registration Access](14-Registration-Access)).
- [ ] The event's questions and texts are ready ([Registration Form Fields](13-Registration-Form-Fields), [Legal Texts and Consents](12-Legal-Texts-and-Consents)).
- [ ] Turn registration on for the event with **Turn registration on** in the header of its **Registration** page. Until it is on, the form answers "not found", so nobody can send a test.
- [ ] Open the form in a private window and send one test registration with a synthetic address. See it arrive in [Registration Requests](15-Registration-Requests), and watch the mail queue. Turn the mode off again if something is wrong: the form then answers "not found".

## Prepare event day

- [ ] Confirm who will operate check-in and which event they can access.
- [ ] Configure items and check-in behaviour, if your event uses them.
- [ ] Test one synthetic ticket from message delivery through [check-in result](28-Scanning-Tickets-and-Results).
- [ ] Prepare each device, power supply, and network connection according to your local event procedure.
- [ ] Give operators the [Operator Quick Start](27-Operator-Quick-Start) link.

## After the event

- [ ] Review attendance in [Reports and Archiving](07-Reports-and-Archiving).
- [ ] Export the data your team needs through the approved process.
- [ ] Ask a Superadmin to archive the event once no more changes are needed.
