import { describe, expect, it } from "vitest";
import { SSO_QUESTION_CLAIMS_MAX } from "@admitto/shared";
import type { EventSsoClaimDto } from "../../src/api/types.js";
import {
  CLAIM_HINTS,
  claimControlOf,
  otherClaimedQuestions,
  ssoQuestionClaimsOf,
  type ClaimControlInput,
  type SsoQuestionClaims,
} from "../../src/requirements/ssoQuestionClaims.js";
import { answerField } from "../attendees/answerTypeFixtures.js";

const TITLE: EventSsoClaimDto = { claim: "jobTitle", label: "Job title", kind: "extra" };
const NAME: EventSsoClaimDto = { claim: "given_name", label: "First name", kind: "standard" };
const OFFER: SsoQuestionClaims = { used: true, hasProvider: true, claims: [NAME, TITLE] };

/** A text question about the guest, for an event whose provider lists two claims, with nothing held. */
const control = (changes: Partial<ClaimControlInput> & { offer?: SsoQuestionClaims | null; error?: string | null } = {}) => {
  const { offer = OFFER, error = null, ...rest } = changes;
  return claimControlOf({ type: "text", appliesTo: "guest", sensitive: false, held: "", load: { claims: offer, error }, others: 0, ...rest });
};

describe("ssoQuestionClaimsOf", () => {
  it("offers the claims of the provider the event saved, when guests sign in with a company account", () => {
    const sso_provider = { id: "p1", state: "ready" as const, display_name: "Directory", kind: "generic" as const, claims: [NAME, TITLE] };
    expect(ssoQuestionClaimsOf({ access_methods: ["sso"], sso_provider })).toEqual({ used: true, hasProvider: true, claims: [NAME, TITLE] });
  });

  it("says the event does not use the company sign-in for the link and the password, whatever provider it remembers", () => {
    const sso_provider = { id: "p1", state: "ready" as const, display_name: "Directory", kind: "generic" as const, claims: [TITLE] };
    expect(ssoQuestionClaimsOf({ access_methods: ["link"], sso_provider }).used).toBe(false);
    expect(ssoQuestionClaimsOf({ access_methods: ["password"], sso_provider }).used).toBe(false);
    expect(ssoQuestionClaimsOf({ access_methods: [], sso_provider: null }).used).toBe(false);
  });

  it("says the event has no provider yet, and offers no claim", () => {
    expect(ssoQuestionClaimsOf({ access_methods: ["sso"], sso_provider: null })).toEqual({ used: true, hasProvider: false, claims: [] });
  });
});

describe("otherClaimedQuestions", () => {
  const claimed = (key: string) => answerField(key, key, "text", { rules: { sso_claim: "jobTitle" } });

  it("counts the questions that take a claim, except the one being edited", () => {
    const fields = [claimed("a"), claimed("b"), answerField("c", "C", "text"), answerField("d", "D", "text", { rules: { max_length: 5 } })];
    expect(otherClaimedQuestions(fields, "c")).toBe(2);
    expect(otherClaimedQuestions(fields, "a")).toBe(1);
    expect(otherClaimedQuestions(fields, "")).toBe(2);
    expect(otherClaimedQuestions([], "a")).toBe(0);
  });

  it("does not count a question whose claim is empty", () => {
    expect(otherClaimedQuestions([answerField("a", "A", "text", { rules: { sso_claim: "" } })], "z")).toBe(0);
  });
});

describe("claimControlOf", () => {
  it("is the picker, open, with the line about the lock, for a text question about the guest of an event with a provider that lists claims", () => {
    expect(control()).toEqual({ shown: true, disabled: false, hint: CLAIM_HINTS.normal, failed: false });
  });

  it("is left out for every type but text, and for a host that reads nothing", () => {
    for (const type of ["long_text", "phone", "date", "datetime", "select", "boolean"]) expect(control({ type }).shown, type).toBe(false);
    expect(claimControlOf({ type: "text", appliesTo: "guest", sensitive: false, held: "", load: undefined, others: 0 }).shown).toBe(false);
  });

  it("is left out while the settings of the event are being read", () => {
    expect(control({ offer: null }).shown).toBe(false);
  });

  it("says the read failed, with a Retry and not the picker, for a text question", () => {
    expect(control({ offer: null, error: "Could not read the company sign-in of this event." })).toEqual({ shown: true, disabled: true, hint: "", failed: true });
    expect(control({ type: "long_text", offer: null, error: "x" }).shown).toBe(false);
  });

  it("is left out for an event that does not sign guests in with a company account, unless the question holds a claim, which can then be removed", () => {
    const link: SsoQuestionClaims = { used: false, hasProvider: false, claims: [] };
    expect(control({ offer: link }).shown).toBe(false);
    expect(control({ offer: link, held: "jobTitle" })).toEqual({ shown: true, disabled: false, hint: CLAIM_HINTS.notUsed, failed: false });
  });

  it("is shut, with the reason, for a question about the companion and for a sensitive one", () => {
    expect(control({ appliesTo: "companion" })).toEqual({ shown: true, disabled: true, hint: CLAIM_HINTS.companion, failed: false });
    expect(control({ sensitive: true })).toEqual({ shown: true, disabled: true, hint: CLAIM_HINTS.sensitive, failed: false });
    expect(control({ appliesTo: "companion", sensitive: true }).hint).toBe(CLAIM_HINTS.companion);
  });

  it("stays shut for a question that cannot take a claim though it holds one: it is not saved, so the picker is not the way to keep it", () => {
    expect(control({ appliesTo: "companion", held: "jobTitle" }).disabled).toBe(true);
  });

  it("says there is nothing to pick from while the event has no provider, and while the provider lists no claims", () => {
    expect(control({ offer: { used: true, hasProvider: false, claims: [] } })).toEqual({ shown: true, disabled: true, hint: CLAIM_HINTS.noProvider, failed: false });
    expect(control({ offer: { used: true, hasProvider: true, claims: [] } })).toEqual({ shown: true, disabled: true, hint: CLAIM_HINTS.noClaims, failed: false });
  });

  it("is shut once five other questions take a claim, and open again for a question that holds one", () => {
    expect(control({ others: SSO_QUESTION_CLAIMS_MAX - 1 }).disabled).toBe(false);
    expect(control({ others: SSO_QUESTION_CLAIMS_MAX })).toEqual({ shown: true, disabled: true, hint: CLAIM_HINTS.limit, failed: false });
    expect(control({ others: SSO_QUESTION_CLAIMS_MAX, held: "jobTitle" }).disabled).toBe(false);
  });

  it("stays open for a claim that the provider does not list any more, and says the form ignores it, so that it can be cleared", () => {
    expect(control({ held: "oldClaim" })).toEqual({ shown: true, disabled: false, hint: CLAIM_HINTS.stale, failed: false });
    expect(control({ held: "jobTitle" }).hint).toBe(CLAIM_HINTS.normal);
    expect(control({ offer: { used: true, hasProvider: false, claims: [] }, held: "oldClaim" }).disabled).toBe(false);
    expect(control({ offer: { used: true, hasProvider: true, claims: [] }, held: "oldClaim" }).hint).toBe(CLAIM_HINTS.stale);
  });
});

describe("the lines of the claim control", () => {
  it("are short, in plain words, and have no dash in them", () => {
    for (const [name, hint] of Object.entries(CLAIM_HINTS)) {
      expect(hint.split(/\s+/).length, name).toBeLessThanOrEqual(25);
      expect(hint, name).not.toMatch(/[\u2013\u2014]|--/);
    }
  });

  it("name the same limit the server keeps", () => {
    expect(CLAIM_HINTS.limit).toContain(String(SSO_QUESTION_CLAIMS_MAX));
  });
});
