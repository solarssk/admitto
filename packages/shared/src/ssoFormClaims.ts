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
  | "label_control_character";

const CONTROL_CHARACTER = /\p{Cc}/u;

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
    return CONTROL_CHARACTER.test(label) ? "label_control_character" : null;
  });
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
