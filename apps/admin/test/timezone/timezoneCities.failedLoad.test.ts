import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.doUnmock("city-timezones");
  vi.resetModules();
});

describe("loading the cities when the list cannot be read", () => {
  it("rejects, and asks again on the next call instead of keeping the failure", async () => {
    vi.resetModules();
    vi.doMock("city-timezones", () => {
      throw new Error("offline");
    });
    const { loadCities } = await import("../../src/components/timezoneCities.js");

    const first = loadCities();
    await expect(first).rejects.toThrow();
    const second = loadCities();

    expect(second).not.toBe(first);
    await expect(second).rejects.toThrow();
  });
});
