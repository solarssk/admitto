import { useCallback } from "react";
import { SSO_QUESTION_CLAIMS_MAX } from "@admitto/shared";
import { fetchRegistrationSettings } from "../api/client.js";
import type { EventCustomFieldDto, EventCustomFieldRecipient, EventSsoClaimDto, RegistrationSettingsDto } from "../api/types.js";
import { useLoadingGate } from "../hooks/useDelayedLoading.js";
import { lookupReady, useOptionsLoad, type OptionsLoad } from "../hooks/useOptionsLoad.js";
import { questionTakesSsoClaim, typeTakesSsoClaim } from "./fieldRules.js";

const READ_FALLBACK = "Could not read the company sign-in of this event.";

/** What an event offers to fill a question from: the claims of the provider of its company sign-in (the SAVED provider, as the
 * Details card of the registration settings offers them). */
export interface SsoQuestionClaims {
  /** Guests of this event sign in with a company account, so a question may take one of its claims. */
  used: boolean;
  /** The event has a provider saved, so an empty list means that the provider lists no claims. */
  hasProvider: boolean;
  claims: readonly EventSsoClaimDto[];
}

export function ssoQuestionClaimsOf(settings: Pick<RegistrationSettingsDto, "access_methods" | "sso_provider">): SsoQuestionClaims {
  return {
    used: settings.access_methods.includes("sso"),
    hasProvider: settings.sso_provider !== null,
    claims: settings.sso_provider?.claims ?? [],
  };
}

export interface SsoQuestionClaimsLoad extends Pick<OptionsLoad<unknown>, "error" | "retry" | "retrying" | "slow"> {
  /** Null while the settings of the event are being read, and when that failed (`error` says so). */
  claims: SsoQuestionClaims | null;
  /** The read has been on its way for more than 200ms (and then stays for at least 400ms), so the control shows its placeholder: an answer that comes
   * sooner shows none, and a control that is never there does not flash. */
  waiting: boolean;
  /** `slow`: the read has been on its way for more than 8 seconds. */
}

/** The claims an event offers for its questions, read while `enabled` (the window of a question is open) from the registration settings of
 * the event, so that a provider that changed meanwhile is read afresh each time. A failure has a Retry that reruns this read only. */
export function useSsoQuestionClaims(eventId: string, enabled: boolean): SsoQuestionClaimsLoad {
  const load = useCallback(async (signal: AbortSignal) => [ssoQuestionClaimsOf(await fetchRegistrationSettings(eventId, signal))], [eventId]);
  const lookup = useOptionsLoad(load, READ_FALLBACK, enabled);
  const gate = useLoadingGate(lookup.loading);
  return {
    claims: lookupReady(lookup) ? (lookup.items[0] ?? null) : null,
    error: lookup.error,
    retry: lookup.retry,
    retrying: lookup.retrying,
    slow: lookup.slow,
    waiting: gate.showIndicator,
  };
}

/** How many questions of the event other than this one take a claim: an event has room for `SSO_QUESTION_CLAIMS_MAX`. */
export function otherClaimedQuestions(fields: readonly EventCustomFieldDto[], sourceField: string): number {
  return fields.filter((field) => field.source_field !== sourceField && typeof field.rules?.sso_claim === "string" && field.rules.sso_claim !== "").length;
}

export const CLAIM_HINTS = {
  normal: "A guest who signs in sees this answer filled from the company account and locked. With no value there, they type it.",
  companion: "A companion has no company account, so this question cannot be filled from one.",
  sensitive: "A sensitive answer is always typed by the guest, so it cannot be filled from the company account.",
  notUsed: "This event does not use the company sign-in, so the form ignores this claim.",
  noProvider: "Choose an identity provider first, under Registration in Event settings, to pick from its claims.",
  noClaims: "The provider lists no claims. A superadmin can list them in Organisation settings, under Identity.",
  limit: `At most ${SSO_QUESTION_CLAIMS_MAX} questions of an event can be filled from the company account.`,
  stale: "The provider does not list this claim any more, so the form ignores it.",
} as const;

/** How the claim control of the question editor stands: not on the form, the read of the event's sign-in that is on its way or failed (with its Retry), or
 * the picker with the claims it offers. Each state carries what it shows, so the control needs nothing else. */
export type ClaimControl =
  | { kind: "hidden" }
  | { kind: "loading"; slow: boolean }
  | { kind: "failed"; message: string; retry: () => void; retrying: boolean }
  | {
      kind: "picker";
      /** What the provider lists. */
      claims: readonly EventSsoClaimDto[];
      /** The picker takes no change. */
      disabled: boolean;
      /** The line under the picker. */
      hint: string;
    };

const HIDDEN: ClaimControl = { kind: "hidden" };

export interface ClaimControlInput {
  type: string;
  appliesTo: EventCustomFieldRecipient;
  sensitive: boolean;
  /** The claim the form holds, "" for none. */
  held: string;
  /** What the host read of the event's sign-in; undefined for a host that reads nothing (the control is left out). */
  load: SsoQuestionClaimsLoad | undefined;
  /** How many other questions of the event take a claim (`otherClaimedQuestions`). */
  others: number;
}

/** Whether the picker is shut and the line under it; null when there is no picker to show. */
interface PickerStand {
  disabled: boolean;
  hint: string;
}

const stand = (disabled: boolean, hint: string): PickerStand => ({ disabled, hint });

/** How the picker stands for an event whose settings were read: nothing for an event with no company sign-in (unless the question holds a claim, which then can
 * be removed); why this question cannot take a claim (a companion, a sensitive answer); why there is nothing to pick (no provider, no claims, the limit); and else
 * the open picker, with a held claim that the provider lists no more marked. */
function pickerStand(offer: SsoQuestionClaims, question: Pick<ClaimControlInput, "type" | "appliesTo" | "sensitive" | "held" | "others">): PickerStand | null {
  const takes = questionTakesSsoClaim(question);
  if (!offer.used) return question.held !== "" && takes ? stand(false, CLAIM_HINTS.notUsed) : null;
  if (!takes) return stand(true, question.appliesTo === "companion" ? CLAIM_HINTS.companion : CLAIM_HINTS.sensitive);
  if (question.held !== "") return stand(false, offer.claims.some((claim) => claim.claim === question.held) ? CLAIM_HINTS.normal : CLAIM_HINTS.stale);
  if (!offer.hasProvider) return stand(true, CLAIM_HINTS.noProvider);
  if (offer.claims.length === 0) return stand(true, CLAIM_HINTS.noClaims);
  return question.others >= SSO_QUESTION_CLAIMS_MAX ? stand(true, CLAIM_HINTS.limit) : stand(false, CLAIM_HINTS.normal);
}

/**
 * What the claim control of a question shows, in the order a person meets it: nothing for a type that cannot take a claim, for a host that
 * reads nothing, and for the first moments of the read; the read that failed; the placeholder of a read that is taking its time (with the note
 * that it is taking longer than usual after 8 seconds); nothing for an event with no company sign-in (unless the question
 * holds a claim, which then can be removed); why this question cannot take one (a companion, a sensitive answer); why there is nothing to pick
 * (no provider, no claims, the limit); and else the picker, with a held claim that the provider lists no more marked.
 */
export function claimControlOf({ type, appliesTo, sensitive, held, load, others }: ClaimControlInput): ClaimControl {
  if (!typeTakesSsoClaim(type) || load === undefined) return HIDDEN;
  if (load.error !== null) return { kind: "failed", message: load.error, retry: load.retry, retrying: load.retrying };
  if (load.waiting) return { kind: "loading", slow: load.slow };
  if (load.claims === null) return HIDDEN;
  const stand = pickerStand(load.claims, { type, appliesTo, sensitive, held, others });
  return stand === null ? HIDDEN : { kind: "picker", claims: load.claims.claims, ...stand };
}
