// @vitest-environment jsdom
import { useState } from "react";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VenueAutocomplete } from "../../src/components/VenueAutocomplete.js";
import type { GeocodingResultDto, GeocodingSearchResponse } from "../../src/api/types.js";
import { renderWithToast } from "../test-utils.js";

vi.mock("../../src/api/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/api/client.js")>();
  return {
    ...actual,
    searchGeocoding: vi.fn(),
  };
});

import { searchGeocoding } from "../../src/api/client.js";

const mockSearch = vi.mocked(searchGeocoding);

function makeResult(overrides: Partial<GeocodingResultDto> = {}): GeocodingResultDto {
  return {
    name: "10 Quillgate Street",
    formatted_address: "10 Quillgate Street, London",
    latitude: 51.5100,
    longitude: -0.1300,
    provider: "nominatim",
    ...overrides,
  };
}

/** Deferred promise so a test can control exactly when a search "resolves". */
function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function Harness({
  disabled = false,
  onSelectResult = () => {},
  onContactConfigured,
  showFindButton = true,
  lookupResetKey = 0,
  hint,
}: {
  disabled?: boolean;
  onSelectResult?: (result: GeocodingResultDto) => void;
  onContactConfigured?: (configured: boolean) => void;
  showFindButton?: boolean;
  lookupResetKey?: number;
  hint?: string;
}) {
  const [value, setValue] = useState("");
  return (
    <VenueAutocomplete
      id="venue"
      label="Venue name or address"
      value={value}
      disabled={disabled}
      onChange={setValue}
      onSelectResult={onSelectResult}
      onContactConfigured={onContactConfigured}
      showFindButton={showFindButton}
      lookupResetKey={lookupResetKey}
      hint={hint}
    />
  );
}

beforeEach(() => {
  mockSearch.mockReset();
  mockSearch.mockResolvedValue({ results: [], contact_configured: true });
});

afterEach(cleanup);

describe("VenueAutocomplete", () => {
  it("renders the label and reflects the controlled value", () => {
    renderWithToast(<Harness />);
    expect((screen.getByLabelText("Venue name or address") as HTMLInputElement).value).toBe("");
  });

  it("calls onChange on every keystroke", () => {
    renderWithToast(<Harness />);
    const input = screen.getByLabelText("Venue name or address");
    fireEvent.change(input, { target: { value: "H" } });
    expect((input as HTMLInputElement).value).toBe("H");
  });

  it("disables the input when the disabled prop is true", () => {
    renderWithToast(<Harness disabled />);
    expect((screen.getByLabelText("Venue name or address") as HTMLInputElement).disabled).toBe(true);
  });

  it("does not search below the two-character minimum", async () => {
    renderWithToast(<Harness />);
    fireEvent.change(screen.getByLabelText("Venue name or address"), { target: { value: "H" } });

    // Give the debounce window time to elapse; a query this short must never reach the API.
    await new Promise((r) => setTimeout(r, 400));
    expect(mockSearch).not.toHaveBeenCalled();
  });

  it("searches (debounced) once the query reaches the minimum length", async () => {
    mockSearch.mockResolvedValue({ results: [makeResult()], contact_configured: true });
    renderWithToast(<Harness />);
    fireEvent.change(screen.getByLabelText("Venue name or address"), {
      target: { value: "Quillgate St" },
    });

    await waitFor(() => expect(mockSearch).toHaveBeenCalledWith("Quillgate St"));
    expect(await screen.findByText("10 Quillgate Street")).toBeTruthy();
  });

  it("trims surrounding whitespace before searching", async () => {
    renderWithToast(<Harness />);
    fireEvent.change(screen.getByLabelText("Venue name or address"), {
      target: { value: "  Quillgate St  " },
    });
    await waitFor(() => expect(mockSearch).toHaveBeenCalledWith("Quillgate St"));
  });

  it("shows both name and address for a named venue, and lets the admin pick it", async () => {
    const onSelectResult = vi.fn();
    mockSearch.mockResolvedValue({ results: [makeResult()], contact_configured: true });
    renderWithToast(<Harness onSelectResult={onSelectResult} />);
    fireEvent.change(screen.getByLabelText("Venue name or address"), {
      target: { value: "Quillgate St" },
    });

    const hit = await screen.findByRole("button", { name: /10 Quillgate Street/ });
    expect(screen.getByText("10 Quillgate Street, London")).toBeTruthy();

    // mousedown preventDefault keeps the input focused so the click can select the hit.
    fireEvent.mouseDown(hit);
    fireEvent.click(hit);
    expect(onSelectResult).toHaveBeenCalledWith(makeResult());
    // Picking a result closes the dropdown immediately.
    expect(screen.queryByRole("list", { name: "Venue suggestions" })).toBeFalsy();
  });

  it("falls back to the formatted address as the heading for address-only matches", async () => {
    mockSearch.mockResolvedValue({
      results: [makeResult({ name: undefined, formatted_address: "221B Larkspur Street, London" })],
      contact_configured: true,
    });
    renderWithToast(<Harness />);
    fireEvent.change(screen.getByLabelText("Venue name or address"), {
      target: { value: "Larkspur St" },
    });

    expect(await screen.findByText("221B Larkspur Street, London")).toBeTruthy();
  });

  it("silently ignores a failed search - the field stays usable", async () => {
    mockSearch.mockRejectedValue(new Error("network down"));
    renderWithToast(<Harness />);
    fireEvent.change(screen.getByLabelText("Venue name or address"), {
      target: { value: "Quillgate St" },
    });

    await waitFor(() => expect(mockSearch).toHaveBeenCalledWith("Quillgate St"));
    expect((screen.getByLabelText("Venue name or address") as HTMLInputElement).value).toBe(
      "Quillgate St",
    );
    expect(screen.queryByText(/fail/i)).toBeFalsy();
  });

  it("reports contact_configured from each search response", async () => {
    const onContactConfigured = vi.fn();
    mockSearch.mockResolvedValue({ results: [makeResult()], contact_configured: false });
    renderWithToast(<Harness onContactConfigured={onContactConfigured} />);
    fireEvent.change(screen.getByLabelText("Venue name or address"), {
      target: { value: "Quillgate St" },
    });

    await waitFor(() => expect(onContactConfigured).toHaveBeenCalledWith(false));
  });

  it("ignores a stale response that resolves after a newer search already completed", async () => {
    const first = createDeferred<GeocodingSearchResponse>();
    const second = createDeferred<GeocodingSearchResponse>();
    mockSearch.mockImplementationOnce(() => first.promise);
    mockSearch.mockImplementationOnce(() => second.promise);
    renderWithToast(<Harness />);
    const input = screen.getByLabelText("Venue name or address");

    fireEvent.change(input, { target: { value: "Downing" } });
    await waitFor(() => expect(mockSearch).toHaveBeenNthCalledWith(1, "Downing"));

    fireEvent.change(input, { target: { value: "Quillgate Street" } });
    await waitFor(() => expect(mockSearch).toHaveBeenNthCalledWith(2, "Quillgate Street"));

    // The newer request resolves first, as would happen if the first, now-stale request were
    // slow (e.g. a slower upstream Nominatim response for the shorter query).
    second.resolve({ results: [makeResult({ name: "Correct match" })], contact_configured: true });
    expect(await screen.findByText("Correct match")).toBeTruthy();

    // The stale first request resolving afterwards must not clobber the newer results.
    first.resolve({ results: [makeResult({ name: "Stale match" })], contact_configured: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText("Stale match")).toBeFalsy();
    expect(screen.getByText("Correct match")).toBeTruthy();
  });

  it("also ignores a stale rejection after a newer search completes", async () => {
    const first = createDeferred<GeocodingSearchResponse>();
    mockSearch.mockImplementationOnce(() => first.promise);
    mockSearch.mockResolvedValueOnce({
      results: [makeResult({ name: "Correct match" })],
      contact_configured: true,
    });
    renderWithToast(<Harness />);
    const input = screen.getByLabelText("Venue name or address");

    fireEvent.change(input, { target: { value: "Downing" } });
    await waitFor(() => expect(mockSearch).toHaveBeenNthCalledWith(1, "Downing"));
    fireEvent.change(input, { target: { value: "Quillgate Street" } });
    await waitFor(() => expect(mockSearch).toHaveBeenNthCalledWith(2, "Quillgate Street"));
    expect(await screen.findByText("Correct match")).toBeTruthy();

    first.reject(new Error("stale request failed"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.getByText("Correct match")).toBeTruthy();
  });

  it("clears a pending debounce timer when unmounted", () => {
    vi.useFakeTimers();
    const rendered = renderWithToast(<Harness />);
    fireEvent.change(screen.getByLabelText("Venue name or address"), {
      target: { value: "Quillgate Street" },
    });

    rendered.unmount();
    vi.advanceTimersByTime(500);

    expect(mockSearch).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("clears a pending blur timer when unmounted", async () => {
    vi.useFakeTimers();
    mockSearch.mockResolvedValue({ results: [makeResult()], contact_configured: true });
    const rendered = renderWithToast(<Harness />);
    const input = screen.getByLabelText("Venue name or address");
    fireEvent.change(input, { target: { value: "Quillgate St" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    expect(screen.getByText("10 Quillgate Street")).toBeTruthy();

    fireEvent.blur(input);
    rendered.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    vi.useRealTimers();
  });

  it("closes the dropdown on Escape without clearing the typed text", async () => {
    mockSearch.mockResolvedValue({ results: [makeResult()], contact_configured: true });
    renderWithToast(<Harness />);
    const input = screen.getByLabelText("Venue name or address");
    fireEvent.change(input, { target: { value: "Quillgate St" } });
    await screen.findByText("10 Quillgate Street");

    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("list", { name: "Venue suggestions" })).toBeFalsy();
    expect((input as HTMLInputElement).value).toBe("Quillgate St");
  });

  it("closes the dropdown shortly after blur, and reopens on focus if results are cached", async () => {
    mockSearch.mockResolvedValue({ results: [makeResult()], contact_configured: true });
    renderWithToast(<Harness />);
    const input = screen.getByLabelText("Venue name or address");
    fireEvent.change(input, { target: { value: "Quillgate St" } });
    await screen.findByText("10 Quillgate Street");

    fireEvent.blur(input);
    await waitFor(() => expect(screen.queryByText("10 Quillgate Street")).toBeFalsy());

    fireEvent.focus(input);
    expect(screen.getByText("10 Quillgate Street")).toBeTruthy();
  });

  it("keeps the dropdown open when focus returns before the blur timer fires", async () => {
    mockSearch.mockResolvedValue({ results: [makeResult()], contact_configured: true });
    renderWithToast(<Harness />);
    const input = screen.getByLabelText("Venue name or address");
    fireEvent.change(input, { target: { value: "Quillgate St" } });
    await screen.findByText("10 Quillgate Street");

    fireEvent.blur(input);
    fireEvent.focus(input);
    // Still within the 150ms blur delay — focus must cancel that timer.
    await new Promise((resolve) => window.setTimeout(resolve, 200));
    expect(screen.getByText("10 Quillgate Street")).toBeTruthy();
  });

  it("does not reopen suggestions on focus when the cached result list is empty", () => {
    renderWithToast(<Harness />);
    const input = screen.getByLabelText("Venue name or address");

    fireEvent.focus(input);

    expect(input.getAttribute("aria-expanded")).toBe("false");
  });

  it("Find on map runs search immediately and shows a no-match notice", async () => {
    mockSearch.mockResolvedValue({ results: [], contact_configured: true });
    renderWithToast(<Harness />);
    fireEvent.change(screen.getByLabelText("Venue name or address"), {
      target: { value: "Nowhere Hall" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Find on map" }));

    const notice = (await screen.findByText(/No match found on OpenStreetMap/)).closest(".at-notice");
    // An empty result is no error: the notice is the neutral one, not the red one.
    expect(notice?.classList.contains("at-notice--info")).toBe(true);
    expect(notice?.classList.contains("at-notice--error")).toBe(false);
    expect(mockSearch).toHaveBeenCalledWith("Nowhere Hall");
  });

  it("Find on map with a too-short query does not claim a search failure", async () => {
    renderWithToast(<Harness />);
    fireEvent.change(screen.getByLabelText("Venue name or address"), {
      target: { value: "a" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Find on map" }));

    expect(screen.queryByText(/No match found on OpenStreetMap/)).toBeNull();
    expect(mockSearch).not.toHaveBeenCalled();
  });

  it("runs Find on map when Enter is pressed", async () => {
    mockSearch.mockResolvedValue({ results: [], contact_configured: true });
    renderWithToast(<Harness />);
    const input = screen.getByLabelText("Venue name or address");
    fireEvent.change(input, { target: { value: "Nowhere Hall" } });
    fireEvent.keyDown(input, { key: "Enter" });

    const notice = (await screen.findByText(/No match found on OpenStreetMap/)).closest(".at-notice");
    // An empty result is no error: the notice is the neutral one, not the red one.
    expect(notice?.classList.contains("at-notice--info")).toBe(true);
    expect(notice?.classList.contains("at-notice--error")).toBe(false);
    expect(mockSearch).toHaveBeenCalledWith("Nowhere Hall");
  });

  it("shows a safe error when Find on map fails", async () => {
    mockSearch.mockRejectedValue(new Error("upstream unavailable"));
    renderWithToast(<Harness />);
    fireEvent.change(screen.getByLabelText("Venue name or address"), {
      target: { value: "Quillgate St" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Find on map" }));

    expect(await screen.findByText("Address lookup failed. Try again shortly.")).toBeTruthy();
  });

  it("shows Find on map busy while it searches, keeps its focus, and ignores a second click", async () => {
    const slow = createDeferred<GeocodingSearchResponse>();
    mockSearch.mockReturnValue(slow.promise);
    renderWithToast(<Harness />);
    fireEvent.change(screen.getByLabelText("Venue name or address"), { target: { value: "Quillgate St" } });
    const find = screen.getByRole("button", { name: "Find on map" });
    find.focus();

    fireEvent.click(find);
    const busy = screen.getByRole("button", { name: "Searching…" });
    expect(busy).toBe(find);
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect(busy.hasAttribute("disabled")).toBe(false);
    expect(document.activeElement).toBe(busy);
    const calls = mockSearch.mock.calls.length;
    fireEvent.click(busy);
    expect(mockSearch.mock.calls).toHaveLength(calls);

    slow.resolve({ results: [makeResult()], contact_configured: true });
    await act(async () => {
      await slow.promise;
    });
    expect(screen.getByRole("button", { name: "Find on map" }).getAttribute("aria-busy")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Find on map" }));
  });

  it("does not start another Find when Enter is pressed while one is running", async () => {
    const slow = createDeferred<GeocodingSearchResponse>();
    mockSearch.mockReturnValue(slow.promise);
    renderWithToast(<Harness />);
    const field = screen.getByLabelText("Venue name or address");
    fireEvent.change(field, { target: { value: "Quillgate St" } });
    fireEvent.click(screen.getByRole("button", { name: "Find on map" }));
    const calls = mockSearch.mock.calls.length;

    fireEvent.keyDown(field, { key: "Enter" });
    expect(mockSearch.mock.calls).toHaveLength(calls);

    slow.resolve({ results: [], contact_configured: true });
    await act(async () => {
      await slow.promise;
    });
  });

  it("does not leave Find busy for good when a typed search takes over from it", async () => {
    vi.useFakeTimers();
    try {
      const slow = createDeferred<GeocodingSearchResponse>();
      mockSearch.mockReturnValueOnce(slow.promise).mockResolvedValueOnce({ results: [], contact_configured: true });
      renderWithToast(<Harness />);
      const field = screen.getByLabelText("Venue name or address");
      fireEvent.change(field, { target: { value: "Quillgate St" } });
      fireEvent.click(screen.getByRole("button", { name: "Find on map" }));
      expect(screen.getByRole("button", { name: "Searching…" })).toBeTruthy();

      fireEvent.change(field, { target: { value: "Quillgate Street" } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(400);
      });
      expect(screen.getByRole("button", { name: "Find on map" }).getAttribute("aria-busy")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("announces a second Find that ends as the first did, by mounting its notice afresh", async () => {
    mockSearch.mockResolvedValue({ results: [], contact_configured: true });
    renderWithToast(<Harness />);
    fireEvent.change(screen.getByLabelText("Venue name or address"), { target: { value: "Quillgate St" } });
    fireEvent.click(screen.getByRole("button", { name: "Find on map" }));
    const first = await screen.findByText(/No match found on OpenStreetMap/);

    fireEvent.click(screen.getByRole("button", { name: "Find on map" }));
    await waitFor(() => expect(screen.getByText(/No match found on OpenStreetMap/)).not.toBe(first));
  });

  it("clears Searching… when the query is shortened below the minimum during an in-flight Find", async () => {
    const slow = createDeferred<GeocodingSearchResponse>();
    mockSearch.mockReturnValueOnce(slow.promise);
    renderWithToast(<Harness />);
    fireEvent.change(screen.getByLabelText("Venue name or address"), {
      target: { value: "Quillgate St" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Find on map" }));
    expect(screen.getByRole("button", { name: "Searching…" })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Venue name or address"), {
      target: { value: "D" },
    });
    expect(screen.getByRole("button", { name: "Find on map" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Searching…" })).toBeNull();

    slow.resolve({ results: [makeResult()], contact_configured: true });
    await act(async () => {
      await slow.promise;
    });
    expect(screen.queryByText("10 Quillgate Street")).toBeNull();
  });

  it("clears suggestions when lookupResetKey bumps while a search is in flight", async () => {
    const slow = createDeferred<GeocodingSearchResponse>();
    mockSearch.mockReturnValueOnce(slow.promise);
    function ResetHarness() {
      const [value, setValue] = useState("");
      const [resetKey, setResetKey] = useState(0);
      return (
        <>
          <button type="button" onClick={() => setResetKey((k) => k + 1)}>
            Reset lookup
          </button>
          <VenueAutocomplete
            id="venue"
            label="Venue name or address"
            value={value}
            onChange={setValue}
            onSelectResult={() => {}}
            showFindButton={false}
            lookupResetKey={resetKey}
          />
        </>
      );
    }
    renderWithToast(<ResetHarness />);
    fireEvent.change(screen.getByLabelText("Venue name or address"), {
      target: { value: "Quillgate St" },
    });
    await waitFor(() => expect(mockSearch).toHaveBeenCalledWith("Quillgate St"));
    fireEvent.click(screen.getByRole("button", { name: "Reset lookup" }));

    slow.resolve({ results: [makeResult()], contact_configured: true });
    await act(async () => {
      await slow.promise;
    });
    expect(screen.queryByText("10 Quillgate Street")).toBeNull();
    expect(screen.queryByText(/No match found on OpenStreetMap/)).toBeNull();
  });

  it("can omit the Find on map button", () => {
    renderWithToast(<Harness showFindButton={false} />);
    expect(screen.queryByRole("button", { name: "Find on map" })).toBeNull();
  });

  it("surfaces no-match feedback from typeahead when Find on map is hidden", async () => {
    mockSearch.mockResolvedValue({ results: [], contact_configured: true });
    renderWithToast(<Harness showFindButton={false} />);
    fireEvent.change(screen.getByLabelText("Venue name or address"), {
      target: { value: "Nowhere Hall" },
    });
    expect(await screen.findByText(/No match found on OpenStreetMap/)).toBeTruthy();
  });

  it("surfaces lookup errors from typeahead when Find on map is hidden", async () => {
    mockSearch.mockRejectedValue(new Error("upstream unavailable"));
    renderWithToast(<Harness showFindButton={false} />);
    fireEvent.change(screen.getByLabelText("Venue name or address"), {
      target: { value: "Quillgate St" },
    });
    expect(await screen.findByText("Address lookup failed. Try again shortly.")).toBeTruthy();
  });

  it("shows the field hint below the row when Find on map is present", () => {
    renderWithToast(<Harness hint="Search a venue or street." />);
    expect(screen.getByText("Search a venue or street.")).toBeTruthy();
    expect(screen.getByLabelText("Venue name or address").getAttribute("aria-describedby")).toBe(
      "venue-hint",
    );
  });

  it("places suggestions above the field when there is more room above", async () => {
    mockSearch.mockResolvedValue({ results: [makeResult()], contact_configured: true });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      top: 480,
      bottom: 520,
      left: 40,
      right: 400,
      width: 360,
      height: 40,
      x: 40,
      y: 480,
      toJSON: () => ({}),
    } as DOMRect);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(280);
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(1024);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(560);

    renderWithToast(<Harness />);
    fireEvent.change(screen.getByLabelText("Venue name or address"), {
      target: { value: "Quillgate St" },
    });
    const list = await screen.findByRole("list", { name: "Venue suggestions" });
    expect(Number.parseFloat(list.style.top)).toBeLessThan(480);
  });

  it("falls back to the field box when no input is found inside the field wrapper", async () => {
    mockSearch.mockResolvedValue({ results: [makeResult()], contact_configured: true });
    const rect = {
      top: 100,
      bottom: 140,
      left: 40,
      right: 400,
      width: 360,
      height: 40,
      x: 40,
      y: 100,
      toJSON: () => ({}),
    } as DOMRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(rect);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(200);
    vi.spyOn(HTMLElement.prototype, "querySelector").mockReturnValue(null);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(768);

    renderWithToast(<Harness />);
    fireEvent.change(screen.getByLabelText("Venue name or address"), {
      target: { value: "Quillgate St" },
    });
    expect(await screen.findByRole("list", { name: "Venue suggestions" })).toBeTruthy();
  });

  it("closes suggestions when an ancestor scrolls the field off the screen", async () => {
    mockSearch.mockResolvedValue({ results: [makeResult()], contact_configured: true });
    renderWithToast(<Harness />);
    fireEvent.change(screen.getByLabelText("Venue name or address"), {
      target: { value: "Quillgate St" },
    });
    expect(await screen.findByText("10 Quillgate Street")).toBeTruthy();

    // The scroll takes the anchor off the screen: a scroll that leaves it there only moves the panel along with it.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ top: -500, bottom: -460, left: 0, right: 10, width: 10, height: 40, x: 0, y: -500, toJSON() {} } as DOMRect);
    const scrollEvent = new Event("scroll", { bubbles: true });
    Object.defineProperty(scrollEvent, "target", { value: document.body });
    act(() => {
      window.dispatchEvent(scrollEvent);
    });
    expect(screen.queryByRole("list", { name: "Venue suggestions" })).toBeNull();
  });
});
