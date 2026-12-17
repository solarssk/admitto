// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GeocodingResultDto } from "../../src/api/types.js";

const fetchTimezoneForCoordinates = vi.fn();
vi.mock("../../src/api/client.js", () => ({ fetchTimezoneForCoordinates: (...args: unknown[]) => fetchTimezoneForCoordinates(...args) }));

const { useTimezoneFromPin } = await import("../../src/hooks/useTimezoneFromPin.js");

const venue = { latitude: 52.2, longitude: 21 } as GeocodingResultDto;

describe("useTimezoneFromPin", () => {
  beforeEach(() => {
    fetchTimezoneForCoordinates.mockReset();
    fetchTimezoneForCoordinates.mockResolvedValue({ timezone: "Europe/Warsaw" });
  });
  afterEach(() => vi.clearAllMocks());

  it("fills the timezone from the venue that was picked", async () => {
    const apply = vi.fn();
    const { result } = renderHook(() => useTimezoneFromPin(apply));

    await act(async () => result.current.followPin(venue));

    expect(apply).toHaveBeenCalledWith("Europe/Warsaw");
  });

  it("asks for nothing once the admin has chosen a timezone themselves", async () => {
    const apply = vi.fn();
    const { result } = renderHook(() => useTimezoneFromPin(apply));
    act(() => result.current.markChosen());

    await act(async () => result.current.followPin(venue));

    expect(fetchTimezoneForCoordinates).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
  });
});
