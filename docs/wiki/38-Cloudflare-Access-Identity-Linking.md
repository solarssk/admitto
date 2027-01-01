# Cloudflare Access - Identity Linking

**Audience:** Superadmins · **Required role:** Superadmin · **Feature status:** ✅ Available · **Last verified:** Admitto 0.6.0

## 🎯 What this page helps you do

Bind Cloudflare Access sign-ins to an existing, already-linked Admitto account, so a staff member who has signed in through your direct OIDC provider (for example Authentik, Okta, Microsoft Entra ID, or OneLogin) once can pass through Cloudflare Access and land in the admin panel without a second Admitto sign-in screen. This page covers the identity-linking layer specifically. Set up the base Cloudflare Access connection first from [Identity and SSO](37-Identity-and-SSO).

## Why two separate sign-ins

Cloudflare Access and Admitto's own direct sign-in both end up talking to your identity provider, but they answer two different questions, and neither replaces the other:

```mermaid
flowchart TD
    Staff(("Staff member"))
    Staff --> Login["Admitto /login"]
    Staff --> Cloudflare["Cloudflare Access"]
    Login --> IdpA["Identity provider<br/>(Admitto's own app)"]
    Cloudflare --> IdpC["Identity provider<br/>(Cloudflare's app)"]
    IdpA --> Login
    IdpC --> Cloudflare
    Login -->|"verifies the token itself,<br/>creates the account link"| Account[("Local Admitto account + role")]
    Cloudflare -->|"only forwards a verified identity"| Check{"Matches an<br/>existing link?"}
    Check -->|"yes"| Account
    Check -->|"no"| Deny["Denied - no account guessed"]
```

- **Cloudflare Access decides whether a request reaches Admitto at all.** It is a perimeter control, closer to a guard checking ID at a building's front door than to Admitto's own sign-in. It has no concept of Admitto's user accounts or roles - it only knows "the identity provider verified this person," using its own registered application there, separate from Admitto's.
- **Admitto's own direct sign-in decides who that person is inside Admitto, and what they can do.** That only ever comes from an account that has already signed in through the direct provider itself - the one thing that actually teaches Admitto "this identity is this specific local account with this specific role." Cloudflare passing someone through never creates or implies that link on its own.
- Disabling Cloudflare Access does not disable sign-in: staff can still reach `/login` and sign in through the direct provider, entirely bypassing Cloudflare. The reverse also holds - if Cloudflare Access itself has an outage while the identity provider is healthy, staff are not locked out as long as `/login` stays reachable outside Cloudflare's protected paths (see Important decisions below), since the direct sign-in talks to the identity provider on its own, independent of Cloudflare.
- Your identity provider's own event log may not show a clearly labelled "Admitto" entry for a Cloudflare Access sign-in - from its side, that sign-in only ever authorized the generic Cloudflare application, not Admitto specifically. The direct sign-in is the one it logs against an application actually named for Admitto.

## ✅ Before you start

- Complete both the direct OIDC provider setup and the base Cloudflare Access connection (team URL, audience tag, protected paths) described in [Identity and SSO](37-Identity-and-SSO) first.
- Keep a way back into Admitto that does not depend on Cloudflare before changing anything here - a break-glass local password session, or network access to the origin that bypasses Cloudflare.
- Confirm exactly which application at your identity provider Cloudflare authenticates against. If more than one application could plausibly be it (for example a separate account-provisioning integration sitting alongside the sign-in one), match it by its **Client ID** in Cloudflare's identity provider settings rather than guessing from a similar-looking name.

> [!CAUTION]
> A wrong claim name or a mismatched identifier silently blocks every sign-in through Cloudflare, including your own, with no fallback on the same path once Cloudflare is already enforcing on it. Verify each change in Cloudflare's own identity provider Test result before touching a real sign-in.

## 🪜 Steps

1. At your identity provider, add a custom claim that returns a stable identifier for the signed-in user, for example `admitto_identity`.
   - Providers name this differently: a scope mapping, attribute mapping, or claim mapping, depending on the provider.
   - In Authentik, this is **Customization → Property Mappings → Create**, an OAuth2/OpenID Provider Scope Mapping, with a Python expression such as:

     ```python
     return {"admitto_identity": request.user.uid}
     ```
   - Okta, Microsoft Entra ID, and OneLogin each have an equivalent mechanism under their own name (for example custom authorization server claims, optional claims, or app parameters). Check your provider's own documentation for the exact steps.
   - Whichever provider you use, attach the claim to a scope Cloudflare already requests by default, such as `profile`, rather than inventing a new scope name of your own. Cloudflare only receives claims tied to scopes it actually asks for.
2. Attach the new claim to the specific application your identity provider uses for Cloudflare (matched by Client ID, see Before you start) - creating the claim in step 1 does not attach it to anything by itself in most providers, including Authentik.
3. Confirm that application produces the exact same identifier for a given person as the application Admitto's direct sign-in already uses.
   - Many providers can compute a different, per-application identifier by default (sometimes described as pairwise or hashed), rather than one stable value shared across every application. If yours does, set both applications to the same, non-hashed mode (Authentik calls this setting **Subject mode**).
   - Warning: do not change this setting on the application Admitto's direct sign-in already uses if any account has signed in through it. That orphans its existing links.
4. If the direct provider has group-to-role mappings configured, repeat steps 1-3 for a second, bounded claim carrying only the groups Admitto's mappings actually use (for example `admitto_groups`) - do not forward an entire directory-wide group list.
5. In Cloudflare Zero Trust, open **Integrations → Identity providers**, edit your identity provider entry, and add your claim name(s) from steps 1 and 4 under **OIDC Claims**. This is a different field from **OIDC Scopes** further down the same page: Scopes controls what Cloudflare requests, Claims controls what Cloudflare actually copies into the signed Access JWT it sends to Admitto. Adding a claim name only under Scopes forwards nothing.
6. Click **Test** on that same Cloudflare identity provider page and confirm your claim name (for example `admitto_identity`) appears under `oidc_fields` with a real value, before testing an actual sign-in.
7. Select this direct provider as **Direct identity provider** in Admitto's Cloudflare Access settings (see [Identity and SSO](37-Identity-and-SSO)) if you have not already, and confirm the account you will test with has signed in through the direct provider at least once - that sign-in is what actually creates the link Cloudflare's assertion will match against.
8. Sign in through the Cloudflare-protected URL in a private/incognito window. You should land directly in the admin panel with no second Admitto sign-in screen.

## 🎉 Expected result

A staff member already linked to the selected direct provider signs in through Cloudflare Access and enters the admin panel directly. Anyone Cloudflare authenticates who has never signed in through that direct provider is denied, with no account created and no link guessed from their email address.

## ⚖️ Important decisions

**What Cloudflare Access does and does not decide**

- Cloudflare Access only decides whether a request reaches Admitto at all. It never decides which local account or role a person gets. That always comes from an existing, explicit link to the selected direct provider, created the normal way by a real sign-in through that provider.
- There is no automatic account creation and no linking by email on this path.
- Role grants for a Cloudflare sign-in come only from the group claim configured in steps 4-5, never from any group data Cloudflare provides natively.

**Which paths it covers**

- This automatic sign-in applies to `/admin`, `/api/admin/*`, and the check-in scan and lookup API. It does not apply to Admitto's own `/login` page, which is unrelated to Cloudflare Access and always shows the password form, whether or not Cloudflare also protects that path.
- Which paths Cloudflare gates at the edge is a separate choice. You make it in the Cloudflare Access application, independent of anything configured in Admitto.
- Admitto's own **Protected URL paths** field (Organisation settings → Identity → Cloudflare Access, see [Identity and SSO](37-Identity-and-SSO)) only drives Admitto-side decisions, such as the check-in redirect fallback described below. It never configures Cloudflare itself.
- If your Cloudflare Access application was created before check-in accepted this identity, or its path match otherwise still lists only `/admin` and `/api/admin/*`, add `/api/checkin` to that application directly. Until you do, Cloudflare never forwards a token on check-in requests. Scanning then falls back to requiring an ordinary Admitto session, even though `/admin` itself works through Cloudflare.
- Protecting `/login` with Cloudflare too stops anyone reaching the password form without first clearing Cloudflare. But it removes the form as a recovery path if Cloudflare or the identity provider ever has an outage. Decide this deliberately, not by default.

**Staff who sign in without Cloudflare**

A staff account that signs in **without** going through Cloudflare Access (local password, or directly through your identity provider) gets a normal Admitto session, not a Cloudflare Access identity.

If that account's usual landing page is `/admin` and Cloudflare protects that path, the sign-in and any two-factor step still complete normally. But the session cannot reach `/admin` itself, since only a Cloudflare Access identity can. This is expected, not a failed sign-in. Admitto falls back to another landing page:

- **If at least one event exists:** the account lands on the check-in surface (`/operator`) instead. Every admin and superadmin can already use that page, and it is not behind Cloudflare.
- **If the instance is brand-new with no events yet:** there is no check-in surface to use either, so Admitto falls back one step further, to My account (`/account`).

## 🔄 What changes after this action

Staff already linked to the selected direct provider skip Admitto's own sign-in screen when arriving through Cloudflare Access. Nobody else gains access through this path. Local-password and direct-OIDC sign-in still work exactly as before for every account whose landing page isn't `/admin`; for one whose landing page is `/admin` and is now Cloudflare-protected, see the check-in redirect behaviour described above.

## 🛠️ Common problems

| Problem | What it means and what to do |
|---------|------------------------------|
| **A local password or direct sign-in lands on the check-in screen instead of the admin panel** | Expected once Cloudflare protects `/admin` (see Important decisions above). The sign-in itself succeeded. Only a Cloudflare Access identity can reach `/admin` |
| **Signing in through Cloudflare Access reaches the admin panel, but live check-in scanning still asks for an Admitto session** | The Cloudflare Access application's own path match likely does not include `/api/checkin` yet. Add it there. Admitto's own Protected URL paths setting alone has no effect on what Cloudflare forwards |
| **Everything above looks correct, but sign-in still fails the same way** | The browser may still be using a Cloudflare Access session issued before the fix. Sign out of Cloudflare Access itself, not just Admitto, or test from a private window that has never used this Access application before |

**Sign-in through Cloudflare shows a generic access-denied page and you need the specific reason**

The page says, for example, "You signed in through Cloudflare Access, but this account has no admin access." Open the System logs in [Logs and Audit](35-Logs-and-Audit) and look for `auth.cf_access` entries. Every failed attempt logs a specific `reason`:

| Reason | What it means and what to do |
|--------|------------------------------|
| `missing_canonical_identity` or `invalid_canonical_identity` | Cloudflare is not sending a usable claim at all. Most often it was added under OIDC Scopes instead of OIDC Claims (step 5), or the value looks like an email address, which is rejected on purpose. Re-check step 5 and Cloudflare's own Test result |
| `source_identity_not_linked` | The value Cloudflare sent does not match any existing link to the direct provider. Either the account has never signed in through that direct provider yet (step 7), or the two applications at your identity provider compute different identifiers for the same person (step 3) |
| `source_provider_not_configured` or `source_provider_unavailable` | No Direct identity provider is selected in Admitto's Cloudflare Access settings, or the one selected is currently disabled |
| `source_groups_unavailable` | The direct provider has group-to-role mappings configured, but this sign-in did not carry a usable group claim. Add or fix the group claim the same way as the identity claim (steps 4-5) |
| `source_user_inactive` | The linked local account is deactivated |
| `cloudflare_subject_already_linked` | This Cloudflare identity is already bound to a different local account than the one the claim points to |

## 🔗 Related pages

- [Identity and SSO](37-Identity-and-SSO) - base OIDC and Cloudflare Access setup
- [Logs and Audit](35-Logs-and-Audit) - where to read `auth.cf_access` reason codes
- [Organisation Settings](34-Organisation-Settings)
