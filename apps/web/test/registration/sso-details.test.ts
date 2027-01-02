/**
 * What a guest's company account gives the fields of the form (./sso-details.ts): what is read from the verified token, what is refused, and
 * what the form locks. The reading is the one place a part of the token reaches a form field, so each rule has a test of its own.
 */
import { describe, expect, it } from "vitest";
import type { JWTPayload } from "jose";
import type { RegistrantFormField } from "@admitto/tickets";
import {
  DETAIL_VALUE_MAX,
  detailsFromToken,
  fieldClaimsOf,
  lockedBody,
  listedFieldClaims,
  lockedDetails,
  questionClaimsOf,
  type FieldClaim,
  type SsoDetail,
} from "../../src/registration/sso-details.js";

const provider = {
  claim_given_name: "given_name",
  claim_family_name: "family_name",
  claim_name: "name",
  claim_email: "email",
  claim_groups: "groups",
  claim_phone: "phone_number",
  extra_claims: [
    { claim: "department", label: "Department" },
    { claim: "company_name", label: "Company" },
  ],
};

const ALL: FieldClaim[] = [
  { field: "first_name", claim: "given_name" },
  { field: "last_name", claim: "family_name" },
  { field: "company", claim: "company_name" },
  { field: "department", claim: "department" },
];

const token = (claims: Record<string, unknown> = {}): JWTPayload => ({
  sub: "00uabc123",
  given_name: "Ada",
  family_name: "Halvorsen",
  company_name: "Cavelmoor Ltd",
  department: "Finance",
  ...claims,
});

describe("fieldClaimsOf: the claims an event fills the fields of its form from", () => {
  const none = {
    sso_first_name_claim: null,
    sso_last_name_claim: null,
    sso_company_claim: null,
    sso_department_claim: null,
    ask_company: true,
    ask_department: true,
  };

  it("are the ones the settings have, in the order of the form, with the field of each", () => {
    expect(fieldClaimsOf({ ...none, sso_department_claim: "department", sso_first_name_claim: "given_name", sso_company_claim: "company_name" })).toEqual([
      { field: "first_name", claim: "given_name" },
      { field: "company", claim: "company_name" },
      { field: "department", claim: "department" },
    ]);
  });

  it("are none for an event that fills no field from the account", () => {
    expect(fieldClaimsOf(none)).toEqual([]);
  });

  it("leave out the company and the department while the form does not ask for them, so the cookie holds no value the form never shows, and keep the names", () => {
    const picked = { ...none, sso_first_name_claim: "given_name", sso_last_name_claim: "family_name", sso_company_claim: "company_name", sso_department_claim: "department" };

    expect(fieldClaimsOf({ ...picked, ask_company: false, ask_department: false })).toEqual([
      { field: "first_name", claim: "given_name" },
      { field: "last_name", claim: "family_name" },
    ]);
    expect(fieldClaimsOf({ ...picked, ask_company: true, ask_department: false }).map((entry) => entry.field)).toEqual(["first_name", "last_name", "company"]);
    expect(fieldClaimsOf({ ...picked, ask_company: false, ask_department: true }).map((entry) => entry.field)).toEqual(["first_name", "last_name", "department"]);
  });

  it("take a column that is not there as no claim", () => {
    expect(fieldClaimsOf({} as typeof none)).toEqual([]);
  });
});

describe("listedFieldClaims: the claims of the event that the provider lists now", () => {
  it("keeps the claims the provider lists and drops one it took off its list, or maps to the address, the groups or the phone number since", () => {
    const picked: FieldClaim[] = [
      { field: "first_name", claim: "given_name" },
      { field: "company", claim: "company_name" },
      { field: "department", claim: "department" },
      { field: "last_name", claim: "groups" },
    ];
    const now = { ...provider, extra_claims: [{ claim: "department", label: "Department" }, { claim: "groups", label: "Groups" }] };

    expect(listedFieldClaims(picked, now)).toEqual([
      { field: "first_name", claim: "given_name" },
      { field: "department", claim: "department" },
    ]);
  });
});

describe("detailsFromToken: what the verified token holds for the fields", () => {
  it("counts the characters of a value as the fields do, in code points: 51 characters of two UTF-16 units each are kept", () => {
    const wide = "\u{20000}".repeat(51);

    const details = detailsFromToken(token({ given_name: wide, company_name: wide }), provider, [
      { field: "first_name", claim: "given_name" },
      { field: "company", claim: "company_name" },
    ]);

    expect(details).toEqual([
      { field: "first_name", claim: "given_name", value: wide },
      { field: "company", claim: "company_name", value: wide },
    ]);
  });

  it("reads each field from the claim the event picked for it, and says which claim it was", () => {
    expect(detailsFromToken(token(), provider, ALL)).toEqual([
      { field: "first_name", claim: "given_name", value: "Ada" },
      { field: "last_name", claim: "family_name", value: "Halvorsen" },
      { field: "company", claim: "company_name", value: "Cavelmoor Ltd" },
      { field: "department", claim: "department", value: "Finance" },
    ]);
  });

  it("reads only the fields the event picked a claim for, and nothing else of the token", () => {
    const details = detailsFromToken(token({ email: "ada@example.com", groups: ["admins"], secret: "do not read" }), provider, [{ field: "department", claim: "department" }]);

    expect(details).toEqual([{ field: "department", claim: "department", value: "Finance" }]);
    expect(JSON.stringify(details)).not.toMatch(/ada@example|admins|do not read|00uabc123/);
  });

  it("reads nothing from the claim the provider maps to the address, the groups or the phone number, even when it is listed again as an extra claim and an event has it picked", () => {
    const listedAgain = {
      ...provider,
      extra_claims: [
        { claim: "email", label: "Address" },
        { claim: "groups", label: "Groups" },
        { claim: "phone_number", label: "Phone" },
        { claim: "department", label: "Department" },
      ],
    };
    const picked: FieldClaim[] = [
      { field: "first_name", claim: "email" },
      { field: "last_name", claim: "groups" },
      { field: "company", claim: "phone_number" },
      { field: "department", claim: "department" },
    ];

    const details = detailsFromToken(token({ email: "ada@example.com", groups: "admins", phone_number: "+48 600 000 000" }), listedAgain, picked);

    expect(details).toEqual([{ field: "department", claim: "department", value: "Finance" }]);
  });

  it("leaves a field out when the token has no value for it, so the guest types it", () => {
    const payload = token();
    delete payload["department"];

    expect(detailsFromToken(payload, provider, ALL).map((detail) => detail.field)).toEqual(["first_name", "last_name", "company"]);
  });

  it("reads the claims the provider names for a person's name, whatever they are called", () => {
    const named = { ...provider, claim_given_name: "firstName", claim_family_name: "lastName", claim_name: "displayName" };

    expect(
      detailsFromToken({ sub: "x", firstName: "Ada", lastName: "Halvorsen", displayName: "Ada Halvorsen" }, named, [
        { field: "first_name", claim: "firstName" },
        { field: "last_name", claim: "lastName" },
      ]),
    ).toEqual([
      { field: "first_name", claim: "firstName", value: "Ada" },
      { field: "last_name", claim: "lastName", value: "Halvorsen" },
    ]);
  });

  it.each(["email", "groups", "phone_number", "sub", "iss", "nonce", "unlisted_claim"])(
    "does not read %s, which the provider does not list, even when the event picked it",
    (claim) => {
      const payload = token({ [claim]: "Some value", sub: "00uabc123" });

      expect(detailsFromToken(payload, provider, [{ field: "department", claim }])).toEqual([]);
    },
  );

  it("does not read a claim the provider dropped from its list since the event picked it", () => {
    const dropped = { ...provider, extra_claims: [{ claim: "company_name", label: "Company" }] };

    expect(detailsFromToken(token(), dropped, ALL).map((detail) => detail.field)).toEqual(["first_name", "last_name", "company"]);
  });

  it.each([
    ["a list", ["Finance"]],
    ["a number", 7],
    ["true", true],
    ["an object", { name: "Finance" }],
    ["null", null],
    ["an empty text", ""],
    ["a text of spaces", "   "],
  ])("takes %s as no value", (_name, value) => {
    expect(detailsFromToken(token({ department: value }), provider, [{ field: "department", claim: "department" }])).toEqual([]);
  });

  it("finds nothing under a name that every object has, even when a provider lists it", () => {
    const odd = { ...provider, extra_claims: [{ claim: "constructor", label: "Constructor" }, { claim: "__proto__", label: "Prototype" }, { claim: "toString", label: "String" }] };

    for (const claim of ["constructor", "__proto__", "toString"]) {
      expect(detailsFromToken({ sub: "x" }, odd, [{ field: "department", claim }]), claim).toEqual([]);
    }
  });

  it("trims a value and composes it, as a typed value is", () => {
    expect(detailsFromToken(token({ given_name: "  Ada  ", department: "Cafe\u0301 team" }), provider, [ALL[0]!, ALL[3]!])).toEqual([
      { field: "first_name", claim: "given_name", value: "Ada" },
      { field: "department", claim: "department", value: "Caf\u00e9 team" },
    ]);
  });

  it.each([
    ["a control character", "Fin\u0007ance"],
    ["a line break", "Fin\nance"],
    ["a zero width space", "Fin\u200bance"],
    ["a bidi override", "Fin\u202eance"],
    ["a byte order mark", "\ufeffFinance"],
    ["a tag character", "Fin\u{e0041}ance"],
    ["a lone surrogate", "Fin\ud800ance"],
  ])("refuses a value with %s, which a typed value would be refused for, and does not clean it", (_name, value) => {
    expect(detailsFromToken(token({ department: value, given_name: value }), provider, [ALL[0]!, ALL[3]!])).toEqual([]);
  });

  it("keeps a value of the longest length and refuses one a character longer, and does not cut it", () => {
    const longest = "a".repeat(DETAIL_VALUE_MAX);

    expect(detailsFromToken(token({ department: longest }), provider, [ALL[3]!])).toEqual([{ field: "department", claim: "department", value: longest }]);
    expect(detailsFromToken(token({ department: `${longest}a` }), provider, [ALL[3]!])).toEqual([]);
    expect(detailsFromToken(token({ given_name: `${longest}a` }), provider, [ALL[0]!])).toEqual([]);
  });

  it.each(["https://evil.example/login", "ada@example.com", "javascript:alert(1)", "www.evil.example"])(
    "refuses %s as a name, which is a carrier of a link or an address and not a name, as a typed name is",
    (value) => {
      expect(detailsFromToken(token({ given_name: value, family_name: value }), provider, [ALL[0]!, ALL[1]!])).toEqual([]);
    },
  );

  it("takes a name with a space, an accent or an apostrophe, as a typed name is", () => {
    expect(detailsFromToken(token({ given_name: "Anne-Marie", family_name: "O\u2019Brien de la Cruz" }), provider, [ALL[0]!, ALL[1]!]).map((detail) => detail.value)).toEqual([
      "Anne-Marie",
      "O\u2019Brien de la Cruz",
    ]);
  });

  it("refuses a value for one field and keeps the others", () => {
    expect(detailsFromToken(token({ given_name: "https://evil.example" }), provider, ALL).map((detail) => detail.field)).toEqual(["last_name", "company", "department"]);
  });

  it("keeps markup as text: what reaches the page is escaped there, and a name that is a tag is a name of characters", () => {
    expect(detailsFromToken(token({ department: "<b>Finance</b>" }), provider, [ALL[3]!])).toEqual([{ field: "department", claim: "department", value: "<b>Finance</b>" }]);
  });
});

describe("lockedDetails: what the form locks", () => {
  const details: SsoDetail[] = [
    { field: "first_name", claim: "given_name", value: "Ada" },
    { field: "department", claim: "department", value: "Finance" },
  ];

  it("is every value of the sign-in, while the event fills the field from the claim it was read from", () => {
    expect(lockedDetails(details, ALL, [])).toEqual([
      { field: "first_name", value: "Ada" },
      { field: "department", value: "Finance" },
    ]);
  });

  it("does not lock a field whose claim the event changed since the guest signed in, and its old value is not applied", () => {
    const changed: FieldClaim[] = [{ field: "first_name", claim: "name" }, ALL[3]!];

    expect(lockedDetails(details, changed, [])).toEqual([{ field: "department", value: "Finance" }]);
  });

  it("does not lock a field the event does not fill from the account any more", () => {
    expect(lockedDetails(details, [ALL[0]!], [])).toEqual([{ field: "first_name", value: "Ada" }]);
    expect(lockedDetails(details, [], [])).toEqual([]);
  });

  it("is none for a sign-in that gave nothing", () => {
    expect(lockedDetails([], ALL, [])).toEqual([]);
  });
});

describe("lockedBody: what a request is judged by for the locked fields", () => {
  it("is the value of the account for each locked field, and nothing for the others", () => {
    expect(
      lockedBody([
        { field: "first_name", value: "Ada" },
        { field: "department", value: "Finance" },
      ]),
    ).toEqual({ first_name: "Ada", department: "Finance" });
  });

  it("is empty for a form that locks nothing", () => {
    expect(lockedBody([])).toEqual({});
  });

  describe("when the guest chose Edit name", () => {
    const all = [
      { field: "first_name", value: "Ada Halvorsen" },
      { field: "last_name", value: "Halvorsen" },
      { field: "company", value: "Cavelmoor Ltd" },
      { field: "department", value: "Finance" },
    ] as const;

    it("lets go of the two names and of nothing else: the company and the department stay the account's", () => {
      expect(lockedBody(all, { namesEdited: true })).toEqual({ company: "Cavelmoor Ltd", department: "Finance" });
    });

    it("holds every field as before when the guest did not (nothing, false, or an option left out)", () => {
      const held = { first_name: "Ada Halvorsen", last_name: "Halvorsen", company: "Cavelmoor Ltd", department: "Finance" };
      expect(lockedBody(all)).toEqual(held);
      expect(lockedBody(all, {})).toEqual(held);
      expect(lockedBody(all, { namesEdited: false })).toEqual(held);
    });

    it("is empty for a form that locks nothing, as it was", () => {
      expect(lockedBody([], { namesEdited: true })).toEqual({});
    });
  });
});

/** A question of the event as the form loads it. */
const question = (sourceField: string, overrides: Partial<RegistrantFormField> = {}): RegistrantFormField => ({
  source_field: sourceField,
  label: sourceField,
  type: "text",
  required: false,
  show_on_form: true,
  ...overrides,
});

describe("questionClaimsOf: the questions the event fills from the account", () => {
  it("are the short text questions that name a claim, in the order of the form, each by `question:` and its key", () => {
    expect(
      questionClaimsOf([
        { key: "job_title", type: "text", ssoClaim: "jobTitle" },
        { key: "team", type: "text" },
        { key: "badge", type: "text", ssoClaim: "badge_name" },
      ]),
    ).toEqual([
      { field: "question:job_title", claim: "jobTitle" },
      { field: "question:badge", claim: "badge_name" },
    ]);
  });

  it("leave out a question of another type, even when it carries a claim, since only a short text can be filled", () => {
    expect(questionClaimsOf([{ key: "notes", type: "long_text", ssoClaim: "about" }, { key: "phone", type: "phone", ssoClaim: "tel" }])).toEqual([]);
  });

  it("are at most five, the first five of the form, so that the cookie of a sign-in keeps its size", () => {
    const many = Array.from({ length: 8 }, (_unused, index) => ({ key: `q${index}`, type: "text", ssoClaim: `c${index}` }));

    expect(questionClaimsOf(many).map((entry) => entry.field)).toEqual(["question:q0", "question:q1", "question:q2", "question:q3", "question:q4"]);
  });

  it("are none for a form without questions", () => {
    expect(questionClaimsOf([])).toEqual([]);
  });
});

describe("detailsFromToken: the questions", () => {
  const claims: FieldClaim[] = [{ field: "question:job_title", claim: "jobTitle" }];
  const now = { ...provider, extra_claims: [...provider.extra_claims, { claim: "jobTitle", label: "Job title" }] };
  const fields = [question("job_title")];

  it("reads the answer of a question from its claim, and says which claim it was", () => {
    expect(detailsFromToken(token({ jobTitle: "Lead engineer" }), now, claims, fields)).toEqual([{ field: "question:job_title", claim: "jobTitle", value: "Lead engineer" }]);
  });

  it("reads the four fixed fields and the questions together, and nothing else of the token", () => {
    const details = detailsFromToken(token({ jobTitle: "Lead engineer", secret: "do not read" }), now, [...ALL, ...claims], fields);

    expect(details.map((entry) => entry.field)).toEqual(["first_name", "last_name", "company", "department", "question:job_title"]);
    expect(JSON.stringify(details)).not.toContain("do not read");
  });

  it("judges the value by the rules of the question: one the question would refuse if the guest typed it is refused, not cut, and the box stays open", () => {
    const short = [question("job_title", { rules: { max_length: 10 } })];
    const digits = [question("job_title", { rules: { digits_only: true } })];

    expect(detailsFromToken(token({ jobTitle: "Lead engineer" }), now, claims, short)).toEqual([]);
    expect(detailsFromToken(token({ jobTitle: "Lead" }), now, claims, short)).toHaveLength(1);
    expect(detailsFromToken(token({ jobTitle: "Lead" }), now, claims, digits)).toEqual([]);
    expect(detailsFromToken(token({ jobTitle: "12345" }), now, claims, digits)).toHaveLength(1);
  });

  it("refuses a value that is too long for any question, that holds a control character, or that is not text", () => {
    for (const value of ["x".repeat(DETAIL_VALUE_MAX + 1), "Lead\u0000engineer", ["Lead"], 42, { title: "Lead" }, "   ", ""]) {
      expect(detailsFromToken(token({ jobTitle: value }), now, claims, fields), JSON.stringify(value)).toEqual([]);
    }
  });

  it("does not let the condition of a question keep its value out: whether it is asked is judged when the form is sent", () => {
    const asked = [question("job_title", { rules: { show_when: { field: "badge", value: true } } })];

    expect(detailsFromToken(token({ jobTitle: "Lead" }), now, claims, asked)).toEqual([{ field: "question:job_title", claim: "jobTitle", value: "Lead" }]);
  });

  it("gives nothing to a sensitive question, whatever claim its rules name: the answers to it are typed by the guest", () => {
    expect(detailsFromToken(token({ jobTitle: "Lead" }), now, claims, [question("job_title", { sensitive: true })])).toEqual([]);
  });

  it("gives nothing to a question the event does not have, or has only for a companion", () => {
    expect(detailsFromToken(token({ jobTitle: "Lead" }), now, claims, [])).toEqual([]);
    expect(detailsFromToken(token({ jobTitle: "Lead" }), now, claims, [question("job_title", { applies_to: "companion" })])).toEqual([]);
  });

  it("gives nothing for a claim the provider does not list (now), as for a fixed field", () => {
    expect(detailsFromToken(token({ jobTitle: "Lead" }), provider, claims, fields)).toEqual([]);
  });

  it("gives nothing for a question's claim that the provider maps to the address, the groups or the phone number", () => {
    for (const claim of ["email", "groups", "phone_number"]) {
      const listedAgain = { ...provider, extra_claims: [{ claim, label: "Again" }] };
      expect(detailsFromToken(token({ [claim]: "value" }), listedAgain, [{ field: "question:job_title", claim }], fields), claim).toEqual([]);
    }
  });
});

describe("the questions in lockedDetails and lockedBody", () => {
  const details: SsoDetail[] = [
    { field: "first_name", claim: "given_name", value: "Ada" },
    { field: "question:job_title", claim: "jobTitle", value: "Lead engineer" },
  ];

  const asked = [question("job_title")];

  it("lock a question while the event still fills it from the claim the value was read from, and not once the claim changed or was taken off", () => {
    expect(lockedDetails(details, [{ field: "question:job_title", claim: "jobTitle" }, { field: "first_name", claim: "given_name" }], asked)).toEqual([
      { field: "first_name", value: "Ada" },
      { field: "question:job_title", value: "Lead engineer" },
    ]);
    expect(lockedDetails(details, [{ field: "question:job_title", claim: "title_of_job" }], asked)).toEqual([]);
    expect(lockedDetails(details, [], asked)).toEqual([]);
  });

  it("judge the value again by the rules of the question as they are now: one the question would refuse since the guest signed in is not locked, so the guest types it", () => {
    const claims: FieldClaim[] = [{ field: "question:job_title", claim: "jobTitle" }, { field: "first_name", claim: "given_name" }];
    const shorter = [question("job_title", { rules: { max_length: 10 } })];
    const digits = [question("job_title", { rules: { digits_only: true } })];
    const looser = [question("job_title", { rules: { max_length: 50 } })];

    expect(lockedDetails(details, claims, shorter)).toEqual([{ field: "first_name", value: "Ada" }]);
    expect(lockedDetails(details, claims, digits)).toEqual([{ field: "first_name", value: "Ada" }]);
    // A rule that the value still meets, or a looser one, keeps the lock; and the name, which has no rule of the organiser, is never judged again.
    expect(lockedDetails(details, claims, looser)).toHaveLength(2);
    expect(lockedDetails(details, claims, [question("job_title", { rules: { max_length: 13 } })])).toHaveLength(2);
  });

  it("lock no question that became sensitive since the guest signed in, whatever the rules say", () => {
    const claims: FieldClaim[] = [{ field: "question:job_title", claim: "jobTitle" }];

    expect(lockedDetails(details, claims, [question("job_title", { sensitive: true })])).toEqual([]);
  });

  it("lock no question that the form does not have now, or has only for the companion", () => {
    const claims: FieldClaim[] = [{ field: "question:job_title", claim: "jobTitle" }];

    expect(lockedDetails(details, claims, [])).toEqual([]);
    expect(lockedDetails(details, claims, [question("job_title", { applies_to: "companion" })])).toEqual([]);
  });

  it("put the answer of the account in custom_data by the key of the question", () => {
    expect(lockedBody([{ field: "question:job_title", value: "Lead engineer" }])).toEqual({ custom_data: { job_title: "Lead engineer" } });
    expect(lockedBody([{ field: "first_name", value: "Ada" }, { field: "question:job_title", value: "Lead engineer" }])).toEqual({
      first_name: "Ada",
      custom_data: { job_title: "Lead engineer" },
    });
  });

  it("have no custom_data for a form that locks no question", () => {
    expect(lockedBody([{ field: "first_name", value: "Ada" }])).toEqual({ first_name: "Ada" });
  });

  it("keep a question locked when the guest chose Edit name: it lets go of the two names and nothing else", () => {
    const locked = [
      { field: "first_name", value: "Ada" },
      { field: "question:job_title", value: "Lead engineer" },
    ] as const;

    expect(lockedBody(locked, { namesEdited: true })).toEqual({ custom_data: { job_title: "Lead engineer" } });
  });

  it("never turn a key of the question into something else: the answer is an own property, whatever the key", () => {
    const body = lockedBody([{ field: "question:constructor", value: "x" }]);

    expect(Object.getPrototypeOf(body.custom_data)).toBe(Object.prototype);
    expect(Object.keys(body.custom_data ?? {})).toEqual(["constructor"]);
  });
});
