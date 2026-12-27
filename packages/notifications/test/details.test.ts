/**
 * The rows of the Details box, shared by the notification mail and the in-app message window (../src/details.ts). The old rows of each type are
 * covered by channels/emailDetails.test.ts through the mail's wrapper; this file covers what the two surfaces share and where they differ.
 */
import { describe, expect, it } from "vitest";
import { buildNotificationDetails } from "../src/details.js";

const CHANGE = {
  time: "2026-12-27 14:05:12 UTC",
  actor: "Jane Admin (jane.admin@example.com)",
  signed_in_with: "Single sign-on (Authentik)",
  ip: "198.51.100.23",
  resource: "oidc_provider",
  action: "update",
  target_label: "Authentik",
  target_id: "provider-opaque-id",
  actor_user_id: "user-opaque-id",
};

const rowsOf = (type: string, metadata: Record<string, unknown> | undefined, withTime: boolean, organizationName?: string | null) =>
  buildNotificationDetails({ type, metadata, organizationName, withTime }).map(({ label, value }) => [label, value]);

describe("auth.settings.changed", () => {
  it("lists when, who, how they signed in and from where, and then what changed, in the mail", () => {
    expect(rowsOf("auth.settings.changed", CHANGE, true)).toEqual([
      ["When", "2026-12-27 14:05:12 UTC"],
      ["Made by", "Jane Admin (jane.admin@example.com)"],
      ["Signed in with", "Single sign-on (Authentik)"],
      ["IP address", "198.51.100.23"],
      ["Changed", "Single sign-on provider"],
      ["Action", "Updated"],
      ["Provider", "Authentik"],
    ]);
  });

  it("leaves the time out in the app window, which shows it as Received, and keeps every other row", () => {
    expect(rowsOf("auth.settings.changed", CHANGE, false).map(([label]) => label)).toEqual([
      "Made by",
      "Signed in with",
      "IP address",
      "Changed",
      "Action",
      "Provider",
    ]);
  });

  it("never lists an id: the audit references stay in the metadata", () => {
    const all = JSON.stringify(rowsOf("auth.settings.changed", CHANGE, true));
    expect(all).not.toContain("opaque");
  });

  it("is the rows it had before for an alert written before these facts were kept", () => {
    expect(rowsOf("auth.settings.changed", { resource: "oidc_provider", action: "update", target_label: "Authentik" }, true)).toEqual([
      ["Changed", "Single sign-on provider"],
      ["Action", "Updated"],
      ["Provider", "Authentik"],
    ]);
  });

  it("skips a fact that is missing or blank, and does not invent one", () => {
    expect(rowsOf("auth.settings.changed", { ...CHANGE, actor: "  ", signed_in_with: undefined, ip: "" }, true).map(([label]) => label)).toEqual([
      "When",
      "Changed",
      "Action",
      "Provider",
    ]);
  });

  it.each([123, true, ["a"], { a: 1 }, null])("takes %j for a fact as no fact", (value) => {
    expect(rowsOf("auth.settings.changed", { ...CHANGE, actor: value, ip: value }, true).map(([label]) => label)).not.toContain("Made by");
  });

  it("reads only the keys the metadata owns, so an inherited name finds nothing", () => {
    const inherited = Object.create({ actor: "Inherited Person", ip: "203.0.113.9" }) as Record<string, unknown>;
    expect(rowsOf("auth.settings.changed", inherited, true)).toEqual([]);
  });
});

describe("auth.role.elevated", () => {
  const GRANT = { ...CHANGE, role: "admin", scope_type: "organization", scope_id: "org_default", target_user_id: "user-2" };

  it("lists when, who, how and from where first, then the role and its scope", () => {
    expect(rowsOf("auth.role.elevated", GRANT, true, "Cavelmoor Ltd")).toEqual([
      ["When", "2026-12-27 14:05:12 UTC"],
      ["Made by", "Jane Admin (jane.admin@example.com)"],
      ["Signed in with", "Single sign-on (Authentik)"],
      ["IP address", "198.51.100.23"],
      ["Role", "Administrator"],
      ["Scope", "Cavelmoor Ltd"],
    ]);
  });

  it("names the automatic sync as the one who made the grant, with no sign-in and no address", () => {
    expect(
      rowsOf("auth.role.elevated", { time: CHANGE.time, actor: "Automatic single sign-on sync", role: "superadmin", scope_type: "instance" }, true),
    ).toEqual([
      ["When", "2026-12-27 14:05:12 UTC"],
      ["Made by", "Automatic single sign-on sync"],
      ["Role", "Superadmin"],
      ["Scope", "Entire Admitto instance"],
    ]);
  });

  it("leaves the time out in the app window", () => {
    expect(rowsOf("auth.role.elevated", GRANT, false).map(([label]) => label)).toEqual(["Made by", "Signed in with", "IP address", "Role", "Scope"]);
  });
});

describe("the sign-in alerts", () => {
  const SIGN_IN = { country: "Portugal", city: "Lisbon", device: "Firefox / Linux", ip: "2001:db8::1", time: "2026-09-25 12:00:00 UTC" };

  it.each(["auth.login.new_country", "account.login.new_location"])("%s keeps its time row in the mail and drops it in the app window", (type) => {
    expect(rowsOf(type, SIGN_IN, true).map(([label]) => label)).toEqual(["Location", "Device", "IP address", "Time"]);
    expect(rowsOf(type, SIGN_IN, false).map(([label]) => label)).toEqual(["Location", "Device", "IP address"]);
  });
});

describe("a type without designed rows", () => {
  it("has none, whatever its metadata holds", () => {
    expect(rowsOf("future.notification", { actor: "Jane Admin", ip: "198.51.100.23", time: CHANGE.time }, true)).toEqual([]);
  });

  it("has none without metadata", () => {
    expect(rowsOf("auth.settings.changed", undefined, true)).toEqual([]);
    expect(buildNotificationDetails({ type: "auth.settings.changed", metadata: null, withTime: false })).toEqual([]);
  });
});
