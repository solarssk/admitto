/**
 * The extra claims of an identity provider: claims of the ID token, besides the ones the provider's own mapping names (email, name,
 * given and family name, phone, groups), that the form of an event may fill a field from, such as a department. A superadmin lists
 * them on the provider and an event can only choose among them, so the list decides which parts of a token can reach a form. The
 * rules are written once, here, for the server that refuses a save and for the editor that tells the person before they send it, so
 * the two cannot drift apart.
 */
import { ssoClaimNameProblem } from "./ssoClaim.js";

/** The most extra claims one provider lists: a department and a company, not the whole token. */
export const SSO_EXTRA_CLAIMS_MAX = 20;
/** The longest name a person reads for an extra claim. */
export const SSO_EXTRA_CLAIM_LABEL_MAX = 40;

/** One extra claim: its name in the token, and the name a person reads. A type and not an interface, so that it can go into a JSON column. */
export type SsoExtraClaim = { claim: string; label: string };

export type SsoExtraClaimProblem =
  | "claim_missing"
  | "claim_too_long"
  | "claim_bad_characters"
  | "claim_duplicate"
  | "label_missing"
  | "label_too_long"
  | "label_bad_characters";

/** A control character, or half of a surrogate pair: text the database cannot keep in a JSON column (PostgreSQL refuses an unpaired surrogate), so it
 * is refused, never replaced by another character, which would save a label that is not the one that was typed. A pair that makes one character (an emoji) is fine. */
const UNSAFE_LABEL_CHARACTER = /[\p{Cc}\p{Cs}]/u;

/**
 * What is wrong with each row of a list, in the order of the rows (null: nothing). The spaces around what was typed are cut off first.
 * A claim is a duplicate from its second row on, whatever else is wrong with the rows, so the answer does not change while a person fixes one.
 */
export function ssoExtraClaimProblems(rows: readonly SsoExtraClaim[]): Array<SsoExtraClaimProblem | null> {
  const seen = new Set<string>();
  return rows.map((row) => {
    const claim = row.claim.trim();
    const label = row.label.trim();
    if (claim.length === 0) return "claim_missing";
    const nameProblem = ssoClaimNameProblem(claim);
    if (nameProblem !== null) return nameProblem === "too_long" ? "claim_too_long" : "claim_bad_characters";
    if (seen.has(claim)) return "claim_duplicate";
    seen.add(claim);
    if (label.length === 0) return "label_missing";
    if (label.length > SSO_EXTRA_CLAIM_LABEL_MAX) return "label_too_long";
    return UNSAFE_LABEL_CHARACTER.test(label) ? "label_bad_characters" : null;
  });
}

/** The fields of the guest form that can take their value from the company account, in the order the form has them. The address is not one:
 * it always comes from the sign-in. */
export const SSO_FORM_FIELDS = ["first_name", "last_name", "company", "department"] as const;
export type SsoFormField = (typeof SSO_FORM_FIELDS)[number];

/** The most questions of one event that are filled from the company account (`rules.sso_claim`): a few values in the signed cookie of a
 * sign-in, and not a form copied from a directory. */
export const SSO_QUESTION_CLAIMS_MAX = 5;

/** A question goes by `question:` and its key (`source_field`) among the details of a sign-in, where the four fixed fields go by their own names. */
export type SsoQuestionField = `question:${string}`;
const QUESTION_FIELD = /^question:([a-z0-9_]{1,60})$/;

/** The name of a question among the details of a sign-in. */
export function ssoQuestionField(sourceField: string): SsoQuestionField {
  return `question:${sourceField}`;
}

/** The key of the question that a detail's field names, or null when it names one of the four fixed fields (or anything else). */
export function sourceFieldOfSsoQuestion(field: string): string | null {
  return QUESTION_FIELD.exec(field)?.[1] ?? null;
}

/** Whether this is the name of a question among the details of a sign-in: `question:` and a key of the shape a question has. */
export function isSsoQuestionField(field: string): field is SsoQuestionField {
  return QUESTION_FIELD.test(field);
}

/** A claim an event may fill a field from: its name in the token, the name a person reads, and whether it is one of the provider's own claims
 * for a person's name or one of its extra claims. */
export type SsoFormClaim = { claim: string; label: string; kind: "standard" | "extra" };

/** What the catalog reads of a provider: the claims it names for a person's name, the ones it maps to something else, and its extra claims. */
export type SsoFormClaimProvider = {
  claim_given_name: string;
  claim_family_name: string;
  claim_name: string;
  claim_email: string;
  claim_groups: string;
  claim_phone: string;
  extra_claims: unknown;
};

/**
 * What a provider lets an event fill the fields of its form from: the claims the provider's own mapping names for a person's name (given,
 * family and full name), then its extra claims. Never the claim the provider maps to the address (which the form takes from the sign-in
 * itself), to the groups or to the phone number, even when a superadmin lists it again as an extra claim, and never a claim that is not
 * listed: this list is what decides which parts of a token can reach a form. A claim is listed once, by its first entry, and a name that
 * no claim could have (empty, too long, with a space) is left out.
 */
export function ssoFormClaimsOf(provider: SsoFormClaimProvider): SsoFormClaim[] {
  const withheld = new Set([provider.claim_email, provider.claim_groups, provider.claim_phone].map((name) => name.trim()));
  const listed: SsoFormClaim[] = [];
  const add = (name: string, label: string, kind: SsoFormClaim["kind"]) => {
    const claim = name.trim();
    if (claim === "" || withheld.has(claim) || ssoClaimNameProblem(claim) !== null || listed.some((entry) => entry.claim === claim)) return;
    listed.push({ claim, label: label.trim(), kind });
  };
  add(provider.claim_given_name, "Given name", "standard");
  add(provider.claim_family_name, "Family name", "standard");
  add(provider.claim_name, "Full name", "standard");
  for (const extra of parseSsoExtraClaims(provider.extra_claims)) add(extra.claim, extra.label, "extra");
  return listed;
}

/**
 * The rows a provider holds in its `extra_claims` column. A value that is not a list gives none, and a row that is not well formed is
 * left out. The application is the only writer of the column, so this is a guard and not a repair.
 */
export function parseSsoExtraClaims(value: unknown): SsoExtraClaim[] {
  if (!Array.isArray(value)) return [];
  const rows: SsoExtraClaim[] = [];
  for (const entry of value as unknown[]) {
    if (typeof entry !== "object" || entry === null) continue;
    const { claim, label } = entry as { claim?: unknown; label?: unknown };
    if (typeof claim === "string" && typeof label === "string") rows.push({ claim, label });
  }
  return rows;
}
