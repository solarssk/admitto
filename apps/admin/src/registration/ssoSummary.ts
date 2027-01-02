import { parseClaim, type AccessDraft, type FieldClaimKey } from "./accessSettings.js";

/** What the row "Who can register" says: what the restriction of the company sign-in is now, in a sentence. */
export function whoSummary(draft: Pick<AccessDraft, "sso_claim_name" | "sso_claim_values">): string {
  const { name, values } = parseClaim(draft);
  if (name === "" || values.length === 0) return "Any guest who signs in can register. It can be limited to the people of one company.";
  return values.length === 1 ? `Only guests whose ${name} is the value you listed can register.` : `Only guests whose ${name} is one of ${values.length} listed values can register.`;
}

/** The fields of the form that can take a value from the account, with the switch that makes the form ask for the field, when it has one. */
const FILLABLE: ReadonlyArray<{ key: FieldClaimKey; name: string; asked?: "ask_company" | "ask_department" }> = [
  { key: "sso_first_name_claim", name: "first name" },
  { key: "sso_last_name_claim", name: "last name" },
  { key: "sso_company_claim", name: "company", asked: "ask_company" },
  { key: "sso_department_claim", name: "department", asked: "ask_department" },
];

type DetailsDraft = Pick<AccessDraft, FieldClaimKey | "ask_company" | "ask_department">;

/**
 * The names of the fields that are filled from the account: a field the form does not ask for has nothing to fill, and a claim that the provider
 * does not list (any more) is ignored by the form, so it fills nothing either.
 */
function filledNames(draft: DetailsDraft, listed: readonly string[]): string[] {
  return FILLABLE.filter((field) => {
    const claim = draft[field.key];
    return claim !== null && listed.includes(claim) && (field.asked === undefined || draft[field.asked]);
  }).map((field) => field.name);
}

/** What the row "Details from the account" says: which fields are filled from the company account and locked. `listed` is what the provider lists now. */
export function detailsSummary(draft: DetailsDraft, listed: readonly string[]): string {
  const names = filledNames(draft, listed);
  if (names.length === 0) return "Guests type every field. Some can be filled from the company account and locked.";
  const list = names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names.at(-1)!}`;
  return `${list.charAt(0).toUpperCase()}${list.slice(1)} ${names.length === 1 ? "is" : "are"} filled from the account and locked.`;
}
