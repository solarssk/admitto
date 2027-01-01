// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { ToastProvider } from "@admitto/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router";
import { EventOverviewPage } from "../../src/pages/EventOverviewPage.js";
import type {
  EventContactDto,
  EventOverviewDto,
  EventRecentActivityEntry,
  EventResourceDto,
  RegistrationCountsDto,
} from "../../src/api/types.js";
import type { StreamCheckinEvent } from "../../src/hooks/useEventStream.js";
import {
  advanceTimers,
  connectionStateValue,
  deferred,
  hangUntilAborted,
  isOff,
  makeTicketType,
  renderWithToast,
} from "../test-utils.js";
import { LOAD_TIMEOUT_MESSAGE, SLOW_NOTICE_TEXT } from "../../src/utils/loading-timing.js";
import { formatEventCalendarDate } from "../../src/utils/event-dates.js";
import { setPreferredLocale } from "../../src/utils/locale-store.js";

const fetchEventOverview = vi.fn();
const fetchTicketTypes = vi.fn();
const fetchRegistrationCounts = vi.fn();
const reportApiError = vi.fn();

let streamHandler: ((event: StreamCheckinEvent) => void) | null = null;
let activityChangedHandler: (() => void) | null = null;
// The event id the page last subscribed to the live stream with (undefined = it did not subscribe).
let streamEventId: string | undefined;
// Lets a test simulate the SSE handshake not having completed yet (#C) — defaults to true so
// every other test keeps its original "always connected" behavior.
let mockStreamConnected = true;
// Per-test knobs for the archived-event tests: fields merged over the mocked outlet event, the
// layout's refreshEvent(), and the signed-in role assignments.
let mockEventOverrides: Record<string, unknown> = {};
const mockRefreshEvent = vi.fn();
let mockAssignments: Array<{ role: string; scope_type: string; scope_id: string | null }> = [];

vi.mock("../../src/hooks/useEventStream.js", () => ({
  useEventStream: (
    eventId: string | undefined,
    onCheckin: (event: StreamCheckinEvent) => void,
    onActivityChanged?: () => void,
  ) => {
    streamEventId = eventId;
    streamHandler = onCheckin;
    activityChangedHandler = onActivityChanged ?? null;
    return { connected: mockStreamConnected, status: mockStreamConnected ? "connected" : "connecting" };
  },
}));

vi.mock("../../src/connection/ConnectionStateProvider.js", () => ({
  useConnectionState: () => connectionStateValue("connected", reportApiError),
}));

vi.mock("../../src/auth/AuthProvider.js", () => ({
  useAuth: () => ({ assignments: mockAssignments }),
}));

vi.mock("react-router", async () => {
  const actual = await vi.importActual<typeof import("react-router")>("react-router");
  return {
    ...actual,
    useOutletContext: () => ({
      event: {
        id: "evt-1",
        title: "Demo Event",
        slug: "demo",
        date: "2026-07-01T18:00:00.000Z",
        timezone: "UTC",
        location: "Hall A",
        capacity: 100,
        archived_at: null,
        organization_id: "org-1",
        attendee_count: 50,
        ...mockEventOverrides,
      },
      refreshEvent: mockRefreshEvent,
    }),
  };
});

vi.mock("../../src/api/client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/api/client.js")>()),
  fetchEventOverview: (...args: unknown[]) => fetchEventOverview(...args),
  fetchTicketTypes: (...args: unknown[]) => fetchTicketTypes(...args),
  fetchRegistrationCounts: (...args: unknown[]) => fetchRegistrationCounts(...args),
  patchEventNote: vi.fn(),
  createEventContact: vi.fn(),
  updateEventContact: vi.fn(),
  deleteEventContact: vi.fn(),
  createEventResource: vi.fn(),
  updateEventResource: vi.fn(),
  deleteEventResource: vi.fn(),
}));

import {
  ApiError,
  patchEventNote,
  createEventContact,
  updateEventContact,
  createEventResource,
  updateEventResource,
} from "../../src/api/client.js";

const mockPatchEventNote = vi.mocked(patchEventNote);
const mockCreateEventContact = vi.mocked(createEventContact);
const mockUpdateEventContact = vi.mocked(updateEventContact);
const mockCreateEventResource = vi.mocked(createEventResource);
const mockUpdateEventResource = vi.mocked(updateEventResource);

const overviewFixture = (
  admitted = 5,
  overrides: Partial<EventOverviewDto> = {},
): EventOverviewDto => ({
  event: {
    id: "evt-1",
    title: "Demo Event",
    slug: "demo",
    date: "2026-07-01T18:00:00.000Z",
    timezone: "UTC",
    location: "Hall A",
    capacity: 100,
    archived_at: null,
    organization_id: "org-1",
    pinned_note: null,
  },
  attendee_count: 50,
  seats_in_use: 50,
  admitted_count: admitted,
  companions_admitted: 0,
  email_sent: 40,
  email_failed: 0,
  email_bounced: 0,
  email_queued: 0,
  requirements_count: 0,
  checkin_staff_count: 1,
  attendees_with_ticket: 50,
  last_check_in_at: null,
  busiest_hour: null,
  wallet_installed: null,
  recent_activity: [],
  contacts: [],
  resources: [],
  ...overrides,
});

const liveEvent: StreamCheckinEvent = {
  type: "checkin",
  attendeeId: "att-9",
  attendeeName: "Sam Guest",
  ticketType: null,
  admittedAt: "2026-06-01T11:00:00.000Z",
  operatorId: null,
  deviceLabel: null,
};

function pageTree() {
  return (
    <MemoryRouter initialEntries={["/admin/events/evt-1/overview"]}>
      <Routes>
        <Route path="/admin/events/:eventId/overview" element={<EventOverviewPage />} />
      </Routes>
    </MemoryRouter>
  );
}

function renderPage() {
  return renderWithToast(pageTree());
}

/** The archived-event notice (the Setup checklist has its own, unrelated .at-notice below it). */
function archivedNotice(): HTMLElement {
  return screen.getByText(/This event is archived/).closest(".at-notice") as HTMLElement;
}

/** The 4 KPI tiles - scope queries here since some plain numbers/labels also appear elsewhere on
 * the page (e.g. the Failed delivery count vs. the Setup checklist). */
function statsRow(): HTMLElement {
  return document.querySelector(".overview-stats") as HTMLElement;
}

/** Setup checklist card - labels like "Tickets sent" also appear on the KPI row. */
function checklistCard(): HTMLElement {
  const title = Array.from(document.querySelectorAll(".at-card__title")).find(
    (el) => el.textContent === "Setup checklist",
  );
  const card = title?.closest(".at-card");
  if (!card) throw new Error("Setup checklist card not found");
  return card as HTMLElement;
}

/** The Check-in progress card's checked-in figure now owns the admitted count display (the
 * top KPI row's old "Checked in" tile was removed in favor of a Days-to-event tile, #E1) — this
 * still carries the optimistic SSE delta instantly, same as the removed tile used to. */
function admittedLegendValue(): string {
  return document.querySelector(".overview-checkin__count")?.textContent ?? "";
}

/** Resolves once the page has its answer. The placeholder draws the real card and section titles, so finding a title is no
 * proof that the data is there. */
async function loadedPage(): Promise<void> {
  await waitFor(() => expect(document.querySelector(".overview-skeleton")).toBeNull());
  expect(screen.getByRole("region", { name: "Event overview" })).toBeTruthy();
}

/** A section of the Notes & contacts card, once the page is loaded. */
async function notesSection(label: string): Promise<HTMLElement> {
  await loadedPage();
  return screen.getByText(label).closest(".overview-notes-section") as HTMLElement;
}

beforeEach(() => {
  // Unless a test gives it numbers, the numbers of the guest requests cannot be read, as for an event that does not use registration.
  fetchRegistrationCounts.mockReset();
  fetchRegistrationCounts.mockRejectedValue(new Error("The numbers of the requests are not part of this test."));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  streamHandler = null;
  activityChangedHandler = null;
  mockStreamConnected = true;
  mockEventOverrides = {};
  mockAssignments = [];
});

describe("EventOverviewPage live stats", () => {
  beforeEach(() => {
    fetchEventOverview.mockReset();
    fetchTicketTypes.mockReset();
    fetchTicketTypes.mockResolvedValue([]);
  });

  it("refetches admitted count after a new SSE check-in", async () => {
    fetchEventOverview
      .mockResolvedValueOnce(overviewFixture(5))
      .mockResolvedValue(overviewFixture(6));

    renderPage();

    await waitFor(() => {
      expect(admittedLegendValue()).toBe("5");
    });

    act(() => {
      streamHandler?.(liveEvent);
    });

    await waitFor(() => {
      expect(admittedLegendValue()).toBe("6");
    });

    await waitFor(
      () => {
        expect(fetchEventOverview).toHaveBeenCalledTimes(2);
        expect(admittedLegendValue()).toBe("6");
      },
      { timeout: 5000 },
    );
  });

  it("clears optimistic delta when the periodic overview refresh succeeds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fetchEventOverview.mockResolvedValue(overviewFixture(5));

      renderPage();

      await waitFor(() => {
        expect(admittedLegendValue()).toBe("5");
      });

      act(() => {
        streamHandler?.(liveEvent);
      });

      await waitFor(() => {
        expect(admittedLegendValue()).toBe("6");
      });

      fetchEventOverview.mockResolvedValue(overviewFixture(6));

      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });

      await waitFor(() => {
        expect(admittedLegendValue()).toBe("6");
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves recent admit dedup across reconcile refresh (TTL prune, not full clear)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fetchEventOverview.mockResolvedValue(overviewFixture(5));

      renderPage();

      await waitFor(() => {
        expect(admittedLegendValue()).toBe("5");
      });

      act(() => {
        streamHandler?.(liveEvent);
      });

      await waitFor(() => {
        expect(admittedLegendValue()).toBe("6");
      });

      fetchEventOverview.mockResolvedValue(overviewFixture(6));

      // Reconcile at 3s is within the 5s admit-dedup TTL; absorbServerOverview prunes stale keys only.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });

      await waitFor(() => {
        expect(admittedLegendValue()).toBe("6");
        expect(fetchEventOverview).toHaveBeenCalledTimes(2);
      });

      act(() => {
        streamHandler?.(liveEvent);
      });

      expect(admittedLegendValue()).toBe("6");
    } finally {
      vi.useRealTimers();
    }
  });

  it("deduplicates repeated SSE for the same admit", async () => {
    fetchEventOverview
      .mockResolvedValueOnce(overviewFixture(5))
      .mockResolvedValue(overviewFixture(6));

    renderPage();

    await waitFor(() => {
      expect(admittedLegendValue()).toBe("5");
    });

    act(() => {
      streamHandler?.(liveEvent);
      streamHandler?.(liveEvent);
    });

    await waitFor(() => {
      expect(admittedLegendValue()).toBe("6");
    });

    await waitFor(
      () => {
        expect(fetchEventOverview).toHaveBeenCalledTimes(2);
      },
      { timeout: 5000 },
    );
  });

  it("does not schedule extra refetches for replayed SSE events", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(6));

    renderPage();

    await waitFor(() => {
      expect(admittedLegendValue()).toBe("6");
    });

    const callsAfterLoad = fetchEventOverview.mock.calls.length;

    act(() => {
      streamHandler?.(liveEvent);
      streamHandler?.(liveEvent);
    });

    await waitFor(
      () => {
        expect(fetchEventOverview.mock.calls).toHaveLength(callsAfterLoad + 1);
      },
      { timeout: 5000 },
    );
    expect(admittedLegendValue()).toBe("6");
  });

  it("resolves a live check-in's ticket_type key to the catalog's current label instead of the key (batch 04 / #351), in the Recent activity feed", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(5));
    fetchTicketTypes.mockResolvedValue([makeTicketType("vip", "VIP Guest")]);

    renderPage();

    await waitFor(() => {
      expect(admittedLegendValue()).toBe("5");
    });

    act(() => {
      streamHandler?.({ ...liveEvent, attendeeName: "Vip Guest", ticketType: "vip" });
    });

    await waitFor(() => {
      expect(screen.getByText("Vip Guest")).toBeTruthy();
      expect(screen.getByText("VIP Guest")).toBeTruthy();
    });
    expect(screen.queryByText("vip")).toBeNull();
  });

  it("still shows an orphaned/unmatched ticket_type key in the live feed rather than hiding it (fail-open)", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(5));
    fetchTicketTypes.mockResolvedValue([makeTicketType("vip", "VIP Guest")]);

    renderPage();

    await waitFor(() => {
      expect(admittedLegendValue()).toBe("5");
    });

    act(() => {
      streamHandler?.({ ...liveEvent, attendeeName: "Orphan Guest", ticketType: "staff_2" });
    });

    await waitFor(() => {
      expect(screen.getByText("Orphan Guest")).toBeTruthy();
      expect(screen.getByText("staff_2")).toBeTruthy();
    });
  });
});

describe("EventOverviewPage redesign (#344-#350, #373, #374)", () => {
  beforeEach(() => {
    fetchEventOverview.mockReset();
    fetchTicketTypes.mockReset();
    fetchTicketTypes.mockResolvedValue([]);
  });

  it("uses PageHeader title Overview with a page subtitle instead of duplicating the event name from the sidebar", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(5));

    renderPage();

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Overview", level: 1 })).toBeTruthy();
    });
    expect(
      screen.getByText("Track attendance, check-in progress, and setup status for this event."),
    ).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Demo Event" })).toBeNull();
  });

  it("shows a grey placeholder for the Attendees KPI instead of the raw (revoked-inclusive) events-picker count (#374)", async () => {
    let resolveOverview!: (value: EventOverviewDto) => void;
    fetchEventOverview.mockReturnValue(
      new Promise<EventOverviewDto>((resolve) => {
        resolveOverview = resolve;
      }),
    );

    renderPage();

    // event.attendee_count from useOutletContext is 50 (picker total); the real overview total
    // below is different (48, active-only) - the tile must never show either raw number pre-load.
    // Every count tile shows a grey bar pre-load.
    await waitFor(() => {
      expect(statsRow().querySelectorAll(".at-skeleton")).toHaveLength(3);
    });
    // Scoped to the Attendees tile specifically, not a page-wide text search - the Event
    // countdown tile's own value is a real, unrelated day count (computed from the current
    // date vs. the fixture's fixed 2026-07-01 event date) that can coincidentally match "50"
    // on any date this suite happens to run, which isn't the leak this test guards against.
    const attendeesKpiWhileLoading = within(statsRow()).getByText("Attendees").parentElement;
    expect(within(attendeesKpiWhileLoading!).queryByText("50")).toBeNull();

    await act(async () => {
      resolveOverview(overviewFixture(5, { attendee_count: 48 }));
    });

    await waitFor(() => {
      const attendeesKpi = within(statsRow()).getByText("Attendees").parentElement;
      expect(attendeesKpi).not.toBeNull();
      expect(within(attendeesKpi!).getByText("48")).toBeTruthy();
    });
  });

  it("never claims a tile/section is confirmed-empty during the no-flash grace window of the very first load (Sonar/PO review)", () => {
    // Regression test: every one of these must gate on the raw loading flag, not the delayed
    // showLoading flag alone — otherwise the pre-delay window (real fetch in flight,
    // currentOverview still null) falls straight through to a "confirmed" state: the KPI dash,
    // the cards' "Unavailable", or the notes/contacts/links sections' empty-state add-CTAs.
    // Checked synchronously right after render (no await) — currentOverview is null on the very
    // first render already, so there is nothing to wait for, and waiting would itself risk
    // crossing the 200ms grace window this test exists to probe.
    fetchEventOverview.mockImplementationOnce(() => new Promise(() => {}));
    renderPage();

    expect(within(statsRow()).queryAllByText("-")).toHaveLength(0);
    expect(screen.queryAllByText("Unavailable")).toHaveLength(0);
    expect(screen.queryByText("Add a pinned note for staff")).toBeNull();
    expect(screen.queryByText("Add a key contact")).toBeNull();
    expect(screen.queryByText("Add a link or file")).toBeNull();
  });

  it("replaces the page with an error and a Retry when the initial stats request fails, instead of dashes that pass for none", async () => {
    fetchEventOverview.mockRejectedValueOnce(new Error("network unavailable"));
    renderPage();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Could not load the overview");
    expect(alert.textContent).toContain("Could not load event stats.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(document.querySelector(".overview-stats")).toBeNull();
    expect(screen.queryByText("Add a pinned note for staff")).toBeNull();
    expect(screen.queryByTestId("at-toast")).toBeNull();
  });

  it("replaces the duplicate-date Event date tile with a Failed delivery tile and labels the KPI row per the mockup (#350)", async () => {
    fetchEventOverview.mockResolvedValue(
      overviewFixture(5, { email_failed: 2, email_bounced: 1 }),
    );

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Attendees")).toBeTruthy();
    });
    expect(within(statsRow()).getByText("Tickets sent")).toBeTruthy();
    expect(within(statsRow()).getByText("Failed delivery")).toBeTruthy();
    expect(within(statsRow()).getByText("3")).toBeTruthy();
    expect(screen.queryByText("Event date")).toBeNull();
  });

  it("counts Tickets sent as distinct attendees with a delivered ticket, not total delivered emails", async () => {
    // email_sent counts every delivered mail (resends, reminders), so it can exceed attendee_count.
    fetchEventOverview.mockResolvedValue(
      overviewFixture(5, { attendee_count: 411, email_sent: 1086, attendees_with_ticket: 380 }),
    );

    renderPage();

    await waitFor(() => {
      expect(within(statsRow()).getByText("380")).toBeTruthy();
    });
    expect(within(statsRow()).queryByText("1086")).toBeNull();
    expect(within(statsRow()).getByText("Tickets sent").parentElement?.textContent).toContain("380");
  });

  it("renders the 4 KPI tiles with the bespoke icon-square-left layout, not the generic Stat's icon-circle-top-right (D)", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(5));

    renderPage();

    await waitFor(() => {
      expect(within(statsRow()).getByText("Attendees")).toBeTruthy();
    });
    expect(statsRow().querySelectorAll(".stat-tile")).toHaveLength(4);
    expect(statsRow().querySelectorAll(".stat-tile__icon")).toHaveLength(4);
    // @admitto/ui's generic Stat component (icon-circle-top-right layout) this once diverged
    // from has since been removed entirely (see #590) - .at-stat can no longer render anywhere.
    expect(statsRow().querySelector(".at-stat")).toBeNull();
  });

  it("replaces the Checked in KPI tile with an Event countdown tile in the 3rd position, reusing the existing countdown util (#E1)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      // Fixture event date is 2026-07-01T18:00:00Z (UTC); 5 calendar days after this faked "now"
      // (also UTC) - computeLabel() returns "In 5 days" for that gap.
      vi.setSystemTime(new Date("2026-06-26T10:00:00.000Z"));
      fetchEventOverview.mockResolvedValue(overviewFixture(5));

      renderPage();

      await waitFor(() => {
        expect(within(statsRow()).getByText("Attendees")).toBeTruthy();
      });

      const labels = Array.from(statsRow().querySelectorAll(".stat-tile__label")).map(
        (el) => el.textContent,
      );
      expect(labels).toEqual(["Attendees", "Tickets sent", "Event countdown", "Failed delivery"]);
      expect(within(statsRow()).queryByText("Checked in")).toBeNull();
      expect(within(statsRow()).getByText("In 5 days")).toBeTruthy();
      // No sub-line (round 5, item A) - the calendar date is only shown in the page header now.
      expect(
        within(statsRow()).queryByText(formatEventCalendarDate("2026-07-01T18:00:00.000Z")),
      ).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a short '3 days ago' under 'Event ended', not 'Days to event', for an event that ended within the past week", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      // 3 calendar days after the fixture's 2026-07-01 event date - still inside the +-7 day
      // window, so the value is a short phrase rather than a bare number.
      vi.setSystemTime(new Date("2026-07-04T10:00:00.000Z"));
      fetchEventOverview.mockResolvedValue(overviewFixture(5));

      renderPage();

      await waitFor(() => {
        expect(within(statsRow()).getByText("Attendees")).toBeTruthy();
      });

      expect(within(statsRow()).getByText("3 days ago")).toBeTruthy();
      expect(within(statsRow()).getByText("Event ended")).toBeTruthy();
      expect(within(statsRow()).queryByText("Event countdown")).toBeNull();
      expect(within(statsRow()).queryByText("Days to event")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a raw day count under the 'Days to event' label for events more than a week out", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      // 30 calendar days before the fixture's 2026-07-01 event date - computeLabel() itself would
      // fall back to the plain calendar date here, which is wrong for this numeric KPI tile (and
      // would just repeat the date already shown in the page header).
      vi.setSystemTime(new Date("2026-06-01T10:00:00.000Z"));
      fetchEventOverview.mockResolvedValue(overviewFixture(5));

      renderPage();

      await waitFor(() => {
        expect(within(statsRow()).getByText("Attendees")).toBeTruthy();
      });

      expect(within(statsRow()).getByText("30")).toBeTruthy();
      // Still upcoming, so the label stays "Days to event" (only the far-past case swaps it) and
      // there's no "days to go" sub-line anymore - direction reads from the label alone.
      expect(within(statsRow()).getByText("Days to event")).toBeTruthy();
      expect(within(statsRow()).queryByText("days to go")).toBeNull();
      expect(
        within(statsRow()).queryByText(formatEventCalendarDate("2026-07-01T18:00:00.000Z")),
      ).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("switches the label to 'Days since event' for events more than a week in the past", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      // 30 calendar days after the fixture's 2026-07-01 event date.
      vi.setSystemTime(new Date("2026-07-31T10:00:00.000Z"));
      fetchEventOverview.mockResolvedValue(overviewFixture(5));

      renderPage();

      await waitFor(() => {
        expect(within(statsRow()).getByText("Attendees")).toBeTruthy();
      });

      expect(within(statsRow()).getByText("Days since event")).toBeTruthy();
      expect(within(statsRow()).getByText("30")).toBeTruthy();
      expect(within(statsRow()).queryByText("Days to event")).toBeNull();
      expect(within(statsRow()).queryByText("days ago")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("merges Needs attention + Event readiness into a single Setup checklist card (#348)", async () => {
    fetchEventOverview.mockResolvedValue(
      overviewFixture(5, {
        checkin_staff_count: 0,
        attendee_count: 0,
        attendees_with_ticket: 0,
        email_failed: 1,
      }),
    );

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Setup checklist")).toBeTruthy();
    });
    // The two old card titles are gone (a row's screen-reader status word may still say
    // "Needs attention", so check card titles, not any text on the page).
    const cardTitles = Array.from(document.querySelectorAll(".at-card__title")).map((el) => el.textContent);
    expect(cardTitles).not.toContain("Needs attention");
    expect(cardTitles).not.toContain("Event readiness");
    expect(screen.getByText("Email delivery")).toBeTruthy();
    // Each row now leads to the page that fixes it, so there is no separate footer link.
    expect(screen.queryByText("View full checklist in Event settings")).toBeNull();
  });

  it("shows completed checklist rows alongside the remaining setup checks", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(50));

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Setup checklist")).toBeTruthy();
    });
    const checklist = within(checklistCard());
    expect(checklist.getByText("Attendees imported")).toBeTruthy();
    expect(checklist.getByText("Tickets sent")).toBeTruthy();
    expect(checklist.getByText("Email delivery")).toBeTruthy();
    expect(checklist.getByText("Check-in staff")).toBeTruthy();
    expect(checklist.getByText("Event items")).toBeTruthy();
  });

  it("renders the Check-in progress card's ring percentage and glance stats", async () => {
    fetchEventOverview.mockResolvedValue(
      overviewFixture(25, {
        attendee_count: 50,
        last_check_in_at: "2026-07-01T10:00:00.000Z",
        busiest_hour: { hour: "13:00", count: 4 },
      }),
    );

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Check-in progress")).toBeTruthy();
    });
    expect(screen.getByText("50%")).toBeTruthy();
    expect(screen.getByText("Busiest hour")).toBeTruthy();
    expect(screen.getByText("13:00–14:00")).toBeTruthy();
  });

  it("shows an honest dash placeholder for Last check-in and Busiest hour with zero check-ins, not a fabricated value (#F1)", async () => {
    // last_check_in_at/busiest_hour both null is the default overviewFixture() shape - the
    // zero-check-ins case - so this also guards against a stale hardcoded demo fallback (the
    // mockup source had literal "2 min ago" / "13:00-14:00" strings) leaking into these tiles.
    fetchEventOverview.mockResolvedValue(overviewFixture(0));

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Check-in progress")).toBeTruthy();
    });
    const glanceTiles = document.querySelectorAll(".overview-glance__tile");
    expect(glanceTiles).toHaveLength(2);
    glanceTiles.forEach((tile) => {
      expect(within(tile as HTMLElement).getByText("-")).toBeTruthy();
    });
    expect(screen.queryByText("2 min ago")).toBeNull();
    expect(screen.queryByText("13:00–14:00")).toBeNull();
  });

  it("does not render a ticket-type breakdown on Check-in progress (that detail lives in Reports)", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(5));

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Check-in progress")).toBeTruthy();
    });
    expect(screen.queryByText("By ticket type")).toBeNull();
  });

  it("shows the checked-in count as the focal number, with the remainder as 'not yet arrived' while the event can still fill up", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.setSystemTime(new Date("2026-06-26T10:00:00.000Z"));
      fetchEventOverview.mockResolvedValue(overviewFixture(30, { attendee_count: 50 }));

      renderPage();

      await waitFor(() => expect(admittedLegendValue()).toBe("30"));
      expect(screen.getByText("checked in")).toBeTruthy();
      expect(screen.getByText("20 not yet arrived")).toBeTruthy();
      expect(screen.getByText("60%")).toBeTruthy();
      // The old legend repeated the same numbers; the total is already the Attendees tile.
      expect(screen.queryByText("Not yet")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    [1, "1 no-show"],
    [39, "39 no-shows"],
  ])("calls the %i attendee(s) who never arrived '%s' once the event is over", async (missing, expected) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.setSystemTime(new Date("2026-07-04T10:00:00.000Z"));
      fetchEventOverview.mockResolvedValue(overviewFixture(50 - missing, { attendee_count: 50 }));

      renderPage();

      expect(await screen.findByText(expected)).toBeTruthy();
      expect(screen.queryByText(/not yet arrived/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["before the end time on the event's day", { event_hours_end: "17:00" }, "2026-07-01T16:00:00.000Z", "20 not yet arrived"],
    ["after the end time on the event's day", { event_hours_end: "17:00" }, "2026-07-01T17:30:00.000Z", "20 no-shows"],
    ["an overnight event before it ends", { event_hours_start: "22:00", event_hours_end: "02:00" }, "2026-07-02T01:00:00.000Z", "20 not yet arrived"],
    ["an overnight event after it ends", { event_hours_start: "22:00", event_hours_end: "02:00" }, "2026-07-02T03:00:00.000Z", "20 no-shows"],
    ["an event without an end time, later the same day", {}, "2026-07-01T23:00:00.000Z", "20 not yet arrived"],
    ["an event without an end time, the next day", {}, "2026-07-02T00:30:00.000Z", "20 no-shows"],
  ])("decides not-yet-arrived versus no-shows from the event's end: %s", async (_label, hours, now, expected) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.setSystemTime(new Date(now));
      mockEventOverrides = hours;
      fetchEventOverview.mockResolvedValue(overviewFixture(30, { attendee_count: 50 }));

      renderPage();

      expect(await screen.findByText(expected)).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a Wallet passes installed tile with its share of attendees, in place of Busiest hour, when wallets are in use", async () => {
    fetchEventOverview.mockResolvedValue(
      overviewFixture(5, {
        attendee_count: 50,
        wallet_installed: 30,
        busiest_hour: { hour: "13:00", count: 4 },
        last_check_in_at: "2026-07-01T10:00:00.000Z",
      }),
    );

    renderPage();

    const tile = (await screen.findByText("Wallet passes installed")).closest(".overview-glance__tile") as HTMLElement;
    expect(tile.textContent).toContain("30");
    expect(tile.textContent).toContain("(60%)");
    expect(screen.queryByText("Busiest hour")).toBeNull();
    expect(screen.getByText("Last check-in")).toBeTruthy();
  });

  it("keeps Busiest hour and shows no wallet tile when wallets are not in use", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(5, { wallet_installed: null }));

    renderPage();

    await screen.findByText("Busiest hour");
    expect(screen.queryByText("Wallet passes installed")).toBeNull();
  });

  it("shows 0 installed (not a missing tile) when wallets are in use but nobody has installed a pass yet", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(5, { attendee_count: 50, wallet_installed: 0 }));

    renderPage();

    const tile = (await screen.findByText("Wallet passes installed")).closest(".overview-glance__tile") as HTMLElement;
    expect(tile.textContent).toContain("(0%)");
  });

  it("doesn't crash Check-in progress when wallet_installed is entirely absent from the response (stale apps/web dev process predating this field)", async () => {
    const staleOverview = overviewFixture(5);
    // apps/web has no watch mode: a dev server running an older build genuinely omits fields
    // added since, unlike the fixture default. If the page ever reads this field without a
    // fallback, `renderPage()` below fails instead of falling back to Busiest hour.
    delete (staleOverview as Partial<EventOverviewDto>).wallet_installed;
    fetchEventOverview.mockResolvedValue(staleOverview);

    renderPage();

    await screen.findByText("Busiest hour");
    expect(screen.queryByText("Wallet passes installed")).toBeNull();
  });

  describe("People on site (the companions let in with their guests)", () => {
    /** The tile's label and its whole text, once the page is loaded. */
    const peopleOnSiteTile = () => screen.queryByText("People on site")?.closest(".overview-glance__tile") as HTMLElement | null;

    it("is not there while no companion has been let in: the card looks as it always did", async () => {
      fetchEventOverview.mockResolvedValue(overviewFixture(5, { attendee_count: 50, companions_admitted: 0 }));

      renderPage();

      await screen.findByText("Last check-in");
      expect(screen.queryByText("People on site")).toBeNull();
      expect(document.querySelectorAll(".overview-glance__tile")).toHaveLength(2);
    });

    it("is not there either when the response does not carry the number at all (a stale apps/web dev process)", async () => {
      const stale = overviewFixture(5);
      delete (stale as Partial<EventOverviewDto>).companions_admitted;
      fetchEventOverview.mockResolvedValue(stale);

      renderPage();

      await screen.findByText("Last check-in");
      expect(screen.queryByText("People on site")).toBeNull();
    });

    it("adds the companions to the guests, and says how many of each, on a tile of its own", async () => {
      fetchEventOverview.mockResolvedValue(overviewFixture(5, { attendee_count: 50, companions_admitted: 2 }));

      renderPage();

      await screen.findByText("People on site");
      expect(peopleOnSiteTile()!.textContent).toBe("People on site7 (5 guests and 2 companions)");
      // The tile adds to the two facts under the figure; it does not replace either.
      expect(screen.getByText("Last check-in")).toBeTruthy();
      expect(screen.getByText("Busiest hour")).toBeTruthy();
      expect(peopleOnSiteTile()!.classList.contains("overview-glance__tile--wide")).toBe(true);
    });

    it("keeps the checked-in figure, the percentage and the arrivals still to come on the guests", async () => {
      fetchEventOverview.mockResolvedValue(overviewFixture(5, { attendee_count: 50, companions_admitted: 2 }));

      renderPage();

      await screen.findByText("People on site");
      expect(admittedLegendValue()).toBe("5");
      // 45 of the 50 guests are still to come (or never did), whatever the day: companions do not shrink it.
      expect(screen.getByText(/^45 (not yet arrived|no-shows)$/)).toBeTruthy();
      expect(document.querySelector(".overview-ring__pct")!.textContent).toBe("10%");
      expect(screen.getByRole("img", { name: "10% of attendees checked in" })).toBeTruthy();
    });

    it("says 'guest' and 'companion' for one of each", async () => {
      fetchEventOverview.mockResolvedValue(overviewFixture(1, { attendee_count: 50, companions_admitted: 1 }));

      renderPage();

      await screen.findByText("People on site");
      expect(peopleOnSiteTile()!.textContent).toBe("People on site2 (1 guest and 1 companion)");
    });

    it("counts the guests who just checked in, before the next read of the overview", async () => {
      fetchEventOverview.mockResolvedValue(overviewFixture(5, { attendee_count: 50, companions_admitted: 2 }));
      renderPage();
      await screen.findByText("People on site");

      act(() => streamHandler?.(liveEvent));

      await waitFor(() => expect(peopleOnSiteTile()!.textContent).toBe("People on site8 (6 guests and 2 companions)"));
    });
  });

  it("shows Setup checklist progress as 'N of M done' with an accessible progress bar, and no separate status notice", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(5));

    renderPage();

    const card = within(await screen.findByText("Setup checklist").then(() => checklistCard()));
    expect(card.getByText("4 of 4 done")).toBeTruthy();
    // A native <progress>: value and max carry the semantics, no ARIA attributes to keep in sync.
    const bar = card.getByRole("progressbar", { name: "Setup progress" }) as HTMLProgressElement;
    expect(bar.tagName).toBe("PROGRESS");
    expect(bar.value).toBe(4);
    expect(bar.max).toBe(4);
    expect(bar.className).toContain("overview-setup__bar--ok");
    // Status lives in the bar tone and each row's coloured icon, not in a second banner.
    expect(checklistCard().querySelector(".at-notice")).toBeNull();
  });

  it("flags what needs attention in the bar tone and the row icons, and lists problems before completed rows", async () => {
    fetchEventOverview.mockResolvedValue(
      overviewFixture(5, { attendee_count: 50, attendees_with_ticket: 10, email_failed: 2 }),
    );

    renderPage();

    const card = within(await screen.findByText("Setup checklist").then(() => checklistCard()));
    expect(card.getByText("2 of 4 done")).toBeTruthy();
    // A failed delivery outranks a partly-sent warning, which outranks completed rows.
    const labels = Array.from(checklistCard().querySelectorAll(".overview-check__body strong")).map((el) => el.textContent);
    expect(labels).toEqual(["Email delivery", "Tickets sent", "Attendees imported", "Check-in staff", "Event items"]);
    expect(card.getByRole("progressbar").className).toContain("overview-setup__bar--error");
    expect(card.getByText("Problem")).toBeTruthy();
    expect(card.getByText("Needs attention")).toBeTruthy();
  });

  it("uses an amber bar when a required check is not done but nothing has failed", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(5, { checkin_staff_count: 0 }));

    renderPage();

    const card = within(await screen.findByText("Setup checklist").then(() => checklistCard()));
    expect(card.getByText("3 of 4 done")).toBeTruthy();
    expect(card.getByRole("progressbar").className).toContain("overview-setup__bar--warn");
    expect(checklistCard().querySelector(".overview-check__icon--warn")).toBeTruthy();
  });

  it("links each Setup checklist row to the page that fixes it", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(5));

    renderPage();

    await screen.findByText("Setup checklist");
    const hrefs = Object.fromEntries(
      Array.from(checklistCard().querySelectorAll<HTMLAnchorElement>("a.overview-check")).map((a) => [
        a.querySelector("strong")?.textContent,
        a.getAttribute("href"),
      ]),
    );
    expect(hrefs).toEqual({
      "Attendees imported": "/admin/events/evt-1/attendees",
      "Tickets sent": "/admin/events/evt-1/communication",
      "Email delivery": "/admin/events/evt-1/communication",
      "Check-in staff": "/admin/users",
      "Event items": "/admin/events/evt-1/event-items",
    });
  });

  it("hydrates Recent activity from the initial overview fetch, not only from a live SSE event (#373)", async () => {
    const recentActivity: EventRecentActivityEntry[] = [
      {
        id: "checkin:hist-1",
        type: "checkin",
        tone: "ok",
        attendee_name: "Historic Guest",
        attendee_id: "att-hist-1",
        message: "checked in",
        occurred_at: new Date().toISOString(),
      },
      {
        id: "mail:hist-1",
        type: "mail_failed",
        tone: "error",
        attendee_name: "Failed Guest",
        attendee_id: "att-hist-2",
        message: "Ticket email failed for failed@example.com",
        occurred_at: new Date().toISOString(),
      },
    ];
    fetchEventOverview.mockResolvedValue(overviewFixture(5, { recent_activity: recentActivity }));

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Historic Guest")).toBeTruthy();
    });
    expect(screen.getByText("Failed Guest")).toBeTruthy();
    expect(screen.getByText(/Ticket email failed/)).toBeTruthy();
    // No SSE event was ever fired above - this proves the feed hydrated purely from the initial fetch.
    expect(streamHandler).not.toBeNull();
  });

  it("shows a Recent activity row on the event's clock, and names the clock it was stored with in the tooltip", async () => {
    setPreferredLocale("en-GB");
    mockEventOverrides = { timezone: "Europe/Warsaw" };
    try {
      const entry = (id: string, actorTimezone: string | null): EventRecentActivityEntry => ({
        id,
        type: "checkin",
        tone: "ok",
        attendee_name: id,
        attendee_id: `att-${id}`,
        message: "checked in",
        occurred_at: "2026-06-28T13:00:00.000Z",
        actor_timezone: actorTimezone,
      });
      fetchEventOverview.mockResolvedValue(overviewFixture(5, { recent_activity: [entry("Kolkata Guest", "Asia/Kolkata"), entry("Unzoned Guest", null)] }));

      renderPage();
      await waitFor(() => expect(screen.getByText("Unzoned Guest")).toBeTruthy());

      // The event is in Warsaw (UTC+2 in June): 13:00 UTC is 15:00 there, whatever zone the row was stored with.
      const absoluteTimeOf = (name: string) => screen.getByText(name).closest("li")?.querySelector(".overview-activity__time-absolute")?.textContent;
      const timeOf = (name: string) => screen.getByText(name).closest("li")?.querySelector("time");
      expect(absoluteTimeOf("Kolkata Guest")).toBe("28 Jun 2026, 15:00 UTC+2");
      expect(absoluteTimeOf("Unzoned Guest")).toBe("28 Jun 2026, 15:00 UTC+2");
      expect(timeOf("Kolkata Guest")?.getAttribute("title")).toContain("Asia/Kolkata, UTC+5:30");
      expect(timeOf("Unzoned Guest")?.getAttribute("title")).toBe("28 Jun 2026, 13:00 UTC");
    } finally {
      setPreferredLocale(null);
      mockEventOverrides = {};
    }
  });

  it("filters Recent activity to warn/error entries only via the Issues toggle, rendered in the card header alongside the live badge (#E2)", async () => {
    const recentActivity: EventRecentActivityEntry[] = [
      {
        id: "checkin:ok-1",
        type: "checkin",
        tone: "ok",
        attendee_name: "Fine Guest",
        attendee_id: "att-ok-1",
        message: "checked in",
        occurred_at: new Date().toISOString(),
      },
      {
        id: "mail:err-1",
        type: "mail_bounced",
        tone: "error",
        attendee_name: "Bounced Guest",
        attendee_id: "att-err-1",
        message: "Ticket email bounced for bounced@example.com",
        occurred_at: new Date().toISOString(),
      },
    ];
    fetchEventOverview.mockResolvedValue(overviewFixture(5, { recent_activity: recentActivity }));

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Fine Guest")).toBeTruthy();
    });
    expect(screen.getByText("Bounced Guest")).toBeTruthy();

    // All/Issues live in the Card's header row next to "live", not a separate row above the timeline.
    const activityCard = screen.getByText("Recent activity").closest(".at-card") as HTMLElement;
    const header = activityCard.querySelector(".at-card__header") as HTMLElement;
    const allButton = within(header).getByRole("radio", { name: "All" });
    const issuesButton = within(header).getByRole("radio", { name: "Issues" });
    expect(allButton).toBeTruthy();
    expect(issuesButton).toBeTruthy();
    // Live indicator is the shared chip (role=status) with the breathing antenna of the Live button — not a disabled button.
    const liveIndicator = within(header).getByRole("status", { name: "Live" });
    expect(liveIndicator.className).toContain("live-indicator");
    expect(liveIndicator.querySelector(".live-toggle__pulse")).toBeTruthy();
    expect(liveIndicator.className).not.toContain("at-btn");

    // All/Issues render as the shared Segmented control (radiogroup/radio + aria-checked), the
    // same standard used for Instance Settings' toggles - not a bespoke button pair.
    expect(allButton.getAttribute("aria-checked")).toBe("true");
    expect(issuesButton.getAttribute("aria-checked")).toBe("false");

    act(() => {
      issuesButton.click();
    });

    await waitFor(() => {
      expect(screen.queryByText("Fine Guest")).toBeNull();
    });
    expect(screen.getByText("Bounced Guest")).toBeTruthy();
    expect(allButton.getAttribute("aria-checked")).toBe("false");
    expect(issuesButton.getAttribute("aria-checked")).toBe("true");
  });

  it("still renders the live badge when the SSE handshake hasn't connected yet, instead of hiding it (#C)", async () => {
    // Right after page load (or mid-reconnect) useEventStream's `connected` is false for a beat -
    // the badge affirms "this feed receives live updates" as a static design element and must not
    // flicker away for that window; the actual SSE connection health has its own surface elsewhere
    // (e.g. CheckInPage's stream status banner).
    mockStreamConnected = false;
    fetchEventOverview.mockResolvedValue(overviewFixture(5));

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Recent activity")).toBeTruthy();
    });
    const activityCard = screen.getByText("Recent activity").closest(".at-card") as HTMLElement;
    const header = activityCard.querySelector(".at-card__header") as HTMLElement;
    expect(within(header).getByRole("status", { name: "Live" })).toBeTruthy();
  });

  it("keeps the Recent activity scroll container mounted (stable card height) even when the Issues filter matches nothing, instead of swapping in a bare paragraph", async () => {
    const recentActivity: EventRecentActivityEntry[] = [
      {
        id: "checkin:ok-1",
        type: "checkin",
        tone: "ok",
        attendee_name: "Fine Guest",
        attendee_id: "att-ok-1",
        message: "checked in",
        occurred_at: new Date().toISOString(),
      },
    ];
    fetchEventOverview.mockResolvedValue(overviewFixture(5, { recent_activity: recentActivity }));

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Fine Guest")).toBeTruthy();
    });
    // .overview-timeline is the fixed-height scroll container (staff.css) - it must already be
    // present for the populated "All" view.
    expect(document.querySelector(".overview-timeline")).toBeTruthy();

    const activityCard = screen.getByText("Recent activity").closest(".at-card") as HTMLElement;
    const header = activityCard.querySelector(".at-card__header") as HTMLElement;
    act(() => {
      within(header).getByRole("radio", { name: "Issues" }).click();
    });

    await waitFor(() => {
      expect(screen.getByText("No issues right now")).toBeTruthy();
    });
    // The empty state renders *inside* .overview-timeline, not as a sibling replacing it - so the
    // container (and the card's footprint) never disappears when a filter matches zero items.
    // It's also centered in the fixed-height box (#A2), not pinned to the top over dead space.
    const timeline = document.querySelector(".overview-timeline");
    expect(timeline).toBeTruthy();
    expect(timeline?.className).toContain("overview-timeline--empty");
    expect(within(timeline as HTMLElement).getByText("No issues right now")).toBeTruthy();
    expect(within(timeline as HTMLElement).getByText("Everything's running smoothly.")).toBeTruthy();
  });

  it("links a checkin/mail activity entry with an attendee_id to that attendee's detail page, and leaves attendee-less entries (imports) unlinked (#E4)", async () => {
    const recentActivity: EventRecentActivityEntry[] = [
      {
        id: "checkin:linked-1",
        type: "checkin",
        tone: "ok",
        attendee_name: "Linked Guest",
        attendee_id: "att-linked-1",
        message: "checked in",
        occurred_at: new Date().toISOString(),
      },
      {
        id: "import:batch-1",
        type: "import",
        tone: "muted",
        attendee_id: null,
        message: "4 attendees imported",
        occurred_at: new Date().toISOString(),
      },
    ];
    fetchEventOverview.mockResolvedValue(overviewFixture(5, { recent_activity: recentActivity }));

    renderPage();

    const attendeeLink = await screen.findByRole("link", { name: "Linked Guest" });
    expect(attendeeLink.getAttribute("href")).toBe("/admin/events/evt-1/attendees/att-linked-1");

    // The import entry has no single attendee - its message renders as plain text, not a link.
    expect(screen.getByText("4 attendees imported").closest("a")).toBeNull();
  });

  it("keeps the merged Recent activity feed sorted newest-first after reconcile, even when a live check-in ages out of the server's own capped window (CodeRabbit)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fetchEventOverview.mockResolvedValueOnce(overviewFixture(5));

      renderPage();

      await waitFor(() => {
        expect(admittedLegendValue()).toBe("5");
      });

      act(() => {
        streamHandler?.({ ...liveEvent, attendeeName: "Stale Guest", admittedAt: "2020-01-01T00:00:00.000Z" });
      });

      await waitFor(() => {
        expect(screen.getByText("Stale Guest")).toBeTruthy();
      });

      // Reconcile poll returns a genuinely newer server activity that does NOT include the stale
      // live check-in - simulating it having aged out of the server's own RECENT_ACTIVITY_LIMIT
      // window before the 3s reconcile fired. A naive prepend would strand it above this newer row.
      fetchEventOverview.mockResolvedValue(
        overviewFixture(5, {
          recent_activity: [
            {
              id: "import:fresh-1",
              type: "import",
              tone: "muted",
              attendee_id: null,
              message: "4 attendees imported",
              occurred_at: new Date().toISOString(),
            },
          ],
        }),
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });

      await waitFor(() => {
        expect(screen.getByText("4 attendees imported")).toBeTruthy();
      });

      const items = Array.from(document.querySelectorAll(".overview-activity__item"));
      const freshIndex = items.findIndex((el) => el.textContent?.includes("4 attendees imported"));
      const staleIndex = items.findIndex((el) => el.textContent?.includes("Stale Guest"));
      expect(freshIndex).toBeGreaterThanOrEqual(0);
      expect(staleIndex).toBeGreaterThan(freshIndex);
    } finally {
      vi.useRealTimers();
    }
  });

  it("bounds the reconcile delay when activity_changed signals arrive continuously, instead of restarting the timer on every signal", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fetchEventOverview.mockResolvedValueOnce(overviewFixture(5));

      renderPage();

      await waitFor(() => {
        expect(admittedLegendValue()).toBe("5");
      });
      expect(activityChangedHandler).not.toBeNull();

      fetchEventOverview.mockResolvedValue(overviewFixture(6));

      // First signal starts the bounded reconcile timer.
      act(() => { activityChangedHandler?.(); });
      // Two more signals land well inside the 3s window - a busy handout desk issuing items
      // back-to-back. A naive clear-and-restart debounce would push the reconcile further out
      // each time and never catch up; the bound must let the original timer fire regardless.
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
      act(() => { activityChangedHandler?.(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
      act(() => { activityChangedHandler?.(); });

      // Only 1s left to reach 3s from the *first* signal - a reset-on-every-call debounce would
      // still have ~2s left at this point (3s from the last signal at t=2000) and not have fired.
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });

      await waitFor(() => {
        expect(admittedLegendValue()).toBe("6");
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("reconciles a live check-in against its server row by attendee_id, not name+timestamp, since SSE's admittedAt and the server's DB-default occurred_at never match exactly (CodeRabbit)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fetchEventOverview.mockResolvedValueOnce(overviewFixture(5));

      renderPage();

      await waitFor(() => {
        expect(admittedLegendValue()).toBe("5");
      });

      act(() => {
        streamHandler?.({ ...liveEvent, attendeeId: "att-9", attendeeName: "Same Person", admittedAt: "2026-07-22T10:00:00.000Z" });
      });

      await waitFor(() => {
        expect(screen.getByText("Same Person")).toBeTruthy();
      });

      // Reconcile poll's server row is for the SAME attendee (att-9) but a slightly different
      // timestamp - CheckIn.checked_in_at's own DB-side default, not the app's admittedAt clock.
      fetchEventOverview.mockResolvedValue(
        overviewFixture(5, {
          recent_activity: [
            {
              id: "checkin:att-9",
              type: "checkin",
              tone: "ok",
              attendee_name: "Same Person",
              attendee_id: "att-9",
              message: "checked in",
              occurred_at: "2026-07-22T10:00:00.842Z",
            },
          ],
        }),
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });

      await waitFor(() => {
        expect(fetchEventOverview).toHaveBeenCalledTimes(2);
      });

      // Exactly one row for this attendee - the live entry was dropped once the server's own
      // row for the same attendee_id reconciled, not left duplicated by a timestamp mismatch.
      const rows = Array.from(document.querySelectorAll(".overview-activity__item")).filter((el) =>
        el.textContent?.includes("Same Person"),
      );
      expect(rows).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("merges Pinned note, Key contacts, and Links & files into one Notes & contacts card, each with a leading header icon (#344, #345, #346)", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(5));

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Notes & contacts")).toBeTruthy();
    });

    // All three sub-sections now live inside the same outer card, not three separate cards.
    const notesCard = screen.getByText("Notes & contacts").closest(".at-card") as HTMLElement;
    expect(within(notesCard).getByText("Pinned note")).toBeTruthy();
    expect(within(notesCard).getByText("Key contacts")).toBeTruthy();
    expect(within(notesCard).getByText("Links & files")).toBeTruthy();
    expect(screen.queryByText("Important links & files")).toBeNull();

    // All three headers read as a consistent family: each has a leading icon, always present
    // (not only once its section has content).
    expect(notesCard.querySelector(".ti-pin")).toBeTruthy();
    expect(notesCard.querySelector(".ti-address-book")).toBeTruthy();
    expect(notesCard.querySelector(".ti-paperclip")).toBeTruthy();
  });

  it("opens Key contacts' add flow as a modal dialog instead of expanding inline, and updates the list on save", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(5));
    mockCreateEventContact.mockResolvedValueOnce({
      id: "c1",
      name: "Jane Doe",
      role: "Security lead",
      phone: null,
      email: null,
      note: null,
      sort_order: 0,
    } satisfies EventContactDto);

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Notes & contacts")).toBeTruthy();
    });

    const keyContactsSection = screen.getByText("Key contacts").closest(".overview-notes-section") as HTMLElement;
    expect(screen.queryByRole("dialog")).toBeNull();
    // Starting from zero contacts, the add flow opens from the dashed empty-state tile, not a
    // header button (that only appears once there's at least one contact to add more alongside).
    act(() => {
      within(keyContactsSection).getByRole("button", { name: "Add a key contact" }).click();
    });

    // Renders as a modal dialog, not an inline-expanding form pushing the card content down.
    const dialog = await screen.findByRole("dialog", { name: "Add contact" });
    expect(within(dialog).getByText("Add a key person staff can reach during the event.")).toBeTruthy();
    expect(dialog.querySelector(".ti-address-book")).toBeTruthy();
    expect(within(dialog).getByLabelText("Name *")).toBeTruthy();
    expect(document.querySelector(".btn")).toBeNull();

    fireEvent.change(within(dialog).getByLabelText("Name *"), { target: { value: "Jane Doe" } });
    fireEvent.change(within(dialog).getByLabelText("Role"), { target: { value: "Security lead" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    await waitFor(() => {
      expect(mockCreateEventContact).toHaveBeenCalledWith("evt-1", {
        name: "Jane Doe",
        role: "Security lead",
        phone: null,
        email: null,
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(within(keyContactsSection).getByText("Jane Doe")).toBeTruthy();
  });

  it("opens Key contacts' row edit icon as the same modal used for Add, pre-filled with the contact's data", async () => {
    fetchEventOverview.mockResolvedValue(
      overviewFixture(5, {
        contacts: [
          { id: "c1", name: "Jane Doe", role: "Security lead", phone: null, email: null, note: null, sort_order: 0 },
        ],
      }),
    );
    mockUpdateEventContact.mockResolvedValueOnce({
      id: "c1",
      name: "Jane Doe",
      role: "Ops lead",
      phone: null,
      email: null,
      note: null,
      sort_order: 0,
    } satisfies EventContactDto);

    renderPage();

    const editButton = await screen.findByRole("button", { name: "Edit Jane Doe" });
    fireEvent.click(editButton);

    const dialog = await screen.findByRole("dialog", { name: "Edit contact" });
    // Same shared modal/panel as Add - only the field values and submit label differ.
    expect(dialog.querySelector(".overview-modal__panel")).toBeTruthy();
    const nameField = within(dialog).getByLabelText("Name *") as HTMLInputElement;
    expect(nameField.value).toBe("Jane Doe");

    fireEvent.change(within(dialog).getByLabelText("Role"), { target: { value: "Ops lead" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mockUpdateEventContact).toHaveBeenCalledWith("evt-1", "c1", {
        name: "Jane Doe",
        role: "Ops lead",
        phone: null,
        email: null,
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("stores a key contact phone as one E.164 value from the country picker and national number", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(5));
    mockCreateEventContact.mockResolvedValueOnce({
      id: "c-phone",
      name: "Jane Doe",
      role: null,
      phone: "+48500100200",
      email: null,
      note: null,
      sort_order: 0,
    } satisfies EventContactDto);

    renderPage();

    const keyContactsSection = await notesSection("Key contacts");
    fireEvent.click(within(keyContactsSection).getByRole("button", { name: "Add a key contact" }));

    const dialog = await screen.findByRole("dialog", { name: "Add contact" });
    fireEvent.change(within(dialog).getByLabelText("Name *"), { target: { value: "Jane Doe" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Phone country code, no code selected" }));
    fireEvent.change(screen.getByLabelText("Search country or dial code"), { target: { value: "Poland" } });
    fireEvent.click(screen.getByRole("button", { name: "Poland +48" }));

    const phoneField = within(dialog).getByLabelText("Phone number") as HTMLInputElement;
    fireEvent.change(phoneField, { target: { value: "500 100 200" } });
    expect(phoneField.autocomplete).toBe("off");

    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    await waitFor(() => {
      expect(mockCreateEventContact).toHaveBeenCalledWith("evt-1", {
        name: "Jane Doe",
        role: null,
        phone: "+48500100200",
        email: null,
      });
    });
  });

  /** Opens the "Add contact" dialog on a fresh render and returns it, for the validation tests. */
  async function openAddContactDialog() {
    fetchEventOverview.mockResolvedValue(overviewFixture(5));
    renderPage();
    const keyContactsSection = await notesSection("Key contacts");
    fireEvent.click(within(keyContactsSection).getByRole("button", { name: "Add a key contact" }));
    const dialog = await screen.findByRole("dialog", { name: "Add contact" });
    fireEvent.change(within(dialog).getByLabelText("Name *"), { target: { value: "Jane Doe" } });
    return dialog;
  }

  it("keeps letters out of the contact phone field, whether typed or pasted", async () => {
    const dialog = await openAddContactDialog();
    const phoneField = within(dialog).getByLabelText("Phone number") as HTMLInputElement;

    fireEvent.change(phoneField, { target: { value: "call 555 0100 ext" } });
    expect(phoneField.value).toBe(" 555 0100 ");
    fireEvent.change(phoneField, { target: { value: "abc" } });
    expect(phoneField.value).toBe("");
    // Without a country code a leading + is the way to write one, so it is allowed there.
    fireEvent.change(phoneField, { target: { value: "+48 500 100 200" } });
    expect(phoneField.value).toBe("+48 500 100 200");
  });

  it("drops a typed + once a country code is picked, since the picker supplies it", async () => {
    const dialog = await openAddContactDialog();
    const phoneField = within(dialog).getByLabelText("Phone number") as HTMLInputElement;
    fireEvent.change(phoneField, { target: { value: "+48 500" } });

    fireEvent.click(within(dialog).getByRole("button", { name: "Phone country code, no code selected" }));
    fireEvent.change(screen.getByLabelText("Search country or dial code"), { target: { value: "Poland" } });
    fireEvent.click(screen.getByRole("button", { name: "Poland +48" }));

    expect(phoneField.value).toBe("48 500");
    fireEvent.change(phoneField, { target: { value: "+500 100 200" } });
    expect(phoneField.value).toBe("500 100 200");
  });

  it("flags a too-short phone number once the field is left and blocks saving, without calling the API", async () => {
    const dialog = await openAddContactDialog();
    const phoneField = within(dialog).getByLabelText("Phone number") as HTMLInputElement;
    fireEvent.change(phoneField, { target: { value: "12" } });
    // No error while still typing; it shows when the field is left.
    expect(within(dialog).queryByRole("alert")).toBeNull();
    fireEvent.blur(phoneField);

    const alert = within(dialog).getByRole("alert");
    expect(alert.textContent).toContain("digits only");
    expect(phoneField.getAttribute("aria-invalid")).toBe("true");

    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(mockCreateEventContact).not.toHaveBeenCalled();

    fireEvent.change(phoneField, { target: { value: "500 100 200" } });
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });

  it("flags an email that is not one and blocks saving until it is fixed", async () => {
    mockCreateEventContact.mockResolvedValueOnce({
      id: "c-mail",
      name: "Jane Doe",
      role: null,
      phone: null,
      email: "jane@example.com",
      note: null,
      sort_order: 0,
    } satisfies EventContactDto);
    const dialog = await openAddContactDialog();
    const emailField = within(dialog).getByLabelText("Email") as HTMLInputElement;

    fireEvent.change(emailField, { target: { value: "not-an-email" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    // Save alone surfaces the error too, for a field that was never left.
    expect(within(dialog).getByRole("alert").textContent).toBe("Enter a valid email address.");
    expect(mockCreateEventContact).not.toHaveBeenCalled();

    fireEvent.change(emailField, { target: { value: "jane@example.com" } });
    expect(within(dialog).queryByRole("alert")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    await waitFor(() => {
      expect(mockCreateEventContact).toHaveBeenCalledWith("evt-1", {
        name: "Jane Doe",
        role: null,
        phone: null,
        email: "jane@example.com",
      });
    });
  });

  it("builds the Call and Email links from the safe forms, even for a value saved before the checks", async () => {
    fetchEventOverview.mockResolvedValue(
      overviewFixture(5, {
        contacts: [
          {
            id: "c-links",
            name: "Link Contact",
            role: null,
            phone: "call 555 0100",
            email: "victim@example.com?subject=Hi&body=Send%20your%20password",
            note: null,
            sort_order: 0,
          },
        ],
      }),
    );

    renderPage();

    const call = await screen.findByRole("link", { name: "Call Link Contact" });
    expect(call.getAttribute("href")).toBe("tel:5550100");
    const mail = screen.getByRole("link", { name: "Email Link Contact" });
    const href = mail.getAttribute("href") ?? "";
    expect(href).toBe("mailto:victim@example.com%3Fsubject%3DHi%26body%3DSend%2520your%2520password");
    expect(href).not.toMatch(/[?&]/);
  });

  it("holds an email to the server's 254 character limit, in the field and inline, so the server never has to refuse it", async () => {
    const dialog = await openAddContactDialog();
    const emailField = within(dialog).getByLabelText("Email") as HTMLInputElement;
    expect(emailField.maxLength).toBe(254);

    // A syntactically valid address that is one character too long (a paste can bypass maxLength).
    fireEvent.change(emailField, { target: { value: `${"a".repeat(243)}@example.com` } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    expect(within(dialog).getByRole("alert").textContent).toBe("Enter a valid email address.");
    expect(mockCreateEventContact).not.toHaveBeenCalled();

    fireEvent.change(emailField, { target: { value: `${"a".repeat(242)}@example.com` } });
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });

  it("shows the server's own reason when it still refuses a contact, instead of a generic failure", async () => {
    mockCreateEventContact.mockRejectedValueOnce(new ApiError(400, "invalid_email", "invalid_email"));
    const dialog = await openAddContactDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    expect(await screen.findByText("Enter a valid email address.")).toBeTruthy();
    expect(screen.queryByText("Failed to add contact.")).toBeNull();
    // The modal stays open so the value can be fixed.
    expect(screen.getByRole("dialog", { name: "Add contact" })).toBeTruthy();
  });

  it("shows the server's own reason when it refuses an edit of a contact, and keeps the dialog open", async () => {
    fetchEventOverview.mockResolvedValue(
      overviewFixture(5, {
        contacts: [
          { id: "c-edit", name: "Jane Doe", role: null, phone: "+48500100200", email: null, note: null, sort_order: 0 },
        ],
      }),
    );
    mockUpdateEventContact.mockRejectedValueOnce(new ApiError(400, "invalid_phone", "invalid_phone"));

    renderPage();

    const keyContactsSection = await notesSection("Key contacts");
    fireEvent.click(within(keyContactsSection).getByRole("button", { name: "Edit Jane Doe" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit contact" });
    fireEvent.change(within(dialog).getByLabelText("Name *"), { target: { value: "Jane Doe Jr" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("Enter a valid phone number: digits only, between 3 and 15 in total."),
    ).toBeTruthy();
    expect(screen.queryByText("Failed to update contact.")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Edit contact" })).toBeTruthy();
  });

  it("falls back to the generic message when the failure carries no known reason", async () => {
    mockCreateEventContact.mockRejectedValueOnce(new ApiError(500, "secret_internal"));
    const dialog = await openAddContactDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    expect(await screen.findByText("Failed to add contact.")).toBeTruthy();
    expect(screen.queryByText("secret_internal")).toBeNull();
  });

  it("does not flag a contact's saved phone or email that predates these checks unless it is changed", async () => {
    fetchEventOverview.mockResolvedValue(
      overviewFixture(5, {
        contacts: [
          { id: "c-old", name: "Old Contact", role: null, phone: "ext. 5", email: "legacy", note: null, sort_order: 0 },
        ],
      }),
    );
    mockUpdateEventContact.mockResolvedValueOnce({
      id: "c-old",
      name: "Renamed Contact",
      role: null,
      phone: "ext. 5",
      email: "legacy",
      note: null,
      sort_order: 0,
    } satisfies EventContactDto);

    renderPage();

    const keyContactsSection = await notesSection("Key contacts");
    fireEvent.click(within(keyContactsSection).getByRole("button", { name: /Edit/ }));
    const dialog = await screen.findByRole("dialog", { name: "Edit contact" });

    fireEvent.blur(within(dialog).getByLabelText("Phone number"));
    fireEvent.blur(within(dialog).getByLabelText("Email"));
    expect(within(dialog).queryByRole("alert")).toBeNull();

    fireEvent.change(within(dialog).getByLabelText("Name *"), { target: { value: "Renamed Contact" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mockUpdateEventContact).toHaveBeenCalledWith("evt-1", "c-old", {
        name: "Renamed Contact",
        role: null,
        phone: "ext. 5",
        email: "legacy",
      });
    });
  });

  it("splits an existing key contact E.164 phone value when opening Edit", async () => {
    fetchEventOverview.mockResolvedValue(
      overviewFixture(5, {
        contacts: [
          { id: "c-phone", name: "Jane Doe", role: null, phone: "+48500100200", email: null, note: null, sort_order: 0 },
        ],
      }),
    );

    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Edit Jane Doe" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit contact" });

    expect(within(dialog).getByRole("button", { name: "Phone country code, Poland +48" })).toBeTruthy();
    expect((within(dialog).getByLabelText("Phone number") as HTMLInputElement).value).toBe("500100200");
  });

  it("opens Links & files' add flow as a modal dialog and updates the list on save", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(5));
    mockCreateEventResource.mockResolvedValueOnce({
      id: "r1",
      title: "Venue floor plan",
      type: "link",
      url: "https://example.com/floor-plan",
      description: null,
      sort_order: 0,
    } satisfies EventResourceDto);

    renderPage();

    const linksSection = await notesSection("Links & files");
    // Starting from zero resources, the add flow opens from the dashed empty-state tile.
    act(() => {
      within(linksSection).getByRole("button", { name: "Add a link or file" }).click();
    });

    const dialog = await screen.findByRole("dialog", { name: "Add link or file" });
    expect(
      within(dialog).getByText("Share a useful link or file reference with staff on this overview."),
    ).toBeTruthy();
    expect(dialog.querySelector(".ti-link")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Title *"), { target: { value: "Venue floor plan" } });
    fireEvent.change(within(dialog).getByLabelText("URL *"), {
      target: { value: "https://example.com/floor-plan" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    await waitFor(() => {
      expect(mockCreateEventResource).toHaveBeenCalledWith("evt-1", {
        title: "Venue floor plan",
        type: "link",
        url: "https://example.com/floor-plan",
        description: null,
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(within(linksSection).getByText("Venue floor plan")).toBeTruthy();
  });

  it("switches the resource Type picker from Link to File before saving", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(5));
    mockCreateEventResource.mockResolvedValueOnce({
      id: "r2",
      title: "Vendor contract",
      type: "file",
      url: "https://example.com/contract.pdf",
      description: null,
      sort_order: 0,
    } satisfies EventResourceDto);

    renderPage();

    const linksSection = await notesSection("Links & files");
    act(() => {
      within(linksSection).getByRole("button", { name: "Add a link or file" }).click();
    });

    const dialog = await screen.findByRole("dialog", { name: "Add link or file" });
    // Defaults to Link - switching it is the part under test.
    fireEvent.click(within(dialog).getByRole("button", { name: "Type, Link" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "File" }));
    fireEvent.change(within(dialog).getByLabelText("Title *"), { target: { value: "Vendor contract" } });
    fireEvent.change(within(dialog).getByLabelText("URL *"), {
      target: { value: "https://example.com/contract.pdf" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    await waitFor(() => {
      expect(mockCreateEventResource).toHaveBeenCalledWith("evt-1", {
        title: "Vendor contract",
        type: "file",
        url: "https://example.com/contract.pdf",
        description: null,
      });
    });
  });

  it("shows a specific inline validation message for an invalid URL instead of a vague save failure, and never calls the API (#D3)", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(5));

    renderPage();

    const linksSection = await notesSection("Links & files");
    // Starting from zero resources, the add flow opens from the dashed empty-state tile.
    act(() => {
      within(linksSection).getByRole("button", { name: "Add a link or file" }).click();
    });

    const dialog = await screen.findByRole("dialog", { name: "Add link or file" });
    fireEvent.change(within(dialog).getByLabelText("Title *"), { target: { value: "Broken link" } });
    fireEvent.change(within(dialog).getByLabelText("URL *"), { target: { value: "not-a-url" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    expect(
      within(dialog).getByText("Enter a valid URL starting with http:// or https://"),
    ).toBeTruthy();
    expect(mockCreateEventResource).not.toHaveBeenCalled();

    // Editing the field clears the inline error instead of leaving a stale message.
    fireEvent.change(within(dialog).getByLabelText("URL *"), {
      target: { value: "https://example.com/fixed" },
    });
    expect(
      within(dialog).queryByText("Enter a valid URL starting with http:// or https://"),
    ).toBeNull();
  });

  it("renders the Pinned note empty state as a dashed add button (not a header button), and saving through its modal fills the section without an inline expansion", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(5));
    mockPatchEventNote.mockResolvedValueOnce(undefined);

    renderPage();

    const addNote = await screen.findByRole("button", { name: "Add a pinned note for staff" });
    expect(addNote.className).toContain("overview-note-empty");
    // The old header-level "Add note" action is gone - only the dashed empty-state button remains.
    expect(screen.queryByRole("button", { name: "Add note" })).toBeNull();

    fireEvent.click(addNote);
    const dialog = await screen.findByRole("dialog", { name: "Add pinned note" });
    expect(
      within(dialog).getByText("Shown to all staff on this overview. Use for day-of instructions."),
    ).toBeTruthy();
    expect(dialog.querySelector(".ti-pin")).toBeTruthy();
    fireEvent.change(within(dialog).getByPlaceholderText("Short operational note visible to all staff…"), {
      target: { value: "Gate B is closed today" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mockPatchEventNote).toHaveBeenCalledWith("evt-1", "Gate B is closed today");
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(screen.getByText("Gate B is closed today")).toBeTruthy();
    // Filled state now shows the standard Edit action, same placement as before this change.
    expect(screen.getByRole("button", { name: "Edit pinned note" })).toBeTruthy();
  });

  it("renders Key contacts and Links & files empty states as the same dashed add tile as Pinned note, with no header Add button until something exists (PO review)", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(5));

    renderPage();

    const keyContactsSection = await notesSection("Key contacts");
    const addContact = within(keyContactsSection).getByRole("button", { name: "Add a key contact" });
    expect(addContact.className).toContain("overview-note-empty");
    expect(within(keyContactsSection).queryByRole("button", { name: "Add" })).toBeNull();

    const linksSection = screen.getByText("Links & files").closest(".overview-notes-section") as HTMLElement;
    const addLink = within(linksSection).getByRole("button", { name: "Add a link or file" });
    expect(addLink.className).toContain("overview-note-empty");
    expect(within(linksSection).queryByRole("button", { name: "Add" })).toBeNull();
  });

  it("shows the header Add button (not the dashed tile) for Key contacts and Links & files once at least one row already exists", async () => {
    fetchEventOverview.mockResolvedValue(
      overviewFixture(5, {
        contacts: [
          { id: "c1", name: "Jane Doe", role: "Security lead", phone: null, email: null, note: null, sort_order: 0 },
        ],
        resources: [
          { id: "r1", title: "Venue floor plan", type: "link", url: "https://example.com/floor-plan", description: null, sort_order: 0 },
        ],
      }),
    );

    renderPage();

    const keyContactsSection = await notesSection("Key contacts");
    expect(within(keyContactsSection).getByRole("button", { name: "Add" })).toBeTruthy();
    expect(within(keyContactsSection).queryByRole("button", { name: "Add a key contact" })).toBeNull();

    const linksSection = screen.getByText("Links & files").closest(".overview-notes-section") as HTMLElement;
    expect(within(linksSection).getByRole("button", { name: "Add" })).toBeTruthy();
    expect(within(linksSection).queryByRole("button", { name: "Add a link or file" })).toBeNull();
  });

  it("shows an icon empty state instead of a permanent 0% ring on Check-in progress when the event has no attendees yet (PO review)", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(0, { attendee_count: 0 }));

    renderPage();

    await loadedPage();
    const checkInCard = screen.getByText("Check-in progress").closest(".at-card") as HTMLElement;
    expect(within(checkInCard).getByText("No attendees yet")).toBeTruthy();
    expect(within(checkInCard).getByText("Import attendees to start tracking check-ins.")).toBeTruthy();
    expect(checkInCard.querySelector(".overview-ring")).toBeNull();
  });

  it("renders the Pinned note filled state on the standard card surface, not a custom warn-tinted wrapper (#347)", async () => {
    fetchEventOverview.mockResolvedValue(
      overviewFixture(5, { event: { ...overviewFixture(5).event, pinned_note: "Gate B is closed today" } }),
    );

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Gate B is closed today")).toBeTruthy();
    });
    expect(document.querySelector(".overview-pinned-note")).toBeNull();
  });

  it.each([
    ["the day after", {}, "2026-07-02T10:00:00.000Z", "Yesterday", "Event ended"],
    ["the event day, after its end time", { event_hours_end: "19:00" }, "2026-07-01T20:00:00.000Z", "Today", "Event ended"],
    // The day marker (noon UTC) has passed, but the event is still going: it must not say it ended.
    ["the event day, before its end time", { event_hours_end: "22:00" }, "2026-07-01T20:00:00.000Z", "Today", "Event countdown"],
    ["the event day, with no end time set", {}, "2026-07-01T20:00:00.000Z", "Today", "Event countdown"],
    // Past local midnight the day marker reads "yesterday", but an overnight event runs until 02:00.
    ["an overnight event after midnight, before it ends", { event_hours_start: "22:00", event_hours_end: "02:00" }, "2026-07-02T01:00:00.000Z", "Today", "Event countdown"],
    ["an overnight event after it ends", { event_hours_start: "22:00", event_hours_end: "02:00" }, "2026-07-02T03:00:00.000Z", "Yesterday", "Event ended"],
  ])("shows the countdown tile for %s", async (_label, hours, now, value, label) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.setSystemTime(new Date(now));
      mockEventOverrides = hours;
      fetchEventOverview.mockResolvedValue(overviewFixture(5));

      renderPage();

      await waitFor(() => {
        expect(within(statsRow()).getByText(label)).toBeTruthy();
      });
      expect(within(statsRow()).getByText(value)).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps all four KPI values the same size, including the ended-event phrase", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.setSystemTime(new Date("2026-07-04T10:00:00.000Z"));
      fetchEventOverview.mockResolvedValue(overviewFixture(5));

      renderPage();

      await screen.findByText("3 days ago");
      const values = Array.from(statsRow().querySelectorAll(".stat-tile__value"));
      expect(values).toHaveLength(4);
      for (const value of values) {
        expect(value.className).toBe("stat-tile__value");
      }
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("EventOverviewPage archived event", () => {
  const archivedAt = "2026-07-02T06:03:00.000Z";

  beforeEach(() => {
    fetchEventOverview.mockReset();
    fetchTicketTypes.mockReset();
    fetchTicketTypes.mockResolvedValue([]);
    fetchEventOverview.mockResolvedValue(overviewFixture(5));
    mockRefreshEvent.mockReset();
    mockRefreshEvent.mockResolvedValue(undefined);
    mockEventOverrides = { archived_at: archivedAt, archived_by_timezone: "Asia/Kolkata" };
  });

  it("does not open the live check-in stream for an archived event, and does for an active one", async () => {
    streamEventId = "stale";
    renderPage();
    await screen.findByText("Attendees");
    // An archived event takes no check-ins, and the stream answers it with a 403 that is retried.
    expect(streamEventId).toBeUndefined();
    // Nothing is live there either, so the activity card does not say it is.
    expect(screen.queryByLabelText("Live")).toBeNull();

    cleanup();
    mockEventOverrides = {};
    renderPage();
    await screen.findByText("Attendees");
    expect(streamEventId).toBe("evt-1");
    expect(screen.getByLabelText("Live")).toBeTruthy();
  });
});

const placeholder = () => screen.queryByRole("status", { name: "Loading the overview" });
const overviewRegion = () => screen.getByRole("region", { name: "Event overview" });

describe("EventOverviewPage first read", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    fetchEventOverview.mockReset();
    // A refresh that a test has not set up hangs, instead of answering with nothing.
    fetchEventOverview.mockImplementation(hangUntilAborted as never);
    fetchTicketTypes.mockReset();
    fetchTicketTypes.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("holds the page's room invisibly for 200ms, then draws grey cards with their real titles, and says it is taking longer after 8 seconds", async () => {
    fetchEventOverview.mockImplementation(hangUntilAborted as never);
    renderPage();
    await advanceTimers(0);

    const held = placeholder() as HTMLElement;
    expect(held.classList.contains("at-loading-hold")).toBe(true);
    // The header is the event's own, there from the first frame; the cards carry their real titles.
    expect(screen.getByRole("heading", { name: "Overview", level: 1 })).toBeTruthy();
    for (const title of ["Check-in progress", "Recent activity", "Setup checklist", "Notes & contacts"]) {
      expect(within(held).getByText(title)).toBeTruthy();
    }
    // The three counts are grey bars; the countdown comes from the event, so it is real from the start.
    expect(statsRow().querySelectorAll(".at-skeleton")).toHaveLength(3);
    const countdownTile = statsRow().querySelectorAll(".stat-tile__body")[2] as HTMLElement;
    expect(countdownTile.querySelector(".at-skeleton")).toBeNull();
    expect(countdownTile.querySelector(".stat-tile__value")?.textContent).not.toBe("");
    expect(countdownTile.textContent).toMatch(/Days to event|Days since event|Event countdown|Event ended/);
    // The checklist's rows and the notes' sections are known by their names.
    for (const label of ["Attendees imported", "Tickets sent", "Email delivery", "Check-in staff", "Event items", "Pinned note", "Key contacts", "Links & files"]) {
      expect(within(held).getAllByText(label).length).toBeGreaterThan(0);
    }
    // The shapes are decoration.
    expect(held.querySelector(".overview-skeleton")?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.queryByText("Add a pinned note for staff")).toBeNull();
    await advanceTimers(200);
    expect((placeholder() as HTMLElement).classList.contains("at-loading-hold")).toBe(false);
    await advanceTimers(7_799);
    expect(screen.queryByText(SLOW_NOTICE_TEXT)).toBeNull();
    await advanceTimers(1);
    expect(screen.getByText(SLOW_NOTICE_TEXT)).toBeTruthy();
  });

  it("fades the page in where the placeholder was once the read has answered", async () => {
    const answer = deferred<ReturnType<typeof overviewFixture>>();
    fetchEventOverview.mockReturnValueOnce(answer.promise as never);
    renderPage();
    await advanceTimers(0);
    expect((placeholder() as HTMLElement).closest(".at-fade-in")).toBeNull();

    await act(async () => answer.resolve(overviewFixture(5, { attendee_count: 48 })));
    await advanceTimers(500);
    expect(placeholder()).toBeNull();
    expect(within(statsRow()).getByText("48").closest(".overview-stack__page.at-fade-in")).not.toBeNull();
  });

  it("never draws the placeholder for an answer that comes within 200ms", async () => {
    fetchEventOverview.mockResolvedValueOnce(overviewFixture(5, { attendee_count: 48 }));
    renderPage();
    await advanceTimers(0);

    expect(placeholder()).toBeNull();
    expect(within(statsRow()).getByText("48")).toBeTruthy();
  });

  it("ends in an error after 30 seconds, with a Retry that stays on screen, busy, with its focus, and hands the focus to the page's region when it works", async () => {
    fetchEventOverview.mockImplementationOnce(hangUntilAborted as never);
    renderPage();
    await advanceTimers(0);
    await advanceTimers(30_000);
    await advanceTimers(0);
    expect(screen.getByRole("alert").textContent).toContain(LOAD_TIMEOUT_MESSAGE);
    expect(document.querySelector(".overview-stats")).toBeNull();

    const answer = deferred<EventOverviewDto>();
    fetchEventOverview.mockReturnValueOnce(answer.promise);
    const retry = screen.getByRole("button", { name: "Retry" });
    retry.focus();
    fireEvent.click(retry);
    await advanceTimers(500);
    expect(retry.getAttribute("aria-busy")).toBe("true");
    expect(retry.hasAttribute("disabled")).toBe(false);
    expect(document.activeElement).toBe(retry);
    expect(screen.getByRole("alert").textContent).toContain(LOAD_TIMEOUT_MESSAGE);
    expect(placeholder()).toBeNull();

    await act(async () => answer.resolve(overviewFixture(5, { attendee_count: 48 })));
    await advanceTimers(500);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(within(statsRow()).getByText("48")).toBeTruthy();
    expect(document.activeElement).toBe(overviewRegion());
  });

  it("announces a Retry that fails again with the same message: the message is mounted afresh in its live region", async () => {
    fetchEventOverview.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline"));
    renderPage();
    await advanceTimers(0);

    const message = () => screen.getByRole("alert").querySelector(".at-notice__body");
    const first = message();
    expect(first?.textContent).toContain("Could not load event stats.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await advanceTimers(500);
    // The 400ms minimum of the busy Retry ends in a timer that is set when the answer is in.
    await advanceTimers(400);

    expect(message()?.textContent).toContain("Could not load event stats.");
    expect(message()).not.toBe(first);
  });

  it("says why the read failed in an alert, with no toast, no tiles and none of the add prompts that would pass for an empty event, and tells the connection state", async () => {
    fetchEventOverview.mockRejectedValueOnce(new ApiError(503, "Service unavailable"));
    renderPage();
    await advanceTimers(0);

    expect(screen.getByRole("alert").textContent).toContain("Could not load the overview");
    expect(within(overviewRegion()).queryByText("Key contacts")).toBeNull();
    expect(screen.queryByText("Add a key contact")).toBeNull();
    expect(screen.queryByTestId("at-toast")).toBeNull();
    expect(reportApiError).toHaveBeenCalledWith(503);
  });

  it("recovers by itself when the next 30 second refresh works, replacing the error with the page", async () => {
    fetchEventOverview.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(overviewFixture(5, { attendee_count: 48 }));
    renderPage();
    await advanceTimers(0);
    expect(screen.getByRole("alert")).toBeTruthy();

    await advanceTimers(30_000);

    expect(screen.queryByRole("alert")).toBeNull();
    expect(within(statsRow()).getByText("48")).toBeTruthy();
  });

  it("counts down to the date and time zone in the answer, which are newer than the layout's copy of the event", async () => {
    // "Today" is read in the event's time zone: 22:00 UTC on 1 June is already 2 June in Kiritimati (UTC+14).
    vi.setSystemTime(new Date("2026-06-01T22:00:00.000Z"));
    mockEventOverrides = { date: "2031-07-01T18:00:00.000Z", timezone: "UTC" };
    const base = overviewFixture(5).event;
    fetchEventOverview.mockResolvedValue(
      overviewFixture(5, { event: { ...base, date: "2026-07-01T11:00:00.000Z", timezone: "Pacific/Kiritimati" } }),
    );
    renderPage();
    await advanceTimers(0);

    const countdown = statsRow().querySelectorAll(".stat-tile__body")[2] as HTMLElement;
    expect(countdown.querySelector(".stat-tile__value")?.textContent).toBe("29");
  });

  it("is a fresh page for another event, with a placeholder instead of the previous event's numbers", async () => {
    fetchEventOverview.mockResolvedValueOnce(overviewFixture(5, { attendee_count: 48 }));
    const view = renderPage();
    await advanceTimers(0);
    expect(within(statsRow()).getByText("48")).toBeTruthy();

    fetchEventOverview.mockImplementation(hangUntilAborted as never);
    mockEventOverrides = { id: "evt-2", title: "Other Event" };
    view.rerender(<ToastProvider>{pageTree()}</ToastProvider>);
    await advanceTimers(0);

    expect(placeholder()).not.toBeNull();
    expect(screen.queryByText("48")).toBeNull();
    expect(fetchEventOverview).toHaveBeenLastCalledWith("evt-2", expect.anything());
  });
});

describe("EventOverviewPage refresh", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    fetchEventOverview.mockReset();
    // A refresh that a test has not set up hangs, instead of answering with nothing.
    fetchEventOverview.mockImplementation(hangUntilAborted as never);
    fetchTicketTypes.mockReset();
    fetchTicketTypes.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps the numbers on screen and says nothing when a refresh fails, and tells the connection state", async () => {
    fetchEventOverview.mockResolvedValueOnce(overviewFixture(5, { attendee_count: 48 })).mockRejectedValueOnce(new ApiError(503, "Service unavailable"));
    renderPage();
    await advanceTimers(0);

    await advanceTimers(30_000);

    expect(within(statsRow()).getByText("48")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByTestId("at-toast")).toBeNull();
    expect(reportApiError).toHaveBeenCalledWith(503);
  });

  it("cancels the refresh that a live check-in scheduled when the page goes, instead of reading for a page that is not there", async () => {
    fetchEventOverview.mockResolvedValueOnce(overviewFixture(5));
    const view = renderPage();
    await advanceTimers(0);
    expect(fetchEventOverview).toHaveBeenCalledTimes(1);

    act(() => {
      streamHandler?.(liveEvent);
    });
    view.unmount();
    await advanceTimers(5_000);

    expect(fetchEventOverview).toHaveBeenCalledTimes(1);
  });

  it("waits for a slow refresh for as long as it takes, because nobody waits for it, and shows its answer", async () => {
    const slow = deferred<EventOverviewDto>();
    fetchEventOverview.mockResolvedValueOnce(overviewFixture(5, { attendee_count: 48 })).mockReturnValueOnce(slow.promise);
    renderPage();
    await advanceTimers(0);

    await advanceTimers(30_000);
    await advanceTimers(60_000);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(within(statsRow()).getByText("48")).toBeTruthy();

    await act(async () => slow.resolve(overviewFixture(5, { attendee_count: 49 })));
    expect(within(statsRow()).getByText("49")).toBeTruthy();
  });
});

describe("EventOverviewPage busy buttons", () => {
  beforeEach(() => {
    fetchEventOverview.mockReset();
    fetchTicketTypes.mockReset();
    fetchTicketTypes.mockResolvedValue([]);
    fetchEventOverview.mockResolvedValue(overviewFixture(5));
  });

  /** The dialog's primary button, focused as a keyboard user's is, pressed, with the request held in flight. */
  async function press(dialog: HTMLElement, name: string): Promise<HTMLElement> {
    const button = within(dialog).getByRole("button", { name });
    button.focus();
    fireEvent.click(button);
    await act(async () => {});
    return button;
  }

  it("shows the pinned note's Save busy on the button, which keeps its place and its label, with Cancel off and a second press ignored", async () => {
    const answer = deferred<void>();
    mockPatchEventNote.mockReturnValueOnce(answer.promise);
    renderPage();
    await loadedPage();
    fireEvent.click(screen.getByRole("button", { name: /Add a pinned note for staff/ }));
    const dialog = await screen.findByRole("dialog", { name: "Add pinned note" });
    fireEvent.change(within(dialog).getByPlaceholderText(/Short operational note/), { target: { value: "Doors at 9" } });

    const save = await press(dialog, "Save");
    expect(save.getAttribute("aria-busy")).toBe("true");
    expect(save.hasAttribute("disabled")).toBe(false);
    expect(save.textContent).toBe("Save");
    expect(document.activeElement).toBe(save);
    expect(isOff(within(dialog).getByRole("button", { name: "Cancel" }))).toBe(true);
    fireEvent.click(save);
    expect(mockPatchEventNote).toHaveBeenCalledTimes(1);

    await act(async () => answer.resolve());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("brings the pinned note's Save back, with its focus and what was typed, when the save fails", async () => {
    mockPatchEventNote.mockRejectedValueOnce(new Error("boom"));
    renderPage();
    await loadedPage();
    fireEvent.click(screen.getByRole("button", { name: /Add a pinned note for staff/ }));
    const dialog = await screen.findByRole("dialog", { name: "Add pinned note" });
    fireEvent.change(within(dialog).getByPlaceholderText(/Short operational note/), { target: { value: "Doors at 9" } });

    const save = await press(dialog, "Save");
    await waitFor(() => expect(save.getAttribute("aria-busy")).toBeNull());

    expect(document.activeElement).toBe(save);
    expect((within(dialog).getByPlaceholderText(/Short operational note/) as HTMLTextAreaElement).value).toBe("Doors at 9");
    expect(isOff(within(dialog).getByRole("button", { name: "Cancel" }))).toBe(false);
  });

  it("shows a contact's Add busy on the button, which keeps its place and its label", async () => {
    const answer = deferred<EventContactDto>();
    mockCreateEventContact.mockReturnValueOnce(answer.promise);
    renderPage();
    const section = await notesSection("Key contacts");
    fireEvent.click(within(section).getByRole("button", { name: "Add a key contact" }));
    const dialog = await screen.findByRole("dialog", { name: "Add contact" });
    fireEvent.change(within(dialog).getByLabelText("Name *"), { target: { value: "Jane Doe" } });

    const add = await press(dialog, "Add");
    expect(add.getAttribute("aria-busy")).toBe("true");
    expect(add.hasAttribute("disabled")).toBe(false);
    expect(add.textContent).toBe("Add");
    expect(document.activeElement).toBe(add);
    expect(isOff(within(dialog).getByRole("button", { name: "Cancel" }))).toBe(true);

    await act(async () => answer.reject(new Error("boom")));
    await waitFor(() => expect(add.getAttribute("aria-busy")).toBeNull());
    expect(document.activeElement).toBe(add);
  });

  it("keeps a contact's and a link's Add off until they have what they need", async () => {
    renderPage();
    const contacts = await notesSection("Key contacts");
    fireEvent.click(within(contacts).getByRole("button", { name: "Add a key contact" }));
    const contactDialog = await screen.findByRole("dialog", { name: "Add contact" });
    expect(isOff(within(contactDialog).getByRole("button", { name: "Add" }))).toBe(true);
    // Something typed, but no name yet.
    fireEvent.change(within(contactDialog).getByLabelText("Role"), { target: { value: "Security lead" } });
    expect(isOff(within(contactDialog).getByRole("button", { name: "Add" }))).toBe(true);
    fireEvent.change(within(contactDialog).getByLabelText("Name *"), { target: { value: "Jane Doe" } });
    expect(isOff(within(contactDialog).getByRole("button", { name: "Add" }))).toBe(false);
    fireEvent.click(within(contactDialog).getByRole("button", { name: "Cancel" }));

    const links = await notesSection("Links & files");
    fireEvent.click(within(links).getByRole("button", { name: "Add a link or file" }));
    const linkDialog = await screen.findByRole("dialog", { name: "Add link or file" });
    fireEvent.change(within(linkDialog).getByLabelText("Title *"), { target: { value: "Floor plan" } });
    expect(isOff(within(linkDialog).getByRole("button", { name: "Add" }))).toBe(true);
    fireEvent.change(within(linkDialog).getByLabelText("URL *"), { target: { value: "https://example.com/plan" } });
    expect(isOff(within(linkDialog).getByRole("button", { name: "Add" }))).toBe(false);
  });

  it("opens a link's Edit as the same dialog, pre-filled, and shows its Save busy on the button until the link is saved", async () => {
    const link = { id: "r1", title: "Venue floor plan", type: "link", url: "https://example.com/floor-plan", description: null, sort_order: 0 } satisfies EventResourceDto;
    fetchEventOverview.mockResolvedValue(overviewFixture(5, { resources: [link] }));
    const answer = deferred<EventResourceDto>();
    mockUpdateEventResource.mockReturnValueOnce(answer.promise);
    renderPage();
    const section = await notesSection("Links & files");
    fireEvent.click(within(section).getByRole("button", { name: "Edit Venue floor plan" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit link or file" });
    expect((within(dialog).getByLabelText("Title *") as HTMLInputElement).value).toBe("Venue floor plan");
    fireEvent.change(within(dialog).getByLabelText("Title *"), { target: { value: "Floor plan v2" } });

    const save = await press(dialog, "Save");
    expect(save.getAttribute("aria-busy")).toBe("true");
    expect(save.textContent).toBe("Save");
    expect(mockUpdateEventResource).toHaveBeenCalledWith("evt-1", "r1", {
      title: "Floor plan v2",
      type: "link",
      url: "https://example.com/floor-plan",
      description: null,
    });

    await act(async () => answer.resolve({ ...link, title: "Floor plan v2" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(within(await notesSection("Links & files")).getByText("Floor plan v2")).toBeTruthy();
  });

  it("shows a link's Add busy on the button, which keeps its place and its label", async () => {
    const answer = deferred<EventResourceDto>();
    mockCreateEventResource.mockReturnValueOnce(answer.promise);
    renderPage();
    const section = await notesSection("Links & files");
    fireEvent.click(within(section).getByRole("button", { name: "Add a link or file" }));
    const dialog = await screen.findByRole("dialog", { name: "Add link or file" });
    fireEvent.change(within(dialog).getByLabelText("Title *"), { target: { value: "Floor plan" } });
    fireEvent.change(within(dialog).getByLabelText("URL *"), { target: { value: "https://example.com/plan" } });

    const add = await press(dialog, "Add");
    expect(add.getAttribute("aria-busy")).toBe("true");
    expect(add.hasAttribute("disabled")).toBe(false);
    expect(add.textContent).toBe("Add");
    expect(document.activeElement).toBe(add);
    expect(isOff(within(dialog).getByRole("button", { name: "Cancel" }))).toBe(true);

    await act(async () => answer.reject(new Error("boom")));
    await waitFor(() => expect(add.getAttribute("aria-busy")).toBeNull());
  });
});

describe("EventOverviewPage: the Registrations row of the Setup checklist (D-B11)", () => {
  const registrationCounts = (pending: number, waitlist = 0, mode: RegistrationCountsDto["mode"] = "approval"): RegistrationCountsDto => ({
    mode,
    by_status: { awaiting_email: 2, pending, waitlist, accepted: 30, rejected: 1 },
    needs_decision: pending,
    oldest_waiting_at: pending > 0 ? "2026-10-23T10:14:00.000Z" : null,
  });
  const registrationRow = () => within(checklistCard()).queryByRole("link", { name: /^Registrations/ });

  beforeEach(() => {
    fetchEventOverview.mockReset();
    fetchEventOverview.mockResolvedValue(overviewFixture(5));
    fetchTicketTypes.mockReset();
    fetchTicketTypes.mockResolvedValue([]);
  });

  it("asks for attention and leads to the requests that wait for a decision, first among the rows that do", async () => {
    fetchRegistrationCounts.mockResolvedValue(registrationCounts(3, 2));
    renderPage();
    await loadedPage();

    const row = registrationRow() as HTMLElement;
    expect(row.getAttribute("href")).toBe("/admin/events/evt-1/registration?tab=requests&status=pending");
    expect(row.textContent).toContain("3 requests waiting for a decision. 2 on the waiting list.");
    expect(within(row).getByText("Needs attention")).toBeTruthy();
    expect(row.querySelector(".ti-clipboard-check")).not.toBeNull();
    // Problems come first, so what needs doing is never below the fold; this is the one row that does.
    expect(within(checklistCard()).getAllByRole("link")[0]).toBe(row);
    // The score counts it: the other four checks are done.
    expect(within(checklistCard()).getByText("4 of 5 done")).toBeTruthy();
    expect(fetchRegistrationCounts).toHaveBeenCalledWith("evt-1", expect.any(AbortSignal));
  });

  it("is done when no request waits, and leads to the tab", async () => {
    fetchRegistrationCounts.mockResolvedValue(registrationCounts(0));
    renderPage();
    await loadedPage();

    const row = registrationRow() as HTMLElement;
    expect(row.getAttribute("href")).toBe("/admin/events/evt-1/registration");
    expect(row.textContent).toContain("No requests waiting for a decision.");
    expect(within(row).getByText("Done")).toBeTruthy();
    expect(within(checklistCard()).getByText("5 of 5 done")).toBeTruthy();
    // Requests come before the attendees they become: first among the rows that are done.
    expect(within(checklistCard()).getAllByRole("link")[0]).toBe(row);
  });

  it("is not there while registration is off, whatever is left in the list", async () => {
    fetchRegistrationCounts.mockResolvedValue(registrationCounts(9, 0, null));
    renderPage();
    await loadedPage();

    expect(registrationRow()).toBeNull();
    expect(within(checklistCard()).getByText("4 of 4 done")).toBeTruthy();
  });

  it("is not there when the numbers cannot be read, and the page is whole", async () => {
    renderPage();
    await loadedPage();

    expect(registrationRow()).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(admittedLegendValue()).toBe("5");
  });

  it("says that the event holds more seats than its limit (D-B7), by the seats the overview counts and not by the heads", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(5, { attendee_count: 50, seats_in_use: 104 }));
    fetchRegistrationCounts.mockResolvedValue(registrationCounts(0));
    renderPage();
    await loadedPage();

    const row = registrationRow() as HTMLElement;
    expect(row.textContent).toContain("Over the limit: 104 seats taken, limit 100.");
    expect(within(row).getByText("Needs attention")).toBeTruthy();
  });

  it("says nothing of the limit while the seats are within it, whatever the heads", async () => {
    fetchEventOverview.mockResolvedValue(overviewFixture(5, { attendee_count: 50, seats_in_use: 100 }));
    fetchRegistrationCounts.mockResolvedValue(registrationCounts(0));
    renderPage();
    await loadedPage();

    expect(registrationRow()?.textContent).not.toContain("Over the limit");
  });

  it("takes the seats from the newest answer of the overview, never from the copy of the event the layout read once", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      // The layout's copy says the event is well within its limit; the overview, read again every 30 seconds, says otherwise.
      mockEventOverrides = { seats_in_use: 10 };
      fetchEventOverview.mockResolvedValue(overviewFixture(5, { seats_in_use: 104 }));
      fetchRegistrationCounts.mockResolvedValue(registrationCounts(0));
      renderPage();
      await waitFor(() => expect(registrationRow()?.textContent).toContain("Over the limit: 104 seats taken, limit 100."));

      fetchEventOverview.mockResolvedValue(overviewFixture(5, { seats_in_use: 90 }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      await waitFor(() => expect(registrationRow()?.textContent).not.toContain("Over the limit"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the page while the numbers of the requests are still on their way, and keeps refreshing it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fetchRegistrationCounts.mockImplementation(hangUntilAborted);
      renderPage();
      await loadedPage();
      expect(registrationRow()).toBeNull();
      expect(admittedLegendValue()).toBe("5");

      // A tick of the overview is applied whatever the read of the numbers is doing.
      fetchEventOverview.mockResolvedValue(overviewFixture(8));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      await waitFor(() => expect(admittedLegendValue()).toBe("8"));
      expect(registrationRow()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads the numbers again with every refresh of the page, and keeps the last ones when one read of them fails", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fetchRegistrationCounts.mockResolvedValue(registrationCounts(3));
      renderPage();
      await waitFor(() => expect(registrationRow()?.textContent).toContain("3 requests waiting"));

      fetchRegistrationCounts.mockResolvedValue(registrationCounts(1));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      await waitFor(() => expect(registrationRow()?.textContent).toContain("1 request waiting"));

      fetchRegistrationCounts.mockRejectedValue(new Error("a missed read"));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      await waitFor(() => expect(fetchRegistrationCounts).toHaveBeenCalledTimes(3));
      expect(registrationRow()?.textContent).toContain("1 request waiting");
    } finally {
      vi.useRealTimers();
    }
  });
});
