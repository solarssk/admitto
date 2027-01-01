import { describe, expect, it } from "vitest";
import { bodyPlaceholderInsert, walletButtonMarkup } from "../../src/pages/CommunicationPage.js";

describe("walletButtonMarkup", () => {
  it("builds an MJML badge button for known wallet placeholders", () => {
    expect(walletButtonMarkup("apple_wallet_url")).toContain('href="{{apple_wallet_url}}"');
    expect(walletButtonMarkup("apple_wallet_url")).toContain("/assets/apple-wallet-badge.png");
    expect(walletButtonMarkup("google_wallet_url")).toContain("mj-image");
    expect(walletButtonMarkup("google_wallet_url")).toContain("/assets/google-wallet-badge.png");
  });

  it("falls back to a bare token when the wallet name has no badge asset", () => {
    expect(walletButtonMarkup("unknown_wallet_url")).toBe("{{unknown_wallet_url}}");
  });
});

describe("bodyPlaceholderInsert", () => {
  it("inserts image markup, wallet badges, or bare tokens by placeholder kind", () => {
    expect(bodyPlaceholderInsert("logo_url", ["logo_url"])).toContain("<mj-image");
    expect(bodyPlaceholderInsert("apple_wallet_url", [])).toContain("mj-image");
    expect(bodyPlaceholderInsert("first_name", [])).toBe("{{first_name}}");
  });
});
