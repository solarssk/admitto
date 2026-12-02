// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreateEventModal } from "../../src/events/CreateEventModal.js";
import { deferred, isOff } from "../test-utils.js";
import * as eventDates from "../../src/utils/event-dates.js";

vi.mock("../../src/api/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/api/client.js")>();
  return {
    ...actual,
    createEvent: vi.fn(),
    searchGeocoding: vi.fn(),
    fetchTimezoneForCoordinates: vi.fn(),
  };
});

import { createEvent, fetchTimezoneForCoordinates, searchGeocoding } from "../../src/api/client.js";
import { ApiError } from "../../src/api/client.js";

const mockCreateEvent = vi.mocked(createEvent);
const mockSearchGeocoding = vi.mocked(searchGeocoding);
const mockTimezoneForPin = vi.mocked(fetchTimezoneForCoordinates);

afterEach(cleanup);

function pickEventDate(iso: string) {
  fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
  fireEvent.click(screen.getByRole("gridcell", { name: iso }));
}

describe("CreateEventModal", () => {
  beforeEach(() => {
    mockCreateEvent.mockReset();
    mockSearchGeocoding.mockReset();
    mockSearchGeocoding.mockResolvedValue({ results: [], contact_configured: true });
    mockTimezoneForPin.mockReset();
    mockTimezoneForPin.mockResolvedValue({ timezone: null });
    vi.spyOn(eventDates, "todayIsoDate").mockReturnValue("2026-09-01");
    vi.spyOn(eventDates, "formatCalendarMonth").mockReturnValue("September 2026");
    vi.spyOn(eventDates, "getWeekdayLabelsShort").mockReturnValue([
      "Mon",
      "Tue",
      "Wed",
      "Thu",
      "Fri",
      "Sat",
      "Sun",
    ]);
    vi.spyOn(eventDates, "formatIsoCalendarDate").mockImplementation((value) => value);
  });

  it("sends no slug: the server makes it, so it never comes from the title", async () => {
    mockCreateEvent.mockResolvedValueOnce({
      id: "evt-1",
      title: "Autumn Summit 2026",
      slug: "mfrggzdfmztwq2lknnwg23tpoa",
      date: "2026-09-29",
      timezone: "Europe/Warsaw",
      location: null,
      organization_id: "org-1",
      archived_at: null,
    });
    render(<CreateEventModal open onClose={() => {}} onCreated={() => {}} />);

    fireEvent.change(screen.getByLabelText(/Event title/), {
      target: { value: "Autumn Summit 2026" },
    });
    expect(screen.queryByLabelText(/Link name/)).toBeNull();
    pickEventDate("2026-09-29");
    fireEvent.click(screen.getByRole("button", { name: "Create event" }));

    await waitFor(() => expect(mockCreateEvent).toHaveBeenCalled());
    const body = mockCreateEvent.mock.calls[0]![0] as Record<string, unknown>;
    expect(body.title).toBe("Autumn Summit 2026");
    expect(body).not.toHaveProperty("slug");
  });

  it("keeps the standard space between its fields (the rule of the dialog's field class, not of the attendee grid)", () => {
    // jsdom loads no stylesheets, so the two files that style the fields are put on the page by hand.
    const style = document.createElement("style");
    style.textContent = ["../../src/attendees/add-attendee-modal.css", "../../src/attendees/attendee-fields-grid.css"]
      .map((file) => readFileSync(new URL(file, import.meta.url), "utf8"))
      .join("\n");
    document.head.appendChild(style);
    try {
      render(<CreateEventModal open onClose={() => {}} onCreated={() => {}} />);
      const fields = screen.getByLabelText(/Event title/).closest(".add-attendee-modal__fields");
      expect(fields).not.toBeNull();
      const computed = getComputedStyle(fields as Element);
      expect(computed.display).toBe("flex");
      expect(computed.flexDirection).toBe("column");
      expect(computed.gap).toBe("var(--space-4)");
    } finally {
      style.remove();
    }
  });

  it("keeps Create enabled for a non-ASCII title", async () => {
    mockCreateEvent.mockResolvedValueOnce({
      id: "evt-cyr",
      title: "Осенний саммит",
      slug: "mfrggzdfmztwq2lknnwg23tpoa",
      date: "2026-09-29",
      timezone: "Europe/Warsaw",
      location: null,
      organization_id: "org-1",
      archived_at: null,
    });
    render(<CreateEventModal open onClose={() => {}} onCreated={() => {}} />);

    fireEvent.change(screen.getByLabelText(/Event title/), {
      target: { value: "Осенний саммит" },
    });
    pickEventDate("2026-09-29");

    expect((screen.getByRole("button", { name: "Create event" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    fireEvent.click(screen.getByRole("button", { name: "Create event" }));

    await waitFor(() => expect(mockCreateEvent).toHaveBeenCalled());
    const body = mockCreateEvent.mock.calls[0]![0] as Record<string, unknown>;
    expect(body.title).toBe("Осенний саммит");
    expect(body).not.toHaveProperty("slug");
  });

  it("shows operator-safe create failure", async () => {
    mockCreateEvent.mockRejectedValueOnce(new ApiError(500, "secret_internal"));
    render(<CreateEventModal open onClose={() => {}} onCreated={() => {}} />);
    fireEvent.change(screen.getByLabelText(/Event title/), { target: { value: "Test Event" } });
    pickEventDate("2026-09-29");
    fireEvent.click(screen.getByRole("button", { name: "Create event" }));
    await waitFor(() => {
      expect(screen.getByText(/Failed to create event/)).toBeTruthy();
    });
    expect(screen.queryByText("secret_internal")).toBeNull();
  });

  it("mentions Optional only once on the location field", () => {
    render(<CreateEventModal open onClose={() => {}} onCreated={() => {}} />);
    expect(screen.getByText("Add a title and date.")).toBeTruthy();
    expect(screen.getByLabelText("Location (optional)")).toBeTruthy();
    expect(screen.queryByText(/Location is optional/i)).toBeNull();
    expect(screen.queryByRole("button", { name: "Find on map" })).toBeNull();
  });

  it("submits the event hours range when both fields are set", async () => {
    mockCreateEvent.mockResolvedValueOnce({ id: "evt-1" } as never);
    render(<CreateEventModal open onClose={() => {}} onCreated={() => {}} />);
    fireEvent.change(screen.getByLabelText(/Event title/), { target: { value: "Test Event" } });
    pickEventDate("2026-09-29");
    fireEvent.change(screen.getByLabelText("Event hours (start)"), {
      target: { value: "18:00" },
    });
    fireEvent.blur(screen.getByLabelText("Event hours (start)"));
    fireEvent.change(screen.getByLabelText("Event hours (end)"), {
      target: { value: "22:00" },
    });
    fireEvent.blur(screen.getByLabelText("Event hours (end)"));
    fireEvent.click(screen.getByRole("button", { name: "Create event" }));

    await waitFor(() => {
      expect(mockCreateEvent).toHaveBeenCalledWith(
        expect.objectContaining({ event_hours_start: "18:00", event_hours_end: "22:00" }),
      );
    });
  });

  it("does not create an event while a manually entered time is invalid", () => {
    render(<CreateEventModal open onClose={() => {}} onCreated={() => {}} />);
    fireEvent.change(screen.getByLabelText(/Event title/), { target: { value: "Test Event" } });
    pickEventDate("2026-09-29");
    const startTime = screen.getByLabelText("Event hours (start)");
    fireEvent.change(startTime, { target: { value: "6" } });
    fireEvent.blur(startTime);

    const createButton = screen.getByRole("button", { name: "Create event" }) as HTMLButtonElement;
    expect(createButton.disabled).toBe(true);
    fireEvent.click(createButton);
    expect(mockCreateEvent).not.toHaveBeenCalled();
  });

  it("does not create an event while the end time is invalid", () => {
    render(<CreateEventModal open onClose={() => {}} onCreated={() => {}} />);
    fireEvent.change(screen.getByLabelText(/Event title/), { target: { value: "Test Event" } });
    pickEventDate("2026-09-29");
    const endTime = screen.getByLabelText("Event hours (end)");
    fireEvent.change(endTime, { target: { value: "6" } });
    fireEvent.blur(endTime);

    expect((screen.getByRole("button", { name: "Create event" }) as HTMLButtonElement).disabled).toBe(true);
    expect(mockCreateEvent).not.toHaveBeenCalled();
  });

  it("keeps the event-hours hint with its paired controls", () => {
    render(<CreateEventModal open onClose={() => {}} onCreated={() => {}} />);

    expect(
      screen.getByText("Optional. Shown on tickets and wallet passes as a time range.").closest(".add-attendee-modal__time-range"),
    ).not.toBeNull();
  });

  it("submits the timezone chosen from the picker rather than the browser default", async () => {
    mockCreateEvent.mockResolvedValueOnce({ id: "evt-1" } as never);
    render(<CreateEventModal open onClose={() => {}} onCreated={() => {}} />);
    fireEvent.change(screen.getByLabelText(/Event title/), { target: { value: "Tokyo Event" } });
    // Do not use pickEventDate here: it deliberately restores focus asynchronously, which is
    // irrelevant to this picker-flow assertion and would close a just-opened listbox in jsdom.
    const dateInput = screen.getByLabelText(/Event date/);
    fireEvent.change(dateInput, { target: { value: "2026-09-29" } });
    fireEvent.blur(dateInput);

    fireEvent.click(screen.getByLabelText("Event timezone *"));
    fireEvent.change(screen.getByLabelText("Search timezones"), { target: { value: "tokyo" } });
    const tokyo = await screen.findByRole("option", { name: /Asia\/Tokyo/ });
    fireEvent.click(tokyo);
    await waitFor(() => {
      expect(screen.getByLabelText("Event timezone *").textContent).toContain("Asia/Tokyo");
    });

    fireEvent.click(screen.getByRole("button", { name: "Create event" }));
    await waitFor(() => {
      expect(mockCreateEvent).toHaveBeenCalledWith(
        expect.objectContaining({ timezone: "Asia/Tokyo" }),
      );
    });
  });

  it("ignores close while submission is pending", async () => {
    let resolveCreate!: () => void;
    mockCreateEvent.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveCreate = () => resolve({
          id: "evt-1",
          title: "Test Event",
          slug: "test-event",
          date: "2026-09-29",
          timezone: "Europe/Warsaw",
          location: null,
          organization_id: "org-1",
          archived_at: null,
        });
      }),
    );
    const onClose = vi.fn();
    render(<CreateEventModal open onClose={onClose} onCreated={() => {}} />);
    fireEvent.change(screen.getByLabelText(/Event title/), { target: { value: "Test Event" } });
    pickEventDate("2026-09-29");
    fireEvent.click(screen.getByRole("button", { name: "Create event" }));

    expect(await screen.findByRole("button", { name: "Creating…" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    resolveCreate();
  });

  it("shows Create event busy on the button itself, with its focus, keeps Cancel and the fields off, and ignores a second press", async () => {
    const answer = deferred<Awaited<ReturnType<typeof createEvent>>>();
    mockCreateEvent.mockReturnValueOnce(answer.promise);
    render(<CreateEventModal open onClose={() => {}} onCreated={() => {}} />);
    fireEvent.change(screen.getByLabelText(/Event title/), { target: { value: "Test Event" } });
    pickEventDate("2026-09-29");
    const create = screen.getByRole("button", { name: "Create event" });
    create.focus();
    fireEvent.click(create);

    expect(create.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByRole("button", { name: "Creating…" })).toBe(create);
    expect(isOff(create)).toBe(true);
    expect(document.activeElement).toBe(create);
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText(/Event title/) as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(create);
    expect(mockCreateEvent).toHaveBeenCalledTimes(1);

    await act(async () =>
      answer.resolve({
        id: "evt-1",
        title: "Test Event",
        slug: "test-event",
        date: "2026-09-29",
        timezone: "Europe/Warsaw",
        location: null,
        organization_id: "org-1",
        archived_at: null,
      }),
    );
  });

  it("brings Create event back with its focus when the creation fails, and keeps what was typed", async () => {
    mockCreateEvent.mockRejectedValueOnce(new ApiError(500, "boom"));
    render(<CreateEventModal open onClose={() => {}} onCreated={() => {}} />);
    fireEvent.change(screen.getByLabelText(/Event title/), { target: { value: "Test Event" } });
    pickEventDate("2026-09-29");
    const create = screen.getByRole("button", { name: "Create event" });
    create.focus();
    fireEvent.click(create);

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(create.getAttribute("aria-busy")).toBeNull();
    expect(isOff(create)).toBe(false);
    expect(document.activeElement).toBe(create);
    expect((screen.getByLabelText(/Event title/) as HTMLInputElement).value).toBe("Test Event");
  });

  it("closes and resets when Escape is pressed while idle", () => {
    const onClose = vi.fn();
    render(<CreateEventModal open onClose={onClose} onCreated={() => {}} />);
    fireEvent.change(screen.getByLabelText(/Event title/), { target: { value: "Draft" } });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders nothing when closed", () => {
    const { container } = render(
      <CreateEventModal open={false} onClose={() => {}} onCreated={() => {}} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("keeps Create disabled until the required fields are filled", () => {
    render(<CreateEventModal open onClose={() => {}} onCreated={() => {}} />);
    const submit = screen.getByRole("button", { name: "Create event" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.click(submit);
    expect(mockCreateEvent).not.toHaveBeenCalled();
  });

  it("uses formatted_address as the venue name when a suggestion has no POI name", async () => {
    mockSearchGeocoding.mockResolvedValueOnce({
      results: [
        {
          formatted_address: "1 Example Square, Warsaw",
          latitude: 52.2297,
          longitude: 21.0122,
          provider: "nominatim",
        },
      ],
      contact_configured: true,
    });
    mockCreateEvent.mockResolvedValueOnce({
      id: "evt-1",
      title: "Test Event",
      slug: "test-event",
      date: "2026-09-29",
      timezone: "Europe/Warsaw",
      location: null,
      organization_id: "org-1",
      archived_at: null,
    });
    render(<CreateEventModal open onClose={() => {}} onCreated={() => {}} />);

    fireEvent.change(screen.getByLabelText(/Event title/), { target: { value: "Test Event" } });
    pickEventDate("2026-09-29");
    fireEvent.change(screen.getByLabelText("Location (optional)"), {
      target: { value: "Example Square" },
    });
    fireEvent.click(await screen.findByRole("button", { name: /1 Example Square/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create event" }));

    await waitFor(() => {
      expect(mockCreateEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          venue_name: "1 Example Square, Warsaw",
          formatted_address: "1 Example Square, Warsaw",
          latitude: 52.2297,
          longitude: 21.0122,
        }),
      );
    });
  });

  it("drops a selected suggestion's coordinates after manually editing the venue", async () => {
    const result = {
      name: "Convention Center",
      formatted_address: "1 Example Square, Warsaw",
      latitude: 52.2297,
      longitude: 21.0122,
      provider: "nominatim",
    };
    mockSearchGeocoding.mockResolvedValueOnce({ results: [result], contact_configured: true });
    mockCreateEvent.mockResolvedValueOnce({
      id: "evt-1",
      title: "Test Event",
      slug: "test-event",
      date: "2026-09-29",
      timezone: "Europe/Warsaw",
      location: null,
      organization_id: "org-1",
      archived_at: null,
    });
    render(<CreateEventModal open onClose={() => {}} onCreated={() => {}} />);

    fireEvent.change(screen.getByLabelText(/Event title/), { target: { value: "Test Event" } });
    pickEventDate("2026-09-29");
    const venue = screen.getByLabelText("Location (optional)");
    fireEvent.change(venue, { target: { value: "Convention Center" } });
    fireEvent.click(await screen.findByRole("button", { name: /Convention Center/ }));

    fireEvent.change(venue, { target: { value: "Convention Center Annex" } });
    fireEvent.click(screen.getByRole("button", { name: "Create event" }));

    await waitFor(() => {
      expect(mockCreateEvent).toHaveBeenCalledWith({
        title: "Test Event",
        date: "2026-09-29",
        timezone: expect.any(String),
        venue_name: "Convention Center Annex",
        formatted_address: undefined,
        latitude: undefined,
        longitude: undefined,
        geocoding_provider: undefined,
      });
    });
  });

  describe("timezone from the venue's pin", () => {
    const vegas = {
      name: "Convention Center",
      formatted_address: "3150 Paradise Rd, Las Vegas",
      latitude: 36.1292,
      longitude: -115.1536,
      provider: "nominatim",
    };

    async function pickVenue() {
      mockSearchGeocoding.mockResolvedValueOnce({ results: [vegas], contact_configured: true });
      fireEvent.change(screen.getByLabelText("Location (optional)"), {
        target: { value: "Convention Center" },
      });
      fireEvent.click(await screen.findByRole("button", { name: /Convention Center/ }));
    }

    async function create() {
      mockCreateEvent.mockResolvedValueOnce({
        id: "evt-1",
        title: "Test Event",
        slug: "test-event",
        date: "2026-09-29",
        timezone: "America/Los_Angeles",
        location: null,
        organization_id: "org-1",
        archived_at: null,
      });
      fireEvent.change(screen.getByLabelText(/Event title/), { target: { value: "Test Event" } });
      pickEventDate("2026-09-29");
      fireEvent.click(screen.getByRole("button", { name: "Create event" }));
      await waitFor(() => expect(mockCreateEvent).toHaveBeenCalled());
      return mockCreateEvent.mock.calls[0]?.[0].timezone;
    }

    it("fills the timezone of the picked venue", async () => {
      mockTimezoneForPin.mockResolvedValue({ timezone: "America/Los_Angeles" });
      render(<CreateEventModal open onClose={() => {}} onCreated={() => {}} />);
      await pickVenue();
      await waitFor(() =>
        expect(screen.getByLabelText(/Event timezone/).textContent).toContain("America/Los_Angeles"),
      );
      expect(mockTimezoneForPin).toHaveBeenCalledWith(36.1292, -115.1536);
      expect(await create()).toBe("America/Los_Angeles");
    });

    it("never replaces a timezone the admin chose", async () => {
      let answer: (value: { timezone: string }) => void = () => {};
      mockTimezoneForPin.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      render(<CreateEventModal open onClose={() => {}} onCreated={() => {}} />);
      await pickVenue();
      fireEvent.click(screen.getByLabelText(/Event timezone/));
      fireEvent.change(screen.getByLabelText("Search timezones"), { target: { value: "tokyo" } });
      fireEvent.click(screen.getAllByRole("option")[0]!);
      await act(async () => answer({ timezone: "America/Los_Angeles" }));
      expect(await create()).toBe("Asia/Tokyo");
    });

    it("ignores a lookup that answers after the venue was retyped", async () => {
      let answer: (value: { timezone: string }) => void = () => {};
      mockTimezoneForPin.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      render(<CreateEventModal open onClose={() => {}} onCreated={() => {}} />);
      const before = screen.getByLabelText(/Event timezone/).textContent;
      await pickVenue();
      fireEvent.change(screen.getByLabelText("Location (optional)"), { target: { value: "Elsewhere" } });
      await act(async () => answer({ timezone: "America/Los_Angeles" }));
      expect(screen.getByLabelText(/Event timezone/).textContent).toBe(before);
    });

    it("ignores a lookup that answers after Create was pressed", async () => {
      let answer: (value: { timezone: string }) => void = () => {};
      mockTimezoneForPin.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      mockCreateEvent.mockReturnValue(new Promise(() => {}));
      render(<CreateEventModal open onClose={() => {}} onCreated={() => {}} />);
      await pickVenue();
      const before = screen.getByLabelText(/Event timezone/).textContent;
      fireEvent.change(screen.getByLabelText(/Event title/), { target: { value: "Test Event" } });
      pickEventDate("2026-09-29");
      fireEvent.click(screen.getByRole("button", { name: "Create event" }));
      await waitFor(() => expect(mockCreateEvent).toHaveBeenCalled());
      await act(async () => answer({ timezone: "America/Los_Angeles" }));
      expect(screen.getByLabelText(/Event timezone/).textContent).toBe(before);
    });

    it("keeps the timezone when the lookup fails or finds nothing", async () => {
      mockTimezoneForPin.mockRejectedValue(new Error("offline"));
      render(<CreateEventModal open onClose={() => {}} onCreated={() => {}} />);
      const before = screen.getByLabelText(/Event timezone/).textContent;
      await pickVenue();
      await waitFor(() => expect(mockTimezoneForPin).toHaveBeenCalled());
      expect(screen.getByLabelText(/Event timezone/).textContent).toBe(before);
    });
  });
});
