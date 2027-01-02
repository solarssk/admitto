import { describe, expect, it } from "vitest";
import { SSO_CLAIM_NAME_MAX } from "../src/ssoClaim.js";
import {
  SSO_EXTRA_CLAIMS_MAX,
  SSO_EXTRA_CLAIM_LABEL_MAX,
  SSO_FORM_FIELDS,
  SSO_QUESTION_CLAIMS_MAX,
  isSsoQuestionField,
  parseSsoExtraClaims,
  sourceFieldOfSsoQuestion,
  ssoExtraClaimProblems,
  ssoFormClaimsOf,
  ssoQuestionField,
} from "../src/ssoFormClaims.js";

describe("the limits of the extra claims of a provider", () => {
  it("are the ones the server, the database and the editor all keep to", () => {
    expect([SSO_EXTRA_CLAIMS_MAX, SSO_EXTRA_CLAIM_LABEL_MAX]).toEqual([20, 40]);
  });
});

describe("ssoExtraClaimProblems", () => {
  it("finds nothing wrong with a department and a company", () => {
    expect(
      ssoExtraClaimProblems([
        { claim: "department", label: "Department" },
        { claim: "https://example.com/company", label: "Company" },
      ]),
    ).toEqual([null, null]);
  });

  it("says nothing for an empty list", () => {
    expect(ssoExtraClaimProblems([])).toEqual([]);
  });

  it("cuts the spaces off before it judges, so a claim with a space around it is the claim", () => {
    expect(ssoExtraClaimProblems([{ claim: "  department ", label: "  Department  " }])).toEqual([null]);
  });

  it.each([
    ["no claim", { claim: "   ", label: "Department" }, "claim_missing"],
    ["a claim with a space inside", { claim: "my claim", label: "Department" }, "claim_bad_characters"],
    ["a claim with a control character", { claim: "a\tb", label: "Department" }, "claim_bad_characters"],
    ["a claim with a letter that is not ASCII", { claim: "wydział", label: "Department" }, "claim_bad_characters"],
    ["a claim over the limit", { claim: "a".repeat(SSO_CLAIM_NAME_MAX + 1), label: "Department" }, "claim_too_long"],
    ["no label", { claim: "department", label: "  " }, "label_missing"],
    ["a label over the limit", { claim: "department", label: "a".repeat(SSO_EXTRA_CLAIM_LABEL_MAX + 1) }, "label_too_long"],
    ["a label with a control character", { claim: "department", label: "Depart\u0007ment" }, "label_bad_characters"],
    ["a label with an unpaired high surrogate", { claim: "department", label: "Depart\ud800ment" }, "label_bad_characters"],
    ["a label with an unpaired low surrogate", { claim: "department", label: "Depart\udc00ment" }, "label_bad_characters"],
    ["a label that ends on half of a pair", { claim: "department", label: "Department\ud83d" }, "label_bad_characters"],
  ] as const)("refuses %s", (_name, row, problem) => {
    expect(ssoExtraClaimProblems([row])).toEqual([problem]);
  });

  it("keeps a label with a character that is a pair of surrogates, such as an emoji, and a label in another script", () => {
    expect(ssoExtraClaimProblems([{ claim: "department", label: "Team \u{1F600}" }, { claim: "company", label: "Wydzia\u0142 \u6f22\u5b57" }])).toEqual([null, null]);
  });

  it("accepts a claim and a label at the limit", () => {
    expect(
      ssoExtraClaimProblems([{ claim: "a".repeat(SSO_CLAIM_NAME_MAX), label: "a".repeat(SSO_EXTRA_CLAIM_LABEL_MAX) }]),
    ).toEqual([null]);
  });

  it("calls a claim a duplicate from its second row on, whatever the label, and judges the case as it is typed", () => {
    expect(
      ssoExtraClaimProblems([
        { claim: "department", label: "Department" },
        { claim: "department", label: "Other" },
        { claim: "Department", label: "Capital letter" },
      ]),
    ).toEqual([null, "claim_duplicate", null]);
  });

  it("counts the first row of a claim as its first use even when that row has no label, so the answer is the same while a person fixes it", () => {
    expect(
      ssoExtraClaimProblems([
        { claim: "department", label: "" },
        { claim: "department", label: "Department" },
      ]),
    ).toEqual(["label_missing", "claim_duplicate"]);
  });
});

describe("parseSsoExtraClaims", () => {
  it("gives the rows of a stored list as they are", () => {
    expect(parseSsoExtraClaims([{ claim: "department", label: "Department" }])).toEqual([{ claim: "department", label: "Department" }]);
  });

  it.each([null, undefined, "department", 3, {}, { claim: "department", label: "Department" }])("gives no row for %j, which is not a list", (value) => {
    expect(parseSsoExtraClaims(value)).toEqual([]);
  });

  it("leaves out what is not a well formed row and keeps the rest", () => {
    expect(
      parseSsoExtraClaims([
        { claim: "department", label: "Department" },
        null,
        "company",
        { claim: "company" },
        { claim: 1, label: "Company" },
        { claim: "company_name", label: "Company", other: true },
      ]),
    ).toEqual([
      { claim: "department", label: "Department" },
      { claim: "company_name", label: "Company" },
    ]);
  });
});

describe("SSO_FORM_FIELDS", () => {
  it("are the fields of the guest form that can take their value from the account, in the order of the form, and the address is not one", () => {
    expect([...SSO_FORM_FIELDS]).toEqual(["first_name", "last_name", "company", "department"]);
  });
});

describe("ssoFormClaimsOf", () => {
  const standard = {
    claim_given_name: "given_name",
    claim_family_name: "family_name",
    claim_name: "name",
    claim_email: "email",
    claim_groups: "groups",
    claim_phone: "phone_number",
  };

  it("lists the claims of a person's name first, then the extra claims, each with the name a person reads", () => {
    expect(ssoFormClaimsOf({ ...standard, extra_claims: [{ claim: "department", label: " Department " }] })).toEqual([
      { claim: "given_name", label: "Given name", kind: "standard" },
      { claim: "family_name", label: "Family name", kind: "standard" },
      { claim: "name", label: "Full name", kind: "standard" },
      { claim: "department", label: "Department", kind: "extra" },
    ]);
  });

  it("lists the names the provider maps, not the defaults", () => {
    const listed = ssoFormClaimsOf({ ...standard, claim_given_name: "firstName", claim_family_name: "lastName", claim_name: "displayName", extra_claims: [] });

    expect(listed.map((entry) => entry.claim)).toEqual(["firstName", "lastName", "displayName"]);
  });

  it("never lists the address, the groups or the phone number: the provider's other claims are not for a form field", () => {
    const listed = ssoFormClaimsOf({ ...standard, extra_claims: [] }).map((entry) => entry.claim);

    expect(listed).not.toContain("email");
    expect(listed).not.toContain("groups");
    expect(listed).not.toContain("phone_number");
  });

  it("never lists them either when a superadmin lists the claim again as an extra claim, or maps it to a name, under the names the provider uses", () => {
    const provider = { ...standard, claim_email: "mail", claim_groups: "memberOf", claim_phone: "tel" };

    const asExtra = ssoFormClaimsOf({
      ...provider,
      extra_claims: [
        { claim: "mail", label: "Address" },
        { claim: " memberOf ", label: "Groups" },
        { claim: "tel", label: "Phone" },
        { claim: "department", label: "Department" },
      ],
    });
    const asName = ssoFormClaimsOf({ ...provider, claim_given_name: "mail", claim_family_name: "memberOf", extra_claims: [] });

    expect(asExtra.map((entry) => entry.claim)).toEqual(["given_name", "family_name", "name", "department"]);
    expect(asName.map((entry) => entry.claim)).toEqual(["name"]);
  });

  it("lists a claim that is called like the address on another provider but is not what this provider maps to the address", () => {
    const listed = ssoFormClaimsOf({ ...standard, claim_email: "mail", extra_claims: [{ claim: "email", label: "Work email" }] });

    expect(listed.map((entry) => entry.claim)).toContain("email");
  });

  it("lists a claim once, by its first entry, even when an extra claim has the name of a claim of the provider", () => {
    expect(ssoFormClaimsOf({ ...standard, extra_claims: [{ claim: "name", label: "Other" }, { claim: "department", label: "Department" }] })).toEqual([
      { claim: "given_name", label: "Given name", kind: "standard" },
      { claim: "family_name", label: "Family name", kind: "standard" },
      { claim: "name", label: "Full name", kind: "standard" },
      { claim: "department", label: "Department", kind: "extra" },
    ]);
  });

  it("leaves out a name that no claim could have: empty, with a space, or over the limit", () => {
    const listed = ssoFormClaimsOf({
      ...standard,
      claim_given_name: "  ",
      claim_family_name: "family name",
      claim_name: "a".repeat(101),
      extra_claims: [{ claim: "department", label: "Department" }],
    });

    expect(listed).toEqual([{ claim: "department", label: "Department", kind: "extra" }]);
  });

  it("takes a stored list that is not one as none", () => {
    expect(ssoFormClaimsOf({ ...standard, extra_claims: "department" }).map((entry) => entry.kind)).toEqual(["standard", "standard", "standard"]);
  });
});

describe("a question among the details of a sign-in", () => {
  it("is named `question:` and its key, and the key is read back from the name", () => {
    expect(ssoQuestionField("job_title")).toBe("question:job_title");
    expect(sourceFieldOfSsoQuestion("question:job_title")).toBe("job_title");
    expect(isSsoQuestionField("question:job_title")).toBe(true);
  });

  it("is not one of the four fixed fields, and none of those is a question", () => {
    for (const field of SSO_FORM_FIELDS) {
      expect(isSsoQuestionField(field), field).toBe(false);
      expect(sourceFieldOfSsoQuestion(field), field).toBeNull();
    }
  });

  it("has a key of the shape a question's key has: lower case letters, digits and underscores, 1 to 60 of them", () => {
    for (const name of ["question:", "question:UPPER", "question:with space", "question:a-b", `question:${"a".repeat(61)}`, "questions:a", "question", "custom:a", ""]) {
      expect(isSsoQuestionField(name), name).toBe(false);
      expect(sourceFieldOfSsoQuestion(name), name).toBeNull();
    }
    expect(isSsoQuestionField(`question:${"a".repeat(60)}`)).toBe(true);
    expect(isSsoQuestionField("question:q_1")).toBe(true);
  });

  it("is at most five to an event, the number the sign-in cookie can carry next to the four fixed fields", () => {
    expect(SSO_QUESTION_CLAIMS_MAX).toBe(5);
  });
});
