import type { ReactNode } from "react";
import type { RegistrationRedirectUriDto } from "../api/types.js";
import { EVENT_ADDRESS_HINT, GATEWAY_NOTE, PROVIDER_NOTE, REDIRECT_HINT, UNVERIFIED_NOTE } from "./registrationSsoTexts.js";
import { RetryHint } from "../components/RetryHint.js";
import { keepLastWords } from "../utils/keep-last-words.js";
import { CopyField } from "../components/CopyField.js";
import { ItPanel } from "./ItSetup.js";

const NO_INSTANCE_ADDRESS = "There is no return address yet, because the Instance URL is not set. Set it under General in Organisation settings.";

/** The host of a return address. */
function hostOf(uri: string): string {
  return new URL(uri).host;
}

/** The restriction of the company SSO as saved: the claim and its values, or none. */
export interface SavedClaim {
  name: string | null;
  values: readonly string[];
}

/** The return address that belongs to the event's own address, when the event has one and the instance knows it. */
export function eventReturnAddress(uris: readonly RegistrationRedirectUriDto[], ownDomain: string | null): RegistrationRedirectUriDto | null {
  if (ownDomain === null) return null;
  return uris.find((entry) => entry.host === "event_domain" && hostOf(entry.uri) === ownDomain) ?? null;
}

/**
 * A step with the words a person types or matches (a path, a claim) in the font of code, at the size of the text around them. The words are
 * found by their own letters, so this is for the fixed sentences only: the name of a claim is whatever the superadmin typed, and is set with
 * `<code>` where the sentence is built (`ClaimStep`).
 */
function withCode(text: string, literals: readonly string[]): ReactNode[] {
  const parts: ReactNode[] = [];
  let rest = text;
  while (rest !== "") {
    let at = -1;
    let found = "";
    for (const literal of literals) {
      const index = rest.indexOf(literal);
      if (index !== -1 && (at === -1 || index < at)) {
        at = index;
        found = literal;
      }
    }
    if (at === -1) {
      parts.push(rest);
      break;
    }
    if (at > 0) parts.push(rest.slice(0, at));
    parts.push(<code key={parts.length}>{found}</code>);
    rest = rest.slice(at + found.length);
  }
  return parts;
}

const GATEWAY_CODE = ["/sso/callback", "/r/*", "/legal/*"] as const;
const PROVIDER_CODE = ["RS256", "email_verified", "true"] as const;

/**
 * The step that names the claim and its values, with both in code. It reads the same as `claimSentence`. A step is a flex column (the
 * return address is a second block under its words), so the words and the code of one sentence must be in ONE element, or each piece
 * of text and each `<code>` becomes a line of its own.
 */
function ClaimStep({ claim }: Readonly<{ claim: SavedClaim & { name: string } }>) {
  const which = claim.values.length === 1 ? "this value" : `one of these ${claim.values.length} values`;
  return (
    <span>
      The identity provider must send the claim <code>{claim.name}</code> with {which}: <code>{claim.values.join(", ")}</code>.{" "}
      {keepLastWords("Guests with other values cannot register.")}
    </span>
  );
}

function claimSentence(claim: SavedClaim & { name: string }): string {
  const which = claim.values.length === 1 ? "this value" : `one of these ${claim.values.length} values`;
  return `The identity provider must send the claim ${claim.name} with ${which}: ${claim.values.join(", ")}. Guests with other values cannot register.`;
}

/** The instructions for the company SSO as plain text, whole in themselves: a person can read them and so can an agent. */
function ssoInstructionsText(addresses: readonly string[], claim: SavedClaim): string {
  const steps = [
    ...(addresses.length === 0 ? [] : [`At the identity provider, add ${addresses.length === 1 ? "this allowed redirect (callback) address" : "these allowed redirect (callback) addresses"}: ${addresses.join(", ")}`]),
    "If a gateway such as Cloudflare Access stands in front of Admitto, it must let the paths /sso/callback, /r/* and /legal/* through without asking for a sign-in.",
    PROVIDER_NOTE,
    ...(claim.name === null ? [] : [claimSentence({ ...claim, name: claim.name })]),
  ];
  return [
    "Set up Company SSO (OpenID Connect) for the guest registration of an event in Admitto.",
    "",
    ...steps.map((step, index) => `${index + 1}. ${step}`),
    "",
    "Report back when it is done.",
  ].join("\n");
}

/** One return address to enter at the identity provider, in a grey read only box with the button that copies it on its left. */
function ReturnAddress({ label, uri }: Readonly<{ label: string; uri: string }>) {
  return (
    <div className="access-dns access-dns--single">
      <CopyField label={label} value={uri} placeholder="" copyLabel={`Copy the ${label.toLowerCase()}`} />
    </div>
  );
}

/** The first step: the return address of the instance, or why there is none to show (it could not be read, or the instance has no address). */
function InstanceAddress({
  instanceUri,
  readFailed,
  retrying,
  onRetry,
}: Readonly<{ instanceUri: string | null; readFailed: boolean; retrying: boolean; onRetry: () => void }>) {
  if (readFailed) {
    return <RetryHint message="Could not read the return addresses." busy={retrying} onRetry={onRetry} retryLabel="Retry reading the return addresses" />;
  }
  if (instanceUri === null) return <span>{keepLastWords(NO_INSTANCE_ADDRESS)}</span>;
  return (
    <>
      <span>{keepLastWords(REDIRECT_HINT)}</span>
      <ReturnAddress label="Return address" uri={instanceUri} />
    </>
  );
}

/**
 * What the organisation's IT department does for the company SSO of this event: the return addresses
 * to enter at the identity provider (the instance's, and the event's own when it has one), the gateway, and the claim that was set above.
 */
export function SsoItSetup({
  instanceUri,
  eventUri,
  claim,
  readFailed,
  retrying,
  onRetry,
}: Readonly<{
  instanceUri: string | null;
  eventUri: RegistrationRedirectUriDto | null;
  claim: SavedClaim;
  /** The return addresses could not be read: that is not the same as the instance having none. */
  readFailed: boolean;
  retrying: boolean;
  onRetry: () => void;
}>) {
  const addresses = [...(instanceUri === null ? [] : [instanceUri]), ...(eventUri === null ? [] : [eventUri.uri])];
  return (
    <ItPanel text={ssoInstructionsText(addresses, claim)}>
      <li>
        <InstanceAddress instanceUri={instanceUri} readFailed={readFailed} retrying={retrying} onRetry={onRetry} />
      </li>
      {eventUri !== null && (
        <li>
          <span>{keepLastWords(eventUri.verified ? EVENT_ADDRESS_HINT : `${EVENT_ADDRESS_HINT}${UNVERIFIED_NOTE}`)}</span>
          <ReturnAddress label={`Return address for ${hostOf(eventUri.uri)}`} uri={eventUri.uri} />
        </li>
      )}
      <li>
        <span>{withCode(keepLastWords(GATEWAY_NOTE), GATEWAY_CODE)}</span>
      </li>
      <li>
        <span>{withCode(keepLastWords(PROVIDER_NOTE), PROVIDER_CODE)}</span>
      </li>
      {claim.name !== null && (
        <li>
          <ClaimStep claim={{ ...claim, name: claim.name }} />
        </li>
      )}
    </ItPanel>
  );
}
