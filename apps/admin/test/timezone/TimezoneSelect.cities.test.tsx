// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TimezoneSelect } from "../../src/components/TimezoneSelect.js";
import { loadCities } from "../../src/components/timezoneCities.js";

vi.mock("../../src/components/timezoneCities.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/components/timezoneCities.js")>()),
  loadCities: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.mocked(loadCities).mockReset();
});

function searchFor(text: string) {
  render(<TimezoneSelect value="UTC" onChange={() => {}} />);
  fireEvent.click(screen.getByRole("button"));
  fireEvent.change(screen.getByLabelText("Search timezones"), { target: { value: text } });
}

describe("TimezoneSelect: the list of cities", () => {
  it("keeps searching the zones when the list of cities cannot be loaded", async () => {
    vi.mocked(loadCities).mockRejectedValue(new Error("offline"));

    searchFor("warsaw");

    await waitFor(() => expect(loadCities).toHaveBeenCalled());
    expect((await screen.findAllByRole("option"))[0]?.textContent).toContain("Europe/Warsaw");
  });

  it("leaves out a city whose zone the picker does not list", async () => {
    vi.mocked(loadCities).mockResolvedValue([{ name: "Lunaville", region: "Moon", iana: "Etc/Nowhere-Zone", population: 1000, key: "lunaville" }]);

    searchFor("lunaville");

    await waitFor(() => expect(loadCities).toHaveBeenCalled());
    expect(await screen.findByText("No matching timezones")).toBeTruthy();
  });
});
