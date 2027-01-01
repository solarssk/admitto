# Users and Roles Administration

**Audience:** Organisation Admins and Superadmins · **Required role:** Administrator for assignments; Superadmin for staff accounts · **Feature status:** ✅ Available · **Last verified:** Admitto 0.6.0

## 🎯 What this page helps you do

Manage staff accounts and assign access at the correct scope.

## ✅ Before you start

Decide what the person must do, which organisation or event they need, and when the access should end.

## 🪜 Steps

1. Open **Users & roles**. KPI tiles above the tabs summarise **Staff users**, **Via identity provider**, **Two-factor coverage**, and **Active sessions**.
2. Superadmins can use **Staff users** to invite, search, edit, enable, or disable staff accounts.
   - **Invite user** opens a window that asks for an email address and a temporary password of at least 12 characters. The switch **Require password change on first login** is on by default.

<p align="center">
  <img src="assets/users-and-roles-administration-1-staff.png" width="896" alt="The Users and roles page with four tiles (Staff users, Via identity provider, Two-factor coverage, Active sessions), the three tabs and the list of staff users with their role, sign-in method, two-factor state, last login, sessions and status. Badge 1 marks the tiles and 2 the Invite user button.">
</p>

3. When inviting or editing a user, choose exactly one role type: **Superadmin**, **Administrator**, or **Operator**. Organisation and event scopes still stack within that role type.
4. Optionally enter an internal staff **phone** (country code + number). It is never shown on tickets.

<p align="center">
  <img src="assets/users-and-roles-administration-2-invite.png" width="492" alt="The window Invite a new team member with the fields Email address, Display name, Phone number, Initial role and Temporary password, and the switch Require password change on first login. Badge 3 marks Initial role and 4 marks Phone number.">
</p>

5. Open **Role assignments** to add or review scoped roles. Superadmins and admins can filter assignments by event. **Granted** shows UTC and your local time.
6. Superadmins can open **Active sessions** to see every signed-in staff session (device, IP with country and city when known, sign-in time, last activity), **Edit** a session's device label, end one session, or end every operator session for one event at once.
7. In **Edit user** (the pencil at the end of a row), **Profile** and **Role & access** are edited together and saved with **Save changes**. Adding or removing a scope is staged until you save.
   - **Sign-in security** shows the sign-in method, the two-factor state, the active sessions and the recent logins.
   - The **More actions** menu in the header holds **Reset two-factor**, **Reset password**, **Unlink identity provider**, **Revoke sessions**, **Disable account** (or **Enable account**) and **Delete account**.
   - A Superadmin can reset two-factor or the password of a staff account that lost access (this also revokes that account's sessions as part of the reset), or use **Revoke sessions** alone to force-log-out a user without touching their password or two-factor setup. **Delete account** is permanent.

   Resetting a staff account's two-factor or password, or unlinking its SSO connection, always sends that account a security notification (email and in-app). This cannot be turned off, so the account owner always knows their sign-in credentials changed, even when they didn't make the change themselves.
8. Pick the scope that matches the role type:
   - **Instance** scope: only for a Superadmin.
   - **Organisation** scope: for an Admin. Only a Superadmin can grant this.
   - **Event** scope: for an Operator.

<p align="center">
  <img src="assets/users-and-roles-administration-3-edit.png" width="730" alt="The Edit user window of an operator with the sections Profile, Role and access and Sign-in security. The More actions menu is in the header and Save changes at the bottom. Badge 3 marks the Role field, 7 the More actions menu and the Save changes button, and 8 the event scope field.">
</p>

9. Confirm the assignment by signing in with a synthetic test account, or by asking the user to verify their visible events.

## 🎉 Expected result

The user sees only the administration or check-in surfaces allowed by their current role type and scopes.

## ⚖️ Important decisions

**Role types and scopes**

- A person holds **exactly one role type** at a time. Switching role type applies after confirmation, and it cannot be mixed with unsaved scope edits for the previous type.
- Within the current role type, more than one organisation or event scope can be active. Effective access is the combination of those scopes.
- In the Edit user dialog, adding or removing a scope for the user's current role type is staged locally. It takes effect only when you select **Save changes**, as the UI describes.
- Local Admin and Superadmin accounts must follow the configured MFA policy. OIDC sessions follow the identity provider flow.

**Disabling and deleting**

- Disabling a user blocks the account. Removing one assignment only removes that scope.
- Do not remove or disable the last active Superadmin.
- Deleting a staff account is permanent. Prefer disable when you only need to stop access.

**Acting on another Superadmin**

- Resetting another Superadmin's two-factor or password, or revoking their sessions, requires the acting Superadmin to confirm their own authenticator app, backup code, passkey or security key first. This protects against a single compromised Superadmin session being used to silently take over or lock out another Superadmin account. Acting on your own account never requires this.
- If you signed in through single sign-on and have no local password, you cannot set up any of these yourself to satisfy this. Registering a passkey or security key also needs a local password first. Ask another Superadmin who already has one confirmed to perform the action instead.

## 🔄 What changes after this action

New sessions use the updated assignments. Use **Active sessions** when access must end immediately.

## 🛠️ Common problems

| Problem | What it means and what to do |
|---------|------------------------------|
| **The user cannot sign in** | Check account status, sign-in method, and MFA requirements |
| **The user sees the wrong events** | Inspect every scope for their role type, not only the newest one |
| **A role option is unavailable** | An Administrator can only grant or remove the Operator role, and only for events in an organisation they administer. Everything else needs a Superadmin |
| **No role assigned after sign-in** | The account lands on My account with a notice until a Superadmin grants a usable assignment |
| **"You need a confirmed authenticator app, passkey, or security key..." when resetting another Superadmin's two-factor or password, or revoking their sessions** | Set up two-factor authentication on your own account first, then retry the action. If you have no local password (single sign-on only), you cannot do this yourself. Ask another Superadmin with a confirmed second factor to perform it instead |
| **A profile is saved but a role change is not** | The dialog stays open with the reason, and with what was not done still staged. Press **Save changes** again to retry it. When you close the dialog, a message says "Changes partly saved" and the list shows what was saved |
| **A confirmation (disable account, reset two-factor, revoke all sessions, change role) shows an error and stays open** | The action did not happen. The reason is shown inside the confirmation. Press the button again, or **Cancel**. While it works, the button shows a spinner and cannot be pressed twice |

**Loading problems**

| What you see | What it means and what to do |
|--------------|------------------------------|
| **The list shows grey boxes, or says "Taking longer than usual"** | The page is waiting for the server. Wait a moment and check your connection. See the notes below the table |
| **A warning says "Could not refresh this list, so it may show older details"** | What you did was saved and is already shown, but loading the list again afterwards failed, so some other rows may be out of date. Press **Retry** in the warning to load the current list |
| **A filter or picker says "Could not load events" (or organizations)** | The events it offers could not be loaded. Press **Retry** next to it. The rest of the page keeps working. In the Edit user dialog, a scope then shows only "Event" or "Organization" instead of its name until the Retry works, and the picker stays off |
| **Recent logins says "Could not load recent logins"** | The sign-ins could not be read. It does not mean there were none. Press **Retry** next to it. "No recent logins" is shown only when the server answered that there are none |

**While the list loads:**

- After 30 seconds it stops waiting and shows "The server did not answer in time" with a **Retry** button.
- While you search, filter or change page on Staff users or Role assignments, or after you edit, invite, delete or revoke on any of the three tabs, the rows stay on screen, dimmed and not clickable, until the new list arrives.

## 🔗 Related pages

- [Roles and Permissions](03-Roles-and-Permissions)
- [Organisation Administration](31-Organisation-Administration)
- [Identity and SSO](37-Identity-and-SSO)
- [Organisation Settings](34-Organisation-Settings)
- [My Account](02-My-Account)
