/**
 * What a guest's company account gives the fields of the form (D-C4, "details from the company account"). An event can fill a field (the first name, the
 * last name, the company, the department) from a claim of its identity provider (`EventRegistrationSettings`, picked among what the provider
 * lists: `ssoFormClaimsOf`). This reads, from the VERIFIED ID token of a sign-in, what those claims hold, and nothing else of the token.
 *
 * - The claim must be one the provider lists NOW (never the claim it maps to the address, the groups or the phone number). An event whose pick the superadmin
 *   has taken off the list since gets nothing from it.
 * - The value is judged by the rules of the field it goes into, the same ones a typed value meets (./submit-body.ts: `registrantNameSchema` for
 *   a name, `normalizeRegistrantText` for the company and the department). A value that the field would refuse if the guest typed it, that is
 *   too long, holds a control or invisible character, or (for a name) a link or an address, is REFUSED, not cut or cleaned: the field stays
 *   open and the guest types it. Anything that is not text (a list, a number, an object) is no value.
 * - What is kept is the field, the claim it was read from and the value. It travels in the signed sign-in cookie (./sso-session.ts) for the
 *   30 minutes of the sign-in, and nowhere else: it ends in the registration's own columns when the form is sent, as a typed value would.
 * - A field is LOCKED on the form only while the event still fills it from the claim the value was read from: a pick that was changed since
 *   the guest signed in is not applied to a value that came from another claim.
 *
 * Pure: every rule here has a test of its own, and nothing is decided twice.
 */
import { readClaimText } from "@admitto/auth";
import type { IdentityProvider } from "@admitto/db";
import {
  SSO_QUESTION_CLAIMS_MAX,
  sourceFieldOfSsoQuestion,
  ssoFormClaimsOf,
  ssoQuestionField,
  type SsoFormClaimProvider,
  type SsoFormField,
  type SsoQuestionField,
} from "@admitto/shared";
import {
  REGISTRANT_TEXT_MAX,
  RegistrantInputError,
  buildRegistrantCustomData,
  normalizeRegistrantText,
  registrantNameSchema,
  type RegistrantFormField,
} from "@admitto/tickets";
import type { JWTPayload } from "jose";

/** The longest value kept, in characters as the validators of the fields count them (Unicode code points, not UTF-16 units): the limit of every field it
 * can go into, and what the cookie carries. */
export const DETAIL_VALUE_MAX = 100;

/** A field of the form that a detail goes into: one of the four fixed fields, or a question of the event (`question:` and its key). */
export type DetailField = SsoFormField | SsoQuestionField;

/** The claim an event fills one field of its form from. */
export type FieldClaim = { field: DetailField; claim: string };

/** One value a sign-in gave: the field, the claim it was read from, and what it said (already judged by the rules of the field). */
export type SsoDetail = { field: DetailField; claim: string; value: string };

/** A value the form shows locked: the field and what the account gave. */
export type LockedDetail = { field: DetailField; value: string };

/**
 * The claims an event fills its questions from: a short text question about the guest that is on the form and names a claim (`rules.sso_claim`), at
 * most {@link SSO_QUESTION_CLAIMS_MAX} of them, in the order of the form, so that a form with more (which the admin refuses to save) still gives a
 * cookie the size it can carry. A question the form does not draw is not in `questions`, so it gets nothing.
 */
export function questionClaimsOf(questions: ReadonlyArray<{ key: string; type: string; ssoClaim?: string }>): FieldClaim[] {
  return questions
    .flatMap((question) => (question.type === "text" && question.ssoClaim !== undefined ? [{ field: ssoQuestionField(question.key), claim: question.ssoClaim }] : []))
    .slice(0, SSO_QUESTION_CLAIMS_MAX);
}

/**
 * The claims an event fills the fields of its form from, as the settings row holds them: a field with no claim is left out, and so is the company or
 * the department while the form does not ask for it, since a value the form never shows and never keeps would only sit in the cookie. The saved
 * pick stays in the settings, so asking for the field again brings it back.
 */
export function fieldClaimsOf(settings: {
  sso_first_name_claim: string | null;
  sso_last_name_claim: string | null;
  sso_company_claim: string | null;
  sso_department_claim: string | null;
  ask_company: boolean;
  ask_department: boolean;
}): FieldClaim[] {
  const rows: ReadonlyArray<readonly [SsoFormField, string | null]> = [
    ["first_name", settings.sso_first_name_claim],
    ["last_name", settings.sso_last_name_claim],
    ["company", settings.ask_company ? settings.sso_company_claim : null],
    ["department", settings.ask_department ? settings.sso_department_claim : null],
  ];
  return rows.flatMap(([field, claim]) => (typeof claim === "string" ? [{ field, claim }] : []));
}

/**
 * The claims of the event that the provider lists NOW (`ssoFormClaimsOf`). A claim a superadmin has taken off the list, or maps to something else
 * since, is no field's claim any more, for a sign-in that was made before as for one made now: the form stops showing it locked and the request stops
 * taking it, without waiting for the sign-in to run out.
 */
export function listedFieldClaims(claims: readonly FieldClaim[], provider: SsoFormClaimProvider): FieldClaim[] {
  const listed = new Set(ssoFormClaimsOf(provider).map((entry) => entry.claim));
  return claims.filter(({ claim }) => listed.has(claim));
}

/**
 * The text as a question takes it, or null when the question would refuse it if the guest typed it: the same boundary the form is sent through
 * judges it (`buildRegistrantCustomData`), with the rules of the question and without its condition (whether the question is asked at all is judged
 * when the form is sent, on the other answers).
 */
function judgedAnswer(question: RegistrantFormField, text: string): string | null {
  const rules = { ...question.rules };
  delete rules.show_when;
  const field: RegistrantFormField = { ...question, required: false, show_on_form: true, rules };
  try {
    const value = buildRegistrantCustomData([field], { [field.source_field]: text }, "guest")?.[field.source_field];
    return typeof value === "string" && value !== "" && Array.from(value).length <= DETAIL_VALUE_MAX ? value : null;
  } catch (error) {
    if (error instanceof RegistrantInputError) return null;
    throw error;
  }
}

/** The text as the field takes it, or null when the field would refuse it if the guest typed it (refused, never cut or cleaned). The length is the
 * validators' own (100 code points for a name and for the text of a question, `DETAIL_VALUE_MAX`), so it is not counted a second time here. */
function judged(field: SsoFormField, text: string): string | null {
  if (field === "first_name" || field === "last_name") {
    const name = registrantNameSchema.safeParse(text);
    return name.success ? name.data : null;
  }
  const clean = normalizeRegistrantText(text, REGISTRANT_TEXT_MAX);
  return clean === null || clean === "" ? null : clean;
}

/** What one field takes of the text the account gave, or null when it would refuse it: a fixed field by its own rules, a question by the rules of the
 * question. A question that is not (or no longer) one the form asks about the guest takes nothing, and neither does a sensitive one: the admin refuses
 * to save a claim on either, and this is the same rule where the value is read and used, so a question that became sensitive by any other way takes
 * nothing either. */
function detailValue(field: DetailField, text: string, questions: readonly RegistrantFormField[]): string | null {
  const key = sourceFieldOfSsoQuestion(field);
  if (key === null) return judged(field as SsoFormField, text);
  const question = questions.find((entry) => entry.source_field === key && entry.applies_to !== "companion" && entry.sensitive !== true);
  return question === undefined ? null : judgedAnswer(question, text);
}

/**
 * The values the verified token holds for the fields the event fills from the account: for each field with a claim that the provider lists, the
 * value of that claim if it is text the field takes. A field with no value is left out, so the guest types it.
 */
export function detailsFromToken(
  payload: JWTPayload,
  provider: Pick<IdentityProvider, "claim_given_name" | "claim_family_name" | "claim_name" | "claim_email" | "claim_groups" | "claim_phone" | "extra_claims">,
  claims: readonly FieldClaim[],
  questions: readonly RegistrantFormField[] = [],
): SsoDetail[] {
  return listedFieldClaims(claims, provider).flatMap(({ field, claim }) => {
    const text = readClaimText(payload, claim);
    if (text === undefined) return [];
    const value = detailValue(field, text, questions);
    return value === null ? [] : [{ field, claim, value }];
  });
}

/**
 * What a request is judged by for the locked fields: the value the account gave, whatever the body said of them. The page draws these fields
 * `readonly`, but a request is not the page: a form post made by hand, or with a field changed, carries any value, and it is not read.
 *
 * The one way out is the guest's own choice of "Edit name" (`namesEdited`, the `names_edited` of the body): the first and the last name are then
 * the guest's, typed and judged like any typed name, because the name an account gives can be wrong (a provider that has only a full name puts
 * it all in the first name). Nothing else is released by it: the company and the department stay the account's, and so does the address, which
 * the route takes from the cookie before this.
 */
export function lockedBody(
  locked: readonly LockedDetail[],
  options: { namesEdited?: boolean } = {},
): { first_name?: string; last_name?: string; company?: string; department?: string; custom_data?: Record<string, string> } {
  const valueOf = (field: SsoFormField) => (options.namesEdited === true && (field === "first_name" || field === "last_name") ? undefined : locked.find((entry) => entry.field === field)?.value);
  const [firstName, lastName, company, department] = [valueOf("first_name"), valueOf("last_name"), valueOf("company"), valueOf("department")];
  // The questions filled from the account: the answer is the account's, key by key, and the others are left to the body. The "Edit name" of a guest
  // releases the two names and nothing else, so these stay locked.
  const answers: Record<string, string> = {};
  for (const { field, value } of locked) {
    const key = sourceFieldOfSsoQuestion(field);
    if (key !== null) Object.defineProperty(answers, key, { value, enumerable: true, configurable: true, writable: true });
  }
  return {
    ...(firstName === undefined ? {} : { first_name: firstName }),
    ...(lastName === undefined ? {} : { last_name: lastName }),
    ...(company === undefined ? {} : { company }),
    ...(department === undefined ? {} : { department }),
    ...(Object.keys(answers).length === 0 ? {} : { custom_data: answers }),
  };
}

/**
 * What the form locks: the details of the sign-in that the event still fills from the claim they were read from. The rules of a question can change
 * after the guest signed in (a shorter limit, a format), and the value was judged by the old ones: it is judged again by the rules of the question as
 * they are now, and one the question would refuse now is not locked. The guest then types the answer, and the form is not refused for a value that
 * cannot be changed. The fixed fields have no rules that an organiser changes.
 */
export function lockedDetails(details: readonly SsoDetail[], claims: readonly FieldClaim[], questions: readonly RegistrantFormField[]): LockedDetail[] {
  return details.flatMap(({ field, claim, value }) => {
    if (!claims.some((entry) => entry.field === field && entry.claim === claim)) return [];
    const stale = sourceFieldOfSsoQuestion(field) !== null && detailValue(field, value, questions) !== value;
    return stale ? [] : [{ field, value }];
  });
}
