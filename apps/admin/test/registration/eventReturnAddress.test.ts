import { describe, expect, it } from "vitest";
import { eventReturnAddress } from "../../src/registration/SsoItSetup.js";

const instance = { uri: "https://tickets.example.com/auth/callback", host: "instance" as const, verified: true };
const own = { uri: "https://summit.acme.example/auth/callback", host: "event_domain" as const, verified: true };

describe("eventReturnAddress", () => {
  it("is the return address on the own domain of the event", () => {
    expect(eventReturnAddress([instance, own], "summit.acme.example")).toBe(own);
  });

  it("is none when the event has no own domain", () => {
    expect(eventReturnAddress([instance, own], null)).toBeNull();
  });

  it("is none when no address of the event is on that domain", () => {
    expect(eventReturnAddress([instance], "summit.acme.example")).toBeNull();
    expect(eventReturnAddress([own], "other.acme.example")).toBeNull();
  });
});
