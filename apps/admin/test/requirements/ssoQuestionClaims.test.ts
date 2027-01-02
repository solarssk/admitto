import { describe, expect, it, vi } from "vitest";
import { SSO_QUESTION_CLAIMS_MAX } from "@admitto/shared";
import type { EventSsoClaimDto } from "../../src/api/types.js";
import {
  CLAIM_HINTS,
  claimControlOf,
  otherClaimedQuestions,
  ssoQuestionClaimsOf,
  type ClaimControl,
  type ClaimControlInput,
  type SsoQuestionClaims,
  type SsoQuestionClaimsLoad,
} from "../../src/requirements/ssoQuestionClaims.js";
import { answerField } from "../attendees/answerTypeFixtures.js";

const TITLE: EventSsoClaimDto = { claim: "jobTitle", label: "Job title", kind: "extra" };
const NAME: EventSsoClaimDto = { claim: "given_name", label: "First name", kind: "standard" };
const OFFER: SsoQuestionClaims = { used: true, hasProvider: true, claims: [NAME, TITLE] };

/** A text question about the guest, for an event whose provider lists two claims, with nothing held. */
const control = (changes: Partial<ClaimControlInput> & { offer?: SsoQuestionClaims | null; error?: string | null; waiting?: boolean; slow?: boolean } = {}): ClaimControl => {
  const { offer = OFFER, error = null, waiting = false, slow = false, ...rest } = changes;
  const load: SsoQuestionClaimsLoad = { claims: offer, error, retry: vi.fn(), retrying: false, slow, waiting };
  return claimControlOf({ type: "text", appliesTo: "guest", sensitive: false, held: "", load, others: 0, ...rest });
};
/** What a person meets: the kind of control, and for the picker whether it is shut and the line under it. */
const view = (state: ClaimControl) =>
  state.kind === "picker"
    ? { kind: state.kind, disabled: state.disabled, hint: state.hint }
    : state.kind === "failed"
      ? { kind: state.kind, message: state.message }
      : state.kind === "loading"
        ? { kind: state.kind, slow: state.slow }
        : { kind: state.kind };
const HIDDEN = { kind: "hidden" };
const open = (hint: string) => ({ kind: "picker", disabled: false, hint });
const shut = (hint: string) => ({ kind: "picker", disabled: true, hint });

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
    expect(view(control())).toEqual(open(CLAIM_HINTS.normal));
  });

  it("offers the claims of the provider, whatever state the picker is in", () => {
    for (const state of [control(), control({ appliesTo: "companion" }), control({ others: SSO_QUESTION_CLAIMS_MAX })]) {
      expect(state.kind === "picker" && state.claims).toEqual([NAME, TITLE]);
    }
  });

  it("is left out for every type but text, and for a host that reads nothing", () => {
    for (const type of ["long_text", "phone", "date", "datetime", "select", "boolean"]) expect(view(control({ type })), type).toEqual(HIDDEN);
    expect(view(claimControlOf({ type: "text", appliesTo: "guest", sensitive: false, held: "", load: undefined, others: 0 }))).toEqual(HIDDEN);
  });

  it("is left out while the settings of the event are being read", () => {
    expect(view(control({ offer: null }))).toEqual(HIDDEN);
  });

  it("shows the placeholder of the read once it has been on its way for a while, with the note that it takes longer after 8 seconds, for a text question only", () => {
    expect(view(control({ offer: null, waiting: true }))).toEqual({ kind: "loading", slow: false });
    expect(view(control({ offer: null, waiting: true, slow: true }))).toEqual({ kind: "loading", slow: true });
    // A read that is over but whose placeholder still holds its minimum time keeps it, so that it does not flash.
    expect(view(control({ waiting: true }))).toEqual({ kind: "loading", slow: false });
    // A type that cannot take a claim has no control to wait for, and a failure is said at once.
    expect(view(control({ type: "long_text", offer: null, waiting: true }))).toEqual(HIDDEN);
    expect(view(control({ offer: null, error: "x", waiting: true }))).toEqual({ kind: "failed", message: "x" });
  });

  it("says the read failed, with the Retry of the host and not the picker, for a text question", () => {
    const retry = vi.fn();
    const failed = claimControlOf({
      type: "text",
      appliesTo: "guest",
      sensitive: false,
      held: "",
      load: { claims: null, error: "Could not read the company sign-in of this event.", retry, retrying: true, slow: false, waiting: false },
      others: 0,
    });
    expect(failed).toEqual({ kind: "failed", message: "Could not read the company sign-in of this event.", retry, retrying: true });
    expect(view(control({ type: "long_text", offer: null, error: "x" }))).toEqual(HIDDEN);
  });

  it("is left out for an event that does not sign guests in with a company account, unless the question holds a claim, which can then be removed", () => {
    const link: SsoQuestionClaims = { used: false, hasProvider: false, claims: [] };
    expect(view(control({ offer: link }))).toEqual(HIDDEN);
    expect(view(control({ offer: link, held: "jobTitle" }))).toEqual(open(CLAIM_HINTS.notUsed));
  });

  it("is shut, with the reason, for a question about the companion and for a sensitive one", () => {
    expect(view(control({ appliesTo: "companion" }))).toEqual(shut(CLAIM_HINTS.companion));
    expect(view(control({ sensitive: true }))).toEqual(shut(CLAIM_HINTS.sensitive));
    expect(view(control({ appliesTo: "companion", sensitive: true }))).toEqual(shut(CLAIM_HINTS.companion));
  });

  it("stays shut for a question that cannot take a claim though it holds one: it is not saved, so the picker is not the way to keep it", () => {
    expect(view(control({ appliesTo: "companion", held: "jobTitle" }))).toEqual(shut(CLAIM_HINTS.companion));
  });

  it("says there is nothing to pick from while the event has no provider, and while the provider lists no claims", () => {
    expect(view(control({ offer: { used: true, hasProvider: false, claims: [] } }))).toEqual(shut(CLAIM_HINTS.noProvider));
    expect(view(control({ offer: { used: true, hasProvider: true, claims: [] } }))).toEqual(shut(CLAIM_HINTS.noClaims));
  });

  it("is shut once five other questions take a claim, and open again for a question that holds one", () => {
    expect(view(control({ others: SSO_QUESTION_CLAIMS_MAX - 1 }))).toEqual(open(CLAIM_HINTS.normal));
    expect(view(control({ others: SSO_QUESTION_CLAIMS_MAX }))).toEqual(shut(CLAIM_HINTS.limit));
    expect(view(control({ others: SSO_QUESTION_CLAIMS_MAX, held: "jobTitle" }))).toEqual(open(CLAIM_HINTS.normal));
  });

  it("stays open for a claim that the provider does not list any more, and says the form ignores it, so that it can be cleared", () => {
    expect(view(control({ held: "oldClaim" }))).toEqual(open(CLAIM_HINTS.stale));
    expect(view(control({ held: "jobTitle" }))).toEqual(open(CLAIM_HINTS.normal));
    expect(view(control({ offer: { used: true, hasProvider: false, claims: [] }, held: "oldClaim" }))).toEqual(open(CLAIM_HINTS.stale));
    expect(view(control({ offer: { used: true, hasProvider: true, claims: [] }, held: "oldClaim" }))).toEqual(open(CLAIM_HINTS.stale));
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
