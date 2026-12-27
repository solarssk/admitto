import { safeOidcFetch } from "./safe-oidc-fetch.js";
import { assertSafeOidcFetchUrl } from "./safe-url.js";

export interface OidcDiscoveryDocument {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  userinfo_endpoint?: string;
  end_session_endpoint?: string;
}

// Optional trailing slash after the suffix - a plausible extra keystroke when copying a
// discovery URL - is stripped too, so it doesn't survive as a literal tail that fails the
// exact-suffix match below.
const WELL_KNOWN_SUFFIX_RE = /\/\.well-known\/openid-configuration\/?$/;

/**
 * Strip an accidentally-pasted discovery document URL down to the bare issuer. Many other apps'
 * OIDC setup docs have operators copy the full `.well-known/openid-configuration` URL; Admitto's
 * issuer must be the bare value (it's compared verbatim against every token's `iss` claim -
 * token.ts), and appending `.well-known/...` to an already-suffixed issuer 404s instead of
 * discovering anything. Does NOT add a trailing slash: a slash the IdP's own issuer doesn't have
 * would make every future token fail that verbatim comparison. See fetchOidcDiscovery for the
 * separate trailing slash needed only to build the discovery document's URL.
 */
export function normalizeIssuerInput(issuer: string): string {
  return issuer.trim().replace(WELL_KNOWN_SUFFIX_RE, "");
}

/**
 * What a 401 or a 403 from an endpoint of the provider usually means: the request did not get through to the provider, and something on
 * the way (a reverse proxy, a firewall) refused it. The words are fixed by the class of the answer: nothing of the answer itself is repeated.
 */
const BLOCKED_HINT = "A proxy or firewall in front of the provider may be blocking Admitto.";

/** What an empty list of keys means: the provider signs with a shared secret or has no key, and Admitto accepts only keys it can check. */
const NO_KEYS_HINT = "Set a signing key (RS256) on the provider. Admitto accepts only RS, ES and PS algorithms.";

/** The sentence that goes after the status an endpoint answered (with its full stop): for a 401 or a 403 only. */
function statusHint(status: number): string {
  return status === 401 || status === 403 ? `. ${BLOCKED_HINT}` : "";
}

/** Fetch and parse OIDC discovery document. */
export async function fetchOidcDiscovery(issuer: string): Promise<OidcDiscoveryDocument> {
  const base = normalizeIssuerInput(issuer);
  assertSafeOidcFetchUrl(base);
  // new URL(relative, base) only treats `base` as a directory when it ends in "/" - otherwise
  // its last path segment is replaced instead of kept. This trailing slash is purely local to
  // resolving the discovery URL and must never leak into a stored/returned issuer value.
  const discoveryBase = base.endsWith("/") ? base : `${base}/`;
  const url = new URL(".well-known/openid-configuration", discoveryBase).toString();
  assertSafeOidcFetchUrl(url);
  const res = await safeOidcFetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) {
    throw new Error(`OIDC discovery failed: HTTP ${res.status}${statusHint(res.status)}`);
  }
  const doc = (await res.json()) as Record<string, unknown>;
  const authorization_endpoint = doc["authorization_endpoint"];
  const token_endpoint = doc["token_endpoint"];
  const jwks_uri = doc["jwks_uri"];
  const docIssuer = doc["issuer"];
  if (
    typeof authorization_endpoint !== "string" ||
    typeof token_endpoint !== "string" ||
    typeof jwks_uri !== "string" ||
    typeof docIssuer !== "string"
  ) {
    throw new TypeError("OIDC discovery document missing required fields");
  }
  // OIDC Discovery 1.0 §4.3: the issuer value returned MUST be identical to the issuer URL that
  // was used to request the document. Skipping this lets a discovery response claim a different
  // issuer than the one actually configured/requested - since this returned value becomes the
  // provider's stored, trusted issuer (compared verbatim against every future token's `iss`
  // claim, see token.ts), an unchecked mismatch here would mean Admitto ends up trusting whichever
  // issuer the fetched document happens to claim, not the one an admin actually intended (ASVS
  // V10.5.3).
  // Tolerant of a trailing-slash difference only: pasting the full .../.well-known/openid-
  // configuration URL (the explicitly supported paste-and-correct flow, see
  // normalizeIssuerInput's own doc comment) always strips down to a no-trailing-slash `base`,
  // regardless of whether the IdP's real issuer has one - that ambiguity is inherent to the input,
  // not a sign of a different issuer, so a same-URL-modulo-trailing-slash match is still accepted.
  // The document's own exact docIssuer (trailing slash included) is still what gets returned/
  // stored below, unchanged - only this comparison is slash-insensitive, not the stored value
  // itself or its later verbatim comparison against token `iss` claims (bot review finding).
  const stripTrailingSlash = (value: string) => (value.endsWith("/") ? value.slice(0, -1) : value);
  if (stripTrailingSlash(docIssuer) !== stripTrailingSlash(base)) {
    throw new Error(`OIDC discovery issuer mismatch: requested "${base}", document claims "${docIssuer}"`);
  }
  const userinfo = doc["userinfo_endpoint"];
  const endSession = doc["end_session_endpoint"];
  assertSafeOidcFetchUrl(authorization_endpoint);
  assertSafeOidcFetchUrl(token_endpoint);
  assertSafeOidcFetchUrl(jwks_uri);
  if (typeof userinfo === "string") {
    assertSafeOidcFetchUrl(userinfo);
  }
  if (typeof endSession === "string") {
    assertSafeOidcFetchUrl(endSession);
  }
  return {
    issuer: docIssuer,
    authorization_endpoint,
    token_endpoint,
    jwks_uri,
    userinfo_endpoint: typeof userinfo === "string" ? userinfo : undefined,
    end_session_endpoint: typeof endSession === "string" ? endSession : undefined,
  };
}

/** Verify discovery + JWKS endpoints respond (no secret in result). */
export async function testOidcConnection(input: {
  issuer: string;
  authorization_endpoint?: string;
  token_endpoint?: string;
  jwks_uri?: string;
  userinfo_endpoint?: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    if (input.userinfo_endpoint) assertSafeOidcFetchUrl(input.userinfo_endpoint);
    let jwksUri = input.jwks_uri;
    if (input.authorization_endpoint && input.token_endpoint && input.jwks_uri) {
      assertSafeOidcFetchUrl(input.authorization_endpoint);
      assertSafeOidcFetchUrl(input.token_endpoint);
      assertSafeOidcFetchUrl(input.jwks_uri);
    } else {
      const discovery = await fetchOidcDiscovery(input.issuer);
      jwksUri = input.jwks_uri ?? discovery.jwks_uri;
    }
    if (!jwksUri) {
      return { ok: false, error: "JWKS URI is required" };
    }
    assertSafeOidcFetchUrl(jwksUri);
    const res = await safeOidcFetch(jwksUri, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) {
      return { ok: false, error: `JWKS endpoint returned HTTP ${res.status}${statusHint(res.status)}` };
    }
    const body = (await res.json()) as { keys?: unknown };
    if (!Array.isArray(body.keys) || body.keys.length === 0) {
      return { ok: false, error: `JWKS document has no keys. ${NO_KEYS_HINT}` };
    }
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Connection test failed";
    return { ok: false, error: message };
  }
}
