import { describe, expect, it } from "vitest";
import { SSO_CLAIM_NAME_MAX } from "../src/ssoClaim.js";
import {
  SSO_EXTRA_CLAIMS_MAX,
  SSO_EXTRA_CLAIM_LABEL_MAX,
  parseSsoExtraClaims,
  ssoExtraClaimProblems,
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
