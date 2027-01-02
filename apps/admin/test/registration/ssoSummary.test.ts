import { describe, expect, it } from "vitest";
import { detailsSummary, whoSummary } from "../../src/registration/ssoSummary.js";

const NONE = { sso_first_name_claim: null, sso_last_name_claim: null, sso_company_claim: null, sso_department_claim: null, ask_company: false, ask_department: false };
/** The claims the provider lists, as the names the tests below pick. */
const LISTED = ["given_name", "family_name", "a", "b", "c", "company_name", "department"];

describe("whoSummary", () => {
  it("says anyone who signs in when there is no claim or no value, whatever half of the restriction is typed", () => {
    const anyone = "Any guest who signs in can register. It can be limited to the people of one company.";
    expect(whoSummary({ sso_claim_name: "", sso_claim_values: "" })).toBe(anyone);
    expect(whoSummary({ sso_claim_name: "tid", sso_claim_values: "" })).toBe(anyone);
    expect(whoSummary({ sso_claim_name: "", sso_claim_values: "aaa-111" })).toBe(anyone);
    expect(whoSummary({ sso_claim_name: "  ", sso_claim_values: "\n \n" })).toBe(anyone);
  });

  it("names the claim, and says one value or how many, ignoring spaces and empty lines", () => {
    expect(whoSummary({ sso_claim_name: " tid ", sso_claim_values: "\naaa-111 \n\n" })).toBe("Only guests whose tid is the value you listed can register.");
    expect(whoSummary({ sso_claim_name: "tid", sso_claim_values: "aaa-111\nbbb-222\nccc-333" })).toBe("Only guests whose tid is one of 3 listed values can register.");
  });
});

describe("detailsSummary", () => {
  const nothing = "Guests type every field. Some can be filled from the company account and locked.";

  it("says that nothing is filled, and that guests type every field", () => {
    expect(detailsSummary(NONE, LISTED)).toBe(nothing);
  });

  it("lists the fields that are filled, with and before the last, in the singular for one", () => {
    expect(detailsSummary({ ...NONE, sso_first_name_claim: "given_name" }, LISTED)).toBe("First name is filled from the account and locked.");
    expect(detailsSummary({ ...NONE, sso_first_name_claim: "given_name", sso_last_name_claim: "family_name" }, LISTED)).toBe("First name and last name are filled from the account and locked.");
    expect(
      detailsSummary({ ...NONE, sso_first_name_claim: "a", sso_last_name_claim: "b", sso_company_claim: "c", ask_company: true }, LISTED),
    ).toBe("First name, last name and company are filled from the account and locked.");
  });

  it("leaves out Company and Department while the form does not ask for them, since there is nothing to fill", () => {
    expect(detailsSummary({ ...NONE, sso_company_claim: "company_name", sso_department_claim: "department" }, LISTED)).toBe(nothing);
    expect(detailsSummary({ ...NONE, sso_department_claim: "department", ask_department: true }, LISTED)).toBe("Department is filled from the account and locked.");
  });

  it("does not count a claim that the provider does not list, since the form ignores it", () => {
    const both = { ...NONE, sso_first_name_claim: "given_name", sso_last_name_claim: "family_name" };
    expect(detailsSummary(both, ["given_name"])).toBe("First name is filled from the account and locked.");
    expect(detailsSummary(both, ["family_name"])).toBe("Last name is filled from the account and locked.");
    expect(detailsSummary({ ...NONE, sso_company_claim: "company_name", ask_company: true }, ["department"])).toBe(nothing);
  });

  it("counts nothing while no provider lists a claim", () => {
    expect(detailsSummary({ ...NONE, sso_first_name_claim: "given_name", sso_last_name_claim: "family_name" }, [])).toBe(nothing);
  });
});
