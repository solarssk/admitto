import { describe, expect, it } from "vitest";
import { ssoProviderIcon } from "../../src/registration/ssoProviderKind.js";

describe("ssoProviderIcon", () => {
  it("has an icon for each kind of provider, and a lock for any other", () => {
    expect(ssoProviderIcon("entra")).toBe("brand-azure");
    expect(ssoProviderIcon("google")).toBe("brand-google");
    expect(ssoProviderIcon("generic")).toBe("shield-lock");
  });
});
