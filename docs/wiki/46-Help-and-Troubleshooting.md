# Help and Troubleshooting

**Audience:** All staff · **Required role:** Any staff role · **Feature status:** ✅ Available · **Last verified:** Admitto 0.7.4

Start with the page for the failed workflow:

| Problem | First page to use |
|---|---|
| Your own sign-in or MFA | [My Account](02-My-Account) |
| Missing access, or an access-scope or provider problem that an admin must fix | [Users and Roles Administration](32-Users-and-Roles-Administration) or [Identity and SSO](37-Identity-and-SSO) |
| Invalid, warning, or skipped import rows | [Importing Attendees](09-Importing-Attendees) and [Import File Reference](42-Import-File-Reference) |
| Template preview or test failure | [Email Templates](21-Email-Templates) and [Advanced Email Templates](22-Advanced-Email-Templates) |
| Failed, bounced, or rejected delivery | [Email Delivery Statuses](26-Email-Delivery-Statuses) |
| Wallet pass not created, not updating, or wallet badge link empty | [Wallet Passes Overview](39-Wallet-Passes-Overview) |
| Invalid or revoked check-in result | [Scanning Tickets and Results](28-Scanning-Tickets-and-Results) |
| No manual lookup result or wrong admission | [Manual Lookup and Corrections](29-Manual-Lookup-and-Corrections) |
| Offline or reconnecting check-in | [Check-in Connection Problems](30-Check-in-Connection-Problems) |
| Instance configuration or logs | [Organisation Settings](34-Organisation-Settings) and [Logs and Audit](35-Logs-and-Audit) |
| System health or support dump for a bug report | [Organisation Settings](34-Organisation-Settings) → Health check |

## Report a product problem

1. Record the Admitto version and build commit shown in the interface (sidebar footer), for example `vX.Y.Z · 68e3f79`. The commit should match the commit of that release's tag on GitHub.
2. Optional: open **Organisation settings → Health check**, use **Copy for GitHub Issue**, and paste the snapshot into the bug form. Remove any remaining secrets or personal data before posting.
3. Record the page, the approximate time, the expected result and the safe error text.
4. Remove attendee data, addresses, ticket links, QR values, secrets and provider responses.
5. Use the repository's [bug report form](https://github.com/solarssk/admitto/issues/new?template=bug.yml).

For a suspected security problem, use the [security reporting policy](https://github.com/solarssk/admitto/blob/main/SECURITY.md) instead of a public issue.
