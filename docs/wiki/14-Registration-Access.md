# Registration Access

**Audience:** Event Managers · **Required role:** Administrator · **Feature status:** ✅ Available · **Last verified:** Admitto 0.8.0

## 🎯 What this page helps you do

Turn guest registration on or off for an event, copy the link you give to guests, and set what the form asks.

- **Turn on or off, and copy the link:** the buttons in the header of the event's **Registration** page, which is in the event menu after **Overview**. The same header is on every tab. Its main button follows the state: **Turn registration on**, **Copy link** while registration is on, or **See the Checklist** while a row of the checklist is not done.
- **What the form asks:** the **Registration** tab of the event's **Event settings**, in up to five cards, in the order of a guest's way:
  - **Access method**
  - **Company SSO**: only while the access method is Company SSO. The identity provider, and a row each for **Who can register** and **Details from the account**, which open their own windows.
  - **Form**: **Ask for the company**, **Ask for the department**, **Guests can bring one person** (it adds a part to the form) and the way to your own questions on the **Fields** tab. The extra consents are chosen on the **Legal** tab.
  - **Guest page footer**: **Use the organisation's footer** or **Write my own**, for the line at the bottom of this event's pages and emails.
  - **Handling requests**: **Confirm email addresses**, **Approve requests by hand**, **Send the ticket with the acceptance**, **Waiting list** and **Keep where a request came from**.
- **What registration still needs:** the **Checklist** tab of the **Registration** page.

Registration is off for every event until you turn it on. Until then, the address of the form answers "not found".

## ✅ Before you start

- You must be the Administrator of the event's organisation, or a Superadmin. An Operator cannot open this page.
- Some things are set up for the whole instance, by a Superadmin: bot protection, the list of identity providers for Company SSO (under **Identity**), email sending and the address of the instance. You cannot change them here, and the **Checklist** tab tells you when one is missing.
- Only a Superadmin sets the access method, the bot protection of the event, the restriction to one company and the address of the event for guests. An Administrator sees the same cards, with the controls grey and the line "Only a superadmin can change this."
  - The access method (with the event password and the identity provider), the bot protection and the restriction are on the **Registration** tab of **Event settings**. See **Link, password or company SSO** and **Company SSO** below.
  - The address of the event for guests is on its **General** tab. The address card shows how the address stands, and every Administrator of the event is warned on the **Registration** tab when the address stops working. See **The address for guests: what the check can find** below.
- You write the legal texts and the questions yourself. See [Legal Texts and Consents](12-Legal-Texts-and-Consents) and [Registration Form Fields](13-Registration-Form-Fields).
- An archived event keeps its settings. You can read them and copy the link, but you cannot change anything.

## 🪜 Steps

**Check what registration needs**

<p align="center">
  <img src="assets/registration-access-1-checklist.png" width="896" alt="The Checklist tab of the Registration page while registration is off and two rows are open. Badge 1 marks the Checklist tab, 2 the Registration checklist card and 3 the message under its bar.">
</p>

1. Open the event, then **Registration**, then the **Checklist** tab. The tab has the number of steps that are still open next to its name. The number is the same for everybody.
2. Read the card **Registration checklist** at the top. The bar and the pill "N of M done" at the right of the header say how far you are. Every card on the tab shows its status as a pill at the right of its header.
3. Read the message under the bar. It says what state registration is in: "N steps are open. Registration can be turned on when they are done.", "Ready. Registration can be turned on." or "Registration is open." The **For you** card lists what is still open, and each row has a button that opens the place where you fix it.

**Turn registration on**

1. Open the event's **Registration** page. When every row of the **Checklist** tab is done, the main button in the header is **Turn registration on**. While a row is not done, it is **See the Checklist**. On the **Checklist** tab itself, **Turn registration on** is grey, and its tooltip says how many steps are open.
2. Select **Turn registration on**. Registration starts with the mode that holds every request for you to accept or reject. To accept guests by themselves, go to **Event settings → Registration** and switch **Approve requests by hand** off, then select **Save**. That switch is grey while registration is off.

<p align="center">
  <img src="assets/registration-access-2-header.png" width="596" alt="The header of the Registration page while registration is on, with its More actions menu open. Badge 3 marks the Copy link button and the Open the form item.">
</p>

3. Select **Copy link** in the header, and give the link to your guests. When registration is on, **Copy link** is the main button. **Open the form**, in **More actions**, opens the form in a new tab.

On the **Checklist** tab, when every step is done, the message says to turn registration on in the page header.

**Turn registration off**

1. In the header of the **Registration** page, open **More actions** and select **Turn registration off**.
2. Read what changes, then select **Turn off registration**.

## 🎉 Expected result

- The toast says "Registration is on." or "Registration is off."
- The main button in the header changes to **Copy link** or **Turn registration on**, and the number on the **Checklist** tab follows it.
- With registration on, the link that **Copy link** copies opens the form.

## ⚖️ Important decisions

**The Registration tab of Event settings**

<p align="center">
  <img src="assets/registration-access-3-settings.png" width="896" alt="The top of the Registration tab of Event settings for an event that uses Company SSO: the Access method card with Company SSO chosen, and the Company SSO card with the identity provider and the rows Who can register and Details from the account.">
</p>

<p align="center">
  <img src="assets/registration-access-4-settings.png" width="896" alt="The lower part of the Registration tab: the Form card with the company question and the companion switched on, and the Handling requests card with its five switches, and Reset and Save at the bottom.">
</p>

**Accept by hand or automatically**

| Mode | What happens to a guest who registers |
|---|---|
| **Approve requests by hand** off | The guest is accepted without waiting for you, until the event is full |
| **Approve requests by hand** on (the mode when you turn registration on) | The request waits on the **Requests** tab until you accept or reject it |

When the event is full, a new request goes on the waiting list. You accept people from the list by hand, in either mode. Without the **Waiting list** switch, a full event says that no places are left and saves nothing.

**Send the ticket with the acceptance**

The switch is on when an event is made, so a guest who is accepted gets the ticket in the email that accepts them. Any administrator of the event can turn it off, in the **Handling requests** card.

While it is off, a guest who is accepted gets the short email *Registration: accepted* at once. It says that the ticket comes closer to the event, and the page the guest sees after confirming the address says the same. The email goes to the address on the attendee, so a correction you make there is used.

You send the tickets later from **Communication**, and the **Attendees** list shows these guests as "Not sent" until you do. The switch changes only guests who are accepted after it, and the change is recorded in the audit log.

**Footer of the guest pages**

The line at the bottom of the registration pages of an event, and the same line in its registration emails, is the organisation's footer by default. A Superadmin sets that one under **Organisation settings → Branding**. See [Organisation Settings](34-Organisation-Settings#branding).

Any administrator of the event can write its own, on the **Registration** tab of **Event settings**, in the **Guest page footer** card.

- Choose **Write my own**. The field starts with the organisation's words, so you change only what differs.
- The **Contact line** follows the rules of the organisation's: plain text of up to 160 characters, with `{contact_name}`, `{contact_email}` and `{organisation}`. An empty field means no contact line.
- **Show “Powered by Admitto”** belongs to the event while it has its own footer.
- Choose **Use the organisation's footer** to go back. The words you typed are not saved then.
- The registration emails (`{{contact_line}}`) follow the same choice. The audit log records that the footer changed, and whose it is, never its words.

**Keep where a request came from**

The switch is on when an event is made, and any administrator of the event can change it, on the **Registration** tab of **Event settings**, in the **Handling requests** card.

- While it is on, each new request keeps three things next to the guest's answers, so staff can see them in the request: the time zone of the guest's browser, the approximate location of the guest's IP address (the country, and the region when the instance's location data has one, never a city), and the IP address itself.
- Without a location database on the instance, the location stays empty and nothing fails.
- Turn the switch off, and a new request keeps none of the three. A request that was saved earlier keeps what it has until it is deleted.
- The language the guest's browser asks for is kept in either case.

These are personal data. Mention them in the privacy notice of the event. They are shown only to staff who can open requests, they are not written to any log, and they are erased together with the request.

**Link, password or company SSO**

| Access method | Who can open the form |
|---|---|
| **Link** | Anyone who has the link |
| **Password** | Anyone who has the link and types the event password |
| **Company SSO** | Anyone who has the link and signs in with the identity provider chosen for the event |

- The link and the password are protected by a bot check, unless a Superadmin turned bot protection **Off** for your organisation. Then the **Checklist** tab shows **Bot protection** in grey, as information, and a script can send the form or guess an event password within the usual limits. Use the company SSO or a strong password for an event that matters. The company SSO needs no bot check, because the form opens only after the sign-in.
- A Superadmin can switch the bot check off for one event, in **Event settings → Registration**, as the **Bot protection** row at the bottom of the **Access method** card.
  - Turning it **Off** asks first, and it is saved with the **Save** of the tab. That event's link and password forms then need no Turnstile keys and have no check, and the limits stay the same.
  - Turning it on again for an event that has registration on needs the keys to be saved.
  - While the check is **Off** for the organisation, the switch shows **Off**, is greyed and says so in its tooltip, and nothing is saved for it. It is also greyed for an event that uses Company SSO, which never has the check.
  - An Administrator cannot change it. The checklist row says "Off for this event" or "Off for this organisation".
- You cannot read the password again after you save it. Keep a copy where you share it with guests.
- A new password does not change the requests that guests already sent.
- A guest who needs the password first sees the event name, one line and a box called **Access code**. The rest of the page is hidden until the password is typed, but the page already holds it: the date, the place, the contact and the questions. The password protects the registration, not the page.
- Choosing another method while a password is set asks "Remove the event password?" first. Cancel keeps the password; Remove changes the choice, and the password is removed when a Superadmin selects **Save** at the bottom of **Event settings → Registration**.

**Company SSO**

<p align="center">
  <img src="assets/registration-access-5-company-sso-details.png" width="760" alt="The window Details from the company account: a row each for first name, last name, email, company and department. The pickers choose the claim of the provider that fills the field, and the email is always locked.">
</p>

- The guest signs in with the identity provider chosen for the event. The form shows the email address from that sign-in, and the guest cannot change it. A sign-in without an email address cannot register.
- A guest who has not signed in sees the event name, one line and the **Sign in** button, and nothing else about the event. The date, the place, the contact and the form come after the sign-in, and the page does not hold them before.
- The **Company SSO** card has a row **Details from the account**. Its **Edit** button opens the window **Details from the company account**.
  - An organisation admin or a Superadmin chooses a claim of the provider for each of first name, last name, company and department. A field with a claim is filled from the sign-in and locked.
  - Leave **Not filled: the guest types it** on a field that the guest should type.
  - **Done** puts the choice in the form, and **Save** at the bottom of the tab saves it. **Cancel** throws it away.
- The claims on offer are the ones the provider names for a person's name and its **Extra claims**, which a Superadmin lists under **Identity**. A claim that the provider maps to the email, the groups or the phone number is never on offer, even when it is listed again as an extra claim.
- Company and department need the switches **Ask for the company** and **Ask for the department**. They have a row in the window only while the form asks for the field.
- A Text question can take its answer from the account too: choose **Fill from the company account** in the editor of the question. See [Custom Attendee Fields](11-Custom-Attendee-Fields#icon-condition-and-suggestions). The same list of claims is offered, and up to five questions of an event can use it.
- A guest who signed in sees a lock in each field that comes from the account, and one line under the date, "Locked fields come from your company account". There is no caption under each field.
- If the account has no value for a field, the field stays open and the guest types it. So does a value the form would refuse, such as a web address as a name. The server takes the locked values from the sign-in when the form is sent, so a changed form does not change them.
- A name from the account can be wrong: a provider that sends only a full name puts all of it in the first name. When a name is locked, the guest sees a small pencil at the right end of the name labels; its tooltip says **Edit name**. It opens both names for typing, and the form then sends them as typed. The email, the company and the department stay locked.
- A guest who has signed in keeps the values that sign-in gave. If you change or clear the claim of a field afterwards, that field is open again, and the new claim fills it when the guest signs in again.
- The same happens when you change the rules of a question so that its value no longer fits, for example a shorter limit. The box is open again and the guest types the answer.
- A guest who signs in does not get an Admitto account and cannot open the staff screens.
- The provider must sign tokens with a key (RS256), put the guest's email address in the ID token, and send `email_verified` only as true, or not at all. The **Setup for your IT team** card says so too, so you can pass it on. The same list is in [Identity and SSO](37-Identity-and-SSO).
- The restriction is the row **Who can register** of the **Company SSO** card. Its **Edit** button opens a window with **Claim name** and **Allowed values**. Leave both empty for no limit. **Done** keeps them in the form, and **Save** at the bottom of the tab saves them.
- The restriction compares the value in the sign-in with your list. It must match exactly, with capital letters as they are, and a match with any one value is enough. A list holds up to 20 values.
- A claim that holds a list, such as `groups`, works too: a guest who is in any of the groups you list can register. If the provider sends no such claim for a guest (Microsoft Entra ID sends no group list for a person in too many groups), that guest cannot register.
- Example: claim `tid` with the tenant ID of your company lets only people of that company register. Claim `groups` with two group IDs lets only members of those groups register.
- Use a claim that the identity provider vouches for, such as the tenant. Never use the end of an email address: it says where mail goes, not who the person is.
- A change of the restriction counts at once, also for guests who have already signed in. A guest who does not match sees a message and cannot register.
- Moving the event to another way removes the restriction.
- Company SSO is grey while no identity provider is turned on. An event that already has it keeps it, and the **Identity provider** row of the **Checklist** tab warns that guests cannot open the form.

**The boxes of the form**

Every form draws its own boxes for a phone, a date and a time, and there is no switch. What a guest sees and can type is on [Registration Form Fields](13-Registration-Form-Fields#boxes-for-phone-date-and-time).

**What each row of the checklist needs, and who does it**

| Row | If it is not done |
|---|---|
| **Access method** | A Superadmin chooses **Link**, **Password** or **Company SSO** in **Event settings → Registration** |
| **Bot protection** | Ask a Superadmin to set up bot protection. A Superadmin is sent to **Organisation settings → External services**. A form with the company SSO does not have this row. If bot protection is **Off** for your organisation, the row is grey, says "Off for this organisation" and does not block anything |
| **Identity provider** | A Superadmin chooses it in **Event settings → Registration**. If the list is empty, one is set up under **Identity** first. Only a form with the company SSO has this row |
| **Event password** | A Superadmin sets it in **Event settings → Registration** |
| **Legal texts** | Publish the privacy notice, the terms and the extra consents that you switched on under **Asked** on the **Legal** tab |
| **Form questions** | A required question cannot be shown on the form. Open the **Fields** tab. When it is done, the row says how many of your questions are on the form |
| **Required questions** | A required question is not on the form. Switch **On the form** on for it, or make it optional, on the **Fields** tab |
| **Email sending** | Ask a Superadmin to set up email sending. A Superadmin is sent to **Organisation settings → Mail** |
| **Instance address** | Ask a Superadmin to set the address of the instance. A Superadmin is sent to **Organisation settings → General** |
| **Event status** | The event is archived. Ask a Superadmin to restore it |
| **Address for guests** | Only when the event has an address of its own that was found working once. If the last check fails, ask a Superadmin to look at it. A Superadmin is sent to **Event settings → General** |
| **Event dates** | The event has ended. Check the date and hours in **Event settings** |

**Saving**

- **Save** sends only the settings you changed.
- **Reset** takes the page back to what is saved.
- If you leave the tab with changes that are not saved, the page asks whether to discard them.

**Confirm email addresses**

- Guests confirm their address with a link in an email. The link works for 24 hours.
- A request that is not confirmed in that time is deleted.
- The guest's confirmation email replaces the "received" email.
- With the company SSO this switch has no effect: the address comes from the identity provider, so no confirmation link is sent. The switch is greyed out and keeps its setting for the other access methods.

**The address for guests: what the check can find**

| The card says | What it means | What IT does |
|---|---|---|
| Working | The address answers as this event on this instance | Nothing |
| Not working yet | The check has not passed yet. Guests keep the main address | Fix what the card names |
| Stopped working | The address worked once, and its last check failed. Guests are still sent links on it | Fix what the card names. Then select **Check now** |
| Cannot be checked from this server | The name resolves to a private network address, as a name of an internal DNS does. This is no fault of the address, but Admitto cannot confirm it. An address that never passed a check keeps the main address for guests; one that passed earlier stays in use | Nothing, or use a public name |

When a check fails, the card names the reason:

| Reason | What IT does |
|---|---|
| The name does not resolve | Create a CNAME record that points the address to the instance |
| The HTTPS certificate was refused | Serve a valid certificate for exactly this name |
| The name answers, but not as this event on this instance | Point the name at the instance, and pass the `Host` header on |
| The address did not answer in time | Allow HTTPS connections from the internet to the address |

- An address that worked and then fails is never taken back by itself. Guests are not sent back to the main address, and links already sent keep pointing at the address. The **Registration** tab of **Event settings** warns every Administrator of the event, and **Organisation settings → Health check** shows the row **Event addresses**.
- A wrong address, or a change of it, starts again: the verification is cleared and guests get the main address until the check passes.
- With the company SSO, the identity provider must also list `https://<address>/sso/callback` as an allowed redirect. See [Organisation Settings](34-Organisation-Settings).
- IT also keeps the guest pages public on the address. A gateway or Cloudflare Access needs a bypass for `/` (the root, exactly), `/r/*`, `/sso/callback`, `/legal/*`, `/t/*`, `/q/*`, `/m/*`, `/assets/*`, `/uploads/*`, `/vendor/*`, the icon files and `/.well-known/admitto-domain-check`. Everything else on the address answers a plain "not found", so the panel is not reachable there. IT finds the full checklist, including the proxy and HSTS notes, in the deployment guide (`deploy/README.md`, "An event's own address for guests").

## 🔄 What changes after this action

| Action | Result |
|---|---|
| **Save** | Only the settings you changed are saved. Each save is recorded in the audit log as "Registration settings changed", with the names and the new values of what changed, and never a password |
| Turn registration on (the button in the header) | The form opens at once. It is refused while a row of the checklist is not done |
| Change the access method of an event that is on, or switch **Asked** for a consent on the **Legal** tab | Only while registration is on: refused when a step the server checks is not done. Complete the blocking steps first |
| Switch **Approve requests by hand** | The new mode applies to new requests. **Save** it in **Event settings → Registration** |
| Turn registration off | The form answers "not found" at once |
| Save, change or remove the address for guests | Saved at once, apart from the **Save** button of the page. Found on **Event settings → General**. The check starts again from "not checked yet", and the audit log records "Registration address updated" |
| Check now | Asks the address and shows what it found. The first success switches the links to the address. At most five checks a minute |
| Save a restriction to one company | The form accepts only guests whose sign-in matches. The change is recorded in the audit log as "Registration settings changed", with the claim and its values. They are settings, not guests' data |
| Set, change or remove the password | The password is saved or removed at once. Removing it closes the form until you set a new one |

When you turn registration off, guests can no longer open the form, and confirmation links stop working until you turn registration on again. The requests you already have stay on the **Requests** tab, where you can still accept, reject and delete them. Emails that are already queued are still sent.

## 🛠️ Common problems

| Problem | What to do |
|---|---|
| The main button in the header says **See the Checklist**, or **Turn registration on** is grey on the **Checklist** tab | The **Checklist** tab has a row that is not done. The **Checklist** tab shows how many are open. Select **See the Checklist**, put it right, and try again |
| The page says "This change needs something that is not set up yet" | Nothing was saved. The rows it lists are what is missing. Put them right and select **Save** again |
| An extra consent is not asked on the form | Switch on **Asked** in its row on the **Legal** tab. If the switch is grey and off, the consent is a draft: publish it first, then switch **Asked** on |
| "One of the extra consents you chose is not published" | Someone took a text back meanwhile. Publish it again on the **Legal** tab, then switch **Asked** on or off as you want |
| A phone question shows the browser's box | The question asks for digits only, or sets a shortest or longest length. A country code would break that rule. Remove the rule if the question should take a country |
| A guest cannot change a name or another field of the form, which has a lock | The event fills it from the company account. Choose **Not filled: the guest types it** for the field in **Details from the company account**, or the guest asks the company to correct the account |
| A guest sees "This event is not open to your company account." | The sign-in does not hold one of your allowed values. Ask a Superadmin to check the claim and the values in **Who can register**, in **Event settings → Registration** |
| A guest sees "Your company account did not give us a verified email address" | The ID token has no usable email (missing, or not one plain address), or `email_verified` is anything but `true` or `"true"`, such as `false` or `null`. Ask a Superadmin to check the email claim of the provider. Authentik 2025.10 and later send `false` by default. See [Identity and SSO](37-Identity-and-SSO) |
| Saving says "Only a superadmin can change the access method" or "Only a superadmin can change the restriction to one company" | The access method and the restriction to one company are a Superadmin's to set, in **Event settings → Registration**. Ask a Superadmin to change it |
| The restriction says "The restriction to one company works with Company SSO only" | Choose **Company SSO** under **Access method** in **Event settings → Registration**, or clear both fields |
| **Copy link** is grey while registration is on | The address of the instance is not set. Ask a Superadmin |
| The Registration tab warns that the address of the event stopped working | Ask a Superadmin or your IT team. The card under **Address for guests** names the reason |
| **Check now** is off | The field holds an address that is not set. Select **Set address** first |
| "Another event already uses this address" | One address belongs to one event. Remove it from the other event first |
| Registration is on, but the page warns that something is missing | A row of the **Checklist** tab stopped being done, for example the bot protection keys. The form may be closed to guests until it is fixed |
| **Save** and the controls are off | The event is archived, or a save is still running |
| A message says you have no access | Your role does not let you manage this event. Ask a Superadmin |

## 🔗 Related pages

- [Registration Requests](15-Registration-Requests)
- [Registration Form Fields](13-Registration-Form-Fields)
- [Legal Texts and Consents](12-Legal-Texts-and-Consents)
- [Email Templates](21-Email-Templates)
- [Organisation Settings](34-Organisation-Settings)
- [Roles and Permissions](03-Roles-and-Permissions)
