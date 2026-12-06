# Security controls: reverse proxy, client IP and outbound requests

How Admitto reads the client IP behind a proxy (`TRUST_PROXY`) and how it blocks server-side request forgery (SSRF) on outbound HTTP.

[Back to the overview](../SECURITY-CONTROLS.md)

## Reverse proxy and client IP (`TRUST_PROXY`)

`X-Forwarded-*` headers are honoured only when **both** are true:

- `TRUST_PROXY=true`, **and**
- the request's direct TCP peer is inside `TRUSTED_PROXY_CIDRS` (default in [`deploy/.env.example`](../../../deploy/.env.example), loopback-only if unset).

`TRUST_PROXY` alone is not a trust boundary: anything that can reach the app directly could otherwise set these headers itself.

| Header | Used for |
|--------|----------|
| `X-Forwarded-For` (rightmost hop outside `TRUSTED_PROXY_CIDRS`) | Rate limits (an IPv6 client is keyed by its /64 network, an IPv4-mapped address as its IPv4), audit IP, login throttling |
| `X-Forwarded-Proto`, `X-Forwarded-Host` | CSRF origin check on mutating POSTs |
| `X-Forwarded-Proto` | Session cookie `Secure` flag |

**Implementation:** [`apps/web/src/rate-limit/trust-proxy.ts`](../../../apps/web/src/rate-limit/trust-proxy.ts) (the `TRUSTED_PROXY_CIDRS` peer check), consumed by [`client-ip.ts`](../../../apps/web/src/rate-limit/client-ip.ts), [`same-origin-post.ts`](../../../apps/web/src/auth/same-origin-post.ts), and `isSecureRequest` in [`is-secure-request.ts`](../../../apps/web/src/is-secure-request.ts) (used for the session cookie `Secure` flag).

**Operator requirement:**

- The edge proxy should set a **single** trusted client IP (e.g. nginx `proxy_set_header X-Forwarded-For $remote_addr`).
- The app takes the **rightmost** hop that is not inside `TRUSTED_PROXY_CIDRS`, so a client-supplied prefix in an appended chain is ignored.
- Every proxy in a multi-proxy chain must be listed in `TRUSTED_PROXY_CIDRS`. Otherwise the nearest unlisted proxy is taken for the client, and everyone behind it shares one rate-limit bucket.

**Malformed forwarded headers.** Malformed or non-IP first hops fall back to the TCP remote address, so one client cannot interfere with another client's rate limit.

**Peer allowlist.**

- `TRUSTED_PROXY_CIDRS` is a peer allowlist. Forwarded headers are trusted only when the direct connection comes from an address inside it.
- So a client that reaches the app directly (misconfigured port exposure, or from elsewhere on the same network) cannot forge its own rate-limit IP, CSRF origin, or cookie `Secure` flag.

**Residual risk.**

- The default deploy topology pins `TRUSTED_PROXY_CIDRS` to the whole `internal` compose network subnet, not just the `proxy` container's individual address. So a compromise of another container on that same network (`db`, `redis`, `worker`) could still inject these headers.
- Narrowing to a single pinned container IP was judged not worth the added operational fragility (static IPs in Compose).
- This subnet-level allowlist is still a materially smaller trust boundary than "any direct connection."

When `TRUST_PROXY` is unset/false, forwarded headers are ignored for IP, CSRF origin, and cookie `Secure` flag (direct socket / request URL used) regardless of peer.

---

## Outbound HTTP (SSRF mitigation)

Superadmin identity-provider **Discover** / **Test connection** and runtime OIDC token/JWKS fetches (and Cloudflare Access JWKS) use [`assertSafeOidcFetchUrl`](../../../packages/auth/src/oidc/safe-url.ts) plus [`safeOidcFetch`](../../../packages/auth/src/oidc/safe-oidc-fetch.ts) / pinned JWKS verifiers:

- HTTPS is required in production (HTTP loopback is allowed in development for mock IdPs).
- **Blocked addresses.** Literal private, link-local, carrier-grade NAT (100.64.0.0/10, which includes Tailscale addresses), multicast/reserved, and metadata hostnames are rejected, including IPv4 embedded in NAT64/6to4 IPv6 literals. Operators who reach an IdP over a tailnet add its exact host to the SSO allowlist.
- **DNS resolve-and-pin.**
  - The hostname is resolved once (5 min TTL) and validated.
  - Then the outbound connection uses a custom undici `lookup` to the validated address, while the request URL keeps the original hostname (correct Host/SNI).
  - All validated A/AAAA records are cached. On network-unreachable failures, the client retries the next record.
  - Redirects are handled manually, with the SSRF re-check on every hop.
- **Bounded responses.** The response body is read before the pinned connection is closed and may not exceed 1 MiB. A larger discovery document, token response or key set is rejected instead of being buffered without limit.

Admin UI discover/test requires a **superadmin** session (or a Cloudflare Access JWT with instance admin role).

**Residual risk.** A compromised superadmin account can still trigger outbound fetches to **public** URLs the instance can reach. Perimeter egress filtering remains an operator control.

**Self-hosted private SSO allowlist:**

- **What it is:** `SSO_PRIVATE_DESTINATION_ALLOWLIST` (comma-separated exact hostnames or IP
  literals, case-insensitive) is an ops-only escape hatch that works in production.
- **What it bypasses:** listed destinations skip the private/loopback checks for identity outbound
  fetches.
- **Scope:** one list covers every configured provider that shares those hosts (OIDC today;
  intended for future SAML metadata fetches on the same guard).
- **Residual risk:** a compromised admin can still point provider settings at any allowlisted
  name; keep the list minimal and ensure DNS for those names is under operator control. HTTPS
  remains required.
- **Where to set it:** on `app`.

**Mail transport destinations.**

- The same class of guard also covers the SMTP host, the Power Automate webhook URL, and the bounce-detection IMAP host.
- Each is checked against a private/loopback/link-local/cloud-metadata blocklist both when saved and immediately before the server connects.
- The real connection is pinned to the already-validated address, closing the same DNS-rebinding gap the OIDC guard closes.

Separately, event-level dedicated mail transport also requires superadmin (matching the organization-wide Mail settings page).

- It cannot silently send the organization's real SMTP password or Power Automate key to a connection target the event override changed.
- Saving or sending requires that override to also supply its own credential.

**Self-hosted private MTA allowlist:**

- **What it is:** `MAIL_PRIVATE_DESTINATION_ALLOWLIST` (comma-separated exact hostnames or IP
  literals, case-insensitive) is an ops-only escape hatch that works in production.
- **What it bypasses:** listed destinations skip the private/loopback checks at save and connect.
  This is narrower than `ALLOW_PRIVATE_MAIL_DESTINATIONS=true`, which remains non-production only
  (global bypass).
- **Residual risk:** a compromised admin can still point mail settings at any allowlisted name;
  keep the list minimal and ensure DNS for those names is under operator control.
- **Where to set it:** on both `app` and `worker`.

**Weather and maps destinations.** The same DNS-pin-and-connect pattern also covers three admin-configurable external-service URLs under Organisation Settings → External services.

- Each re-resolves its hostname and pins the outbound connection to the validated address at request time.
- That closes the same DNS-rebinding gap as the OIDC and mail guards above.

| Service | Configurable URL | Implementation |
|---------|-------------------|-----------------|
| Weather | Open-Meteo base URL | `apps/web/src/weather/open-meteo-client.ts` |
| Geocoding | Nominatim base URL | `apps/web/src/maps/nominatim-provider.ts` |
| Map tiles | Map tile-server URL | `apps/web/src/maps/static-map.ts` |

**Notification webhook destination.** The organisation's alert webhook (Organisation Settings → Notifications, superadmin only) is checked by `assertSafeWebhookUrl` (`packages/notifications/src/channels/webhook.ts`) when saved. It is re-resolved and pinned to the validated address at every send, with a 15 s timeout.

- HTTPS is required (plain HTTP loopback only outside production), and private, loopback, link-local and cloud-metadata hosts are rejected.
- There is no allowlist escape hatch for this destination.
- The Send test action is rate limited per user.

**Bot challenge destination (registration form).** The Cloudflare Turnstile check of the public registration form (`apps/web/src/registration/bot-challenge.ts`) posts the saved secret key and the guest's token to one fixed address, `https://challenges.cloudflare.com/turnstile/v0/siteverify`.

- The address is a constant. No setting and no request can change it, so there is nothing for an SSRF guard or a DNS pin to protect.
- A redirect fails the call, so the secret key never follows one to another host.
- The whole exchange, answer included, gets 5 s, with no retry (a token works once). The answer is read up to 16 KB.
- The visitor's IP address is not sent. The token and the secret key are never logged, and the check writes no log line of its own.
- **The check fails closed.** Missing keys, a database that cannot be read, a network error, a timeout, a non-2xx answer, a body that is not the expected JSON, a token solved on another host and a token made for another event each refuse the submission. Only a confirmed pass lets it through. Without both keys, a form that uses a public link or a password is closed, also on `localhost`.
- **Test keys.** Cloudflare's published test keys cannot open the form. The always-pass secret answers for `example.com` with no event binding, and the check refuses it as a configuration problem (503). A local run needs a real widget that lists `localhost` as a hostname.
- **Egress.** The `app` container needs outbound HTTPS to `challenges.cloudflare.com`. Where egress is filtered, allow that host, or the form answers 503.
- The keys are set by a superadmin only (Organisation Settings → External services). The secret key is stored encrypted, shown to no one after saving, and every change is in the audit log with field names only.

**PassCreator call pacing** (not SSRF: availability and abuse hardening). Every outbound call to PassCreator (issue, void, restore, delete, push, search, webhook key fetch) goes through one choke point, `PassCreatorClient.requestRaw`. It paces requests proactively, rather than reacting to a 429 after PassCreator's own limit is already exceeded.

- **Spacing.** At least 150ms between calls, across every caller: single and bulk admin wallet actions, the background wallet-push/wallet-sync workers, and webhook resubscribe-on-save.
  - It holds regardless of how many separate requests or client instances are triggering them concurrently.
  - This keeps Admitto's outbound traffic under PassCreator's documented account-wide 600 req/min limit even under a burst (e.g. several bulk actions started at once).
- **Multi-process coordination.** With `REDIS_URL` configured, pacing is coordinated across every server process via a Redis-backed gate (`packages/wallet/src/passcreator-pace-gate.ts`). Without it, each process paces only its own calls, so the combined rate across processes could exceed the intended pace.
- **Relationship to the [rate limits](rate-limiting.md#rate-limiting).**
  - Those bound how much work an admin can queue up. This pacing bounds how fast that work actually reaches PassCreator.
  - So a bulk wallet action against a selection takes proportionally longer than a non-wallet bulk action, by design, rather than firing every call at once and having a chunk fail once PassCreator's limit was exceeded.
- **Attendee caps.** Bulk wallet actions on a whole selection are capped at 100 attendees per request (down from the general 500 bulk-action cap), so a full-size request stays within a typical reverse proxy's response timeout.
  - Bulk-erase, bulk-remove and bulk-revoke-pass share that same 100-attendee cap whenever the target event has wallet configured. In that case all three can also reach PassCreator once per selected attendee.
  - An event with no wallet configured keeps the general 500-attendee cap for all three, since none of them can reach PassCreator at all.
