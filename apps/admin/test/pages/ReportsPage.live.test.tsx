// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes } from "react-router";
import { ReportsPage } from "../../src/pages/ReportsPage.js";
import type { EventReportsResponse } from "../../src/api/types.js";
import type { StreamCheckinEvent } from "../../src/hooks/useEventStream.js";
import {
  advanceTimers,
  connectionStateValue,
  deferred,
  hangUntilAborted,
  isOff,
  mockMatchMedia,
  renderWithToast,
} from "../test-utils.js";
import { LOAD_TIMEOUT_MESSAGE, SLOW_NOTICE_TEXT } from "../../src/utils/loading-timing.js";

const fetchEventReports = vi.fn();
const fetchTicketTypes = vi.fn();
const fetchEventWalletReports = vi.fn();
const fetchEventMailReports = vi.fn();
const fetchEventCustomFieldReports = vi.fn();
const exportEventReportsCsv = vi.fn();
const exportEventWalletReportsCsv = vi.fn();
const exportEventMailReportsCsv = vi.fn();
const exportEventCustomFieldReportsCsv = vi.fn();
const reportApiError = vi.fn();

// vi.mock factories are hoisted above this file's own top-level bindings, so the class referenced
// inside the factory below must go through vi.hoisted() - a plain top-level `class MockApiError`
// would throw "Cannot access 'MockApiError' before initialization" when the factory runs.
const { MockApiError } = vi.hoisted(() => {
  class MockApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }
  return { MockApiError };
});

let streamHandler: ((event: StreamCheckinEvent) => void) | null = null;
let activityChangedHandler: (() => void) | null = null;
// The event id the page last subscribed to the live stream with (undefined = it did not subscribe).
let streamEventId: string | undefined;
let mockArchivedAt: string | null = null;

let mockWalletEnabled = true;
let mockWalletAppleEnabled = true;
let mockWalletGoogleEnabled = true;
let mockWalletSamsungEnabled = true;

vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router")>();
  return {
    ...actual,
    // ReportsPage now reads the event (for its wallet platform toggles) from outlet context, same
    // as AttendeeDetailPage/AttendeesPage - this test renders it directly under MemoryRouter with
    // no ancestor route actually providing one, so the real useOutletContext would return
    // undefined. Both platforms enabled by default so existing tests (written before wallet
    // gating existed) keep seeing the Wallets tab unconditionally; getters (not captured values) so
    // a test can flip these mid-run and have the very next render see the new value.
    useOutletContext: () => ({
      event: {
        get archived_at() {
          return mockArchivedAt;
        },
        get wallet_enabled() {
          return mockWalletEnabled;
        },
        get wallet_apple_enabled() {
          return mockWalletAppleEnabled;
        },
        get wallet_google_enabled() {
          return mockWalletGoogleEnabled;
        },
        get wallet_samsung_enabled() {
          return mockWalletSamsungEnabled;
        },
      },
    }),
  };
});

vi.mock("../../src/hooks/useEventStream.js", () => ({
  useEventStream: (eventId: string | undefined, onCheckin: (event: StreamCheckinEvent) => void, onActivityChanged?: () => void) => {
    streamEventId = eventId;
    streamHandler = onCheckin;
    activityChangedHandler = onActivityChanged ?? null;
    return { connected: true, status: "connected" };
  },
}));

vi.mock("../../src/connection/ConnectionStateProvider.js", () => ({
  useConnectionState: () => connectionStateValue("connected", reportApiError),
}));

// react-apexcharts has no jsdom/ResizeObserver setup in this project (apps/admin/vitest.config.ts
// has no polyfill) - stub it so mounting WalletsReportsTab (rendered once the Wallets tab is
// clicked below) doesn't depend on a third-party charting library actually working in jsdom.
vi.mock("react-apexcharts", () => ({
  default: () => null,
}));

vi.mock("../../src/api/client.js", () => ({
  ApiError: MockApiError,
  fetchEventReports: (...args: unknown[]) => fetchEventReports(...args),
  fetchTicketTypes: (...args: unknown[]) => fetchTicketTypes(...args),
  exportEventReportsCsv: (...args: unknown[]) => exportEventReportsCsv(...args),
  eventReportsPrintUrl: (eventId: string) => `/api/admin/events/${eventId}/reports/export?format=pdf`,
  fetchEventWalletReports: (...args: unknown[]) => fetchEventWalletReports(...args),
  fetchEventMailReports: (...args: unknown[]) => fetchEventMailReports(...args),
  fetchEventCustomFieldReports: (...args: unknown[]) => fetchEventCustomFieldReports(...args),
  exportEventWalletReportsCsv: (...args: unknown[]) => exportEventWalletReportsCsv(...args),
  eventWalletReportsPrintUrl: (eventId: string) => `/api/admin/events/${eventId}/reports/export?format=pdf&report=wallets`,
  exportEventMailReportsCsv: (...args: unknown[]) => exportEventMailReportsCsv(...args),
  eventMailReportsPrintUrl: (eventId: string) => `/api/admin/events/${eventId}/reports/export?format=pdf&report=mail`,
  exportEventCustomFieldReportsCsv: (...args: unknown[]) => exportEventCustomFieldReportsCsv(...args),
  eventCustomFieldReportsPrintUrl: (eventId: string) =>
    `/api/admin/events/${eventId}/reports/export?format=pdf&report=customfields`,
}));

function reportFixture(
  admitted = 5,
  overrides: Partial<EventReportsResponse> = {},
): EventReportsResponse {
  return {
    timezone: "UTC",
    event: { id: "evt-1", title: "Demo Event", date: "2026-07-01T18:00:00.000Z", capacity: 100 },
    summary: {
      total_attendees: 10,
      admitted,
      no_shows: 10 - admitted,
      admission_rate_pct: Math.round((admitted / 10) * 1000) / 10,
      peak_hour: "14:00",
      peak_hour_count: admitted,
      companions_admitted: 0,
    },
    by_hour: [],
    by_ticket_type: [],
    admission_log: [],
    admission_log_truncated: false,
    admission_log_total: 0,
    by_rsvp_status: [],
    by_checkin_method: [],
    by_operator: [],
    ...overrides,
  };
}

function walletFixture(): import("../../src/api/types.js").EventWalletReportsResponse {
  return {
    total_attendees: 4,
    synced_at: null,
    passes_truncated: false,
    adoption: { got_pass: 2, got_pass_pct: 50, confirmed: 1, confirmed_pct: 50 },
    platform: { apple_only: 1, google_only: 0, both: 0 },
    // Real responses always carry all four bucket keys, summing to adoption.confirmed above (1
    // here) - an empty array would be an impossible response (bot review).
    registrations_per_attendee: {
      buckets: [
        { key: "1", count: 1, pct: 100, registrations: 1 },
        { key: "2", count: 0, pct: 0, registrations: 0 },
        { key: "3", count: 0, pct: 0, registrations: 0 },
        { key: "4_plus", count: 0, pct: 0, registrations: 0 },
      ],
      total: 1,
    },
    by_ticket_type: [],
    issued_by_day: [],
    time_to_wallet_tap: { average_days: null, buckets: [] },
    time_to_install_after_reminder: { eligible_count: 0, average_days: null, buckets: [] },
    admission_by_wallet: {
      with_wallet: { total: 1, admitted: 1, pct: 100 },
      without_wallet: { total: 3, admitted: 0, pct: 0 },
    },
    wallet_lifecycle: { active: 1, removed: 0, never_installed: 1 },
    pass_validity: { active: 2, voided: 0, expired: 0, failed: 0 },
    provider_state: { managed: 2, removed: 0 },
  };
}

const liveEvent: StreamCheckinEvent = {
  type: "checkin",
  attendeeId: "att-9",
  attendeeName: "Sam Guest",
  ticketType: null,
  admittedAt: "2026-06-01T11:00:00.000Z",
  operatorId: null,
  deviceLabel: null,
};

function renderPage(search = "") {
  return renderWithToast(
    <MemoryRouter initialEntries={[`/admin/events/evt-1/reports${search}`]}>
      <Routes>
        <Route path="/admin/events/:eventId/reports" element={<ReportsPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

function admittedValue(): string {
  const labels = Array.from(document.querySelectorAll(".stat-tile__label"));
  const admittedLabel = labels.find((el) => el.textContent === "Admitted");
  const value = admittedLabel?.closest(".stat-tile")?.querySelector(".stat-tile__value");
  return value?.textContent ?? "";
}

function noShowsValue(): string {
  const labels = Array.from(document.querySelectorAll(".stat-tile__label"));
  const label = labels.find((el) => el.textContent === "No-shows");
  const value = label?.closest(".stat-tile")?.querySelector(".stat-tile__value");
  return value?.textContent ?? "";
}

beforeEach(() => {
  fetchTicketTypes.mockResolvedValue([]);
  // ReportsPage's AdmissionLog now picks a table (desktop) or card list (mobile) via
  // useIsDesktop(), which reads window.matchMedia - jsdom doesn't implement it. Defaults to
  // desktop so existing table-shaped assertions keep working unchanged.
  mockMatchMedia(true);
  mockWalletEnabled = true;
  mockWalletAppleEnabled = true;
  mockWalletGoogleEnabled = true;
  mockWalletSamsungEnabled = true;
  mockArchivedAt = null;
  streamEventId = undefined;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  streamHandler = null;
  activityChangedHandler = null;
});

describe("ReportsPage — live SSE updates (ADR 0014)", () => {
  it("opens the live check-in stream for an active event, and not for an archived one (it takes no check-ins, and the stream answers it with a retried 403)", async () => {
    fetchEventReports.mockResolvedValue(reportFixture(5));
    renderPage();
    await waitFor(() => {
      expect(streamEventId).toBe("evt-1");
    });

    expect(await screen.findByLabelText("Live")).toBeTruthy();

    cleanup();
    streamEventId = "stale";
    mockArchivedAt = "2026-01-01T00:00:00.000Z";
    renderPage();
    await waitFor(() => {
      expect(streamEventId).toBeUndefined();
    });
    // Nothing is live on an archived event, so the hourly chart does not say it is.
    expect((await screen.findAllByText("Hourly admissions")).length).toBeGreaterThan(0);
    expect(screen.queryByLabelText("Live")).toBeNull();
  });

  it("always renders the live indicator next to the hourly chart", async () => {
    fetchEventReports.mockResolvedValue(reportFixture(5));
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("status", { name: "Live" })).toBeTruthy();
    });
  });

  it("bumps Admitted/No-shows optimistically on a live check-in, then reconciles from the server", async () => {
    // Fake timers so the 3s reconcile debounce doesn't depend on real wall-clock time - a
    // real-timer version of this test was flaky under the full suite's parallel load (passed
    // reliably alone, occasionally missed its window with 160+ other files running).
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      // The reconciled fixture (7) is deliberately different from the optimistic bump's result
      // (5+1=6) - representing the server having observed more admissions than this client's own
      // SSE delivery did - so the final assertion can only pass if the reconcile fetch's data
      // actually replaced the optimistic guess, not merely if the guess happened to match.
      fetchEventReports.mockResolvedValueOnce(reportFixture(5)).mockResolvedValue(reportFixture(7));
      renderPage();

      await waitFor(() => {
        expect(admittedValue()).toBe("5");
      });
      expect(noShowsValue()).toBe("5");

      act(() => {
        streamHandler?.(liveEvent);
      });

      await waitFor(() => {
        expect(admittedValue()).toBe("6");
      });
      expect(noShowsValue()).toBe("4");

      // The debounced reconcile fetch replaces the optimistic guess with the server's real count -
      // 7, not 6, proving this assertion actually observed the reconciled fetch rather than just
      // re-confirming the optimistic bump from before.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });

      await waitFor(() => {
        expect(fetchEventReports).toHaveBeenCalledTimes(2);
        expect(admittedValue()).toBe("7");
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("reconciles from the server when an item is issued, returned or revoked: the companions on site change with no check-in to bump anything", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fetchEventReports
        .mockResolvedValueOnce(reportFixture(5))
        .mockResolvedValue(reportFixture(5, { summary: { ...reportFixture(5).summary, companions_admitted: 1 } }));
      renderPage();

      await waitFor(() => {
        expect(admittedValue()).toBe("5");
      });
      expect(screen.queryByText(/People on site/)).toBeNull();
      expect(activityChangedHandler).not.toBeNull();

      act(() => {
        activityChangedHandler?.();
      });
      // Nothing is bumped on the spot: an item is no check-in. The numbers are the server's once the debounce is over.
      expect(admittedValue()).toBe("5");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });

      await waitFor(() => {
        expect(fetchEventReports).toHaveBeenCalledTimes(2);
        expect(screen.getByText(/People on site: 6 \(5 guests and 1 companion\)\./)).toBeTruthy();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("reconciles within 3 seconds of the first signal while more keep coming: a steady stream of items does not postpone it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fetchEventReports
        .mockResolvedValueOnce(reportFixture(5))
        .mockResolvedValue(reportFixture(5, { summary: { ...reportFixture(5).summary, companions_admitted: 1 } }));
      renderPage();
      await waitFor(() => {
        expect(admittedValue()).toBe("5");
      });

      act(() => {
        activityChangedHandler?.();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      act(() => {
        activityChangedHandler?.();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      act(() => {
        activityChangedHandler?.();
      });
      // One second is left to reach 3 seconds from the first signal. A timer restarted by every signal would still have two to go.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });

      // Checked at once, not inside `waitFor`, which waits longer than the two seconds the restarted timer would still need.
      expect(fetchEventReports).toHaveBeenCalledTimes(2);
      await waitFor(() => {
        expect(screen.getByText(/People on site: 6 \(5 guests and 1 companion\)\./)).toBeTruthy();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets a reconcile that is on its way finish while more signals fall due, and reads once more after it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const withCompanions = (companions: number) => reportFixture(5, { summary: { ...reportFixture(5).summary, companions_admitted: companions } });
      const slow = deferred<EventReportsResponse>();
      fetchEventReports.mockResolvedValueOnce(reportFixture(5)).mockReturnValueOnce(slow.promise).mockResolvedValue(withCompanions(2));
      renderPage();
      await waitFor(() => {
        expect(admittedValue()).toBe("5");
      });

      act(() => {
        activityChangedHandler?.();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });
      // The read is on its way and the server is slow.
      expect(fetchEventReports).toHaveBeenCalledTimes(2);
      const onItsWay = fetchEventReports.mock.calls[1]?.[1] as AbortSignal;

      // More activity, and its timer falls due while that read has still not answered: it neither starts another nor cancels this one.
      act(() => {
        activityChangedHandler?.();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });
      expect(fetchEventReports).toHaveBeenCalledTimes(2);
      expect(onItsWay.aborted).toBe(false);

      await act(async () => slow.resolve(withCompanions(1)));
      await waitFor(() => {
        expect(screen.getByText(/People on site: 6 \(5 guests and 1 companion\)\./)).toBeTruthy();
      });

      // The signal that had to wait gets its read, after the timer.
      expect(fetchEventReports).toHaveBeenCalledTimes(2);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });
      expect(fetchEventReports).toHaveBeenCalledTimes(3);
      await waitFor(() => {
        expect(screen.getByText(/People on site: 7 \(5 guests and 2 companions\)\./)).toBeTruthy();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels the reconcile that is on its way when the page is left, and starts no other after it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const slow = deferred<EventReportsResponse>();
      fetchEventReports.mockResolvedValueOnce(reportFixture(5)).mockReturnValueOnce(slow.promise).mockResolvedValue(reportFixture(5));
      renderPage();
      await waitFor(() => {
        expect(admittedValue()).toBe("5");
      });
      act(() => {
        activityChangedHandler?.();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });
      const onItsWay = fetchEventReports.mock.calls[1]?.[1] as AbortSignal;
      // A signal waits for that read, and the page is left before the read answers.
      act(() => {
        activityChangedHandler?.();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });

      cleanup();
      expect(onItsWay.aborted).toBe(true);
      await act(async () => slow.resolve(reportFixture(5)));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6_000);
      });

      expect(fetchEventReports).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("deduplicates a repeated SSE delivery of the same admit instead of double-counting it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fetchEventReports.mockResolvedValueOnce(reportFixture(5)).mockResolvedValue(reportFixture(6));
      renderPage();

      await waitFor(() => {
        expect(admittedValue()).toBe("5");
      });

      act(() => {
        streamHandler?.(liveEvent);
        streamHandler?.(liveEvent);
      });

      await waitFor(() => {
        expect(admittedValue()).toBe("6");
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });

      await waitFor(() => {
        expect(fetchEventReports).toHaveBeenCalledTimes(2);
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("clamps the admission log back to the last real page when a reconcile shrinks it out from under a page 2+ view", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const bigLog = Array.from({ length: 51 }, (_, i) => ({
        attendee_id: `att-${i + 1}`,
        name: `Guest ${i + 1}`,
        email: `guest-${i + 1}@example.com`,
        ticket_type: null,
        admitted_at: "2026-06-01T10:00:00.000Z",
        operator_user_id: null,
        operator_display_name: null,
        operator_email: null,
        device_id: null,
        items: [],
      }));
      const smallLog = bigLog.slice(0, 3);
      fetchEventReports
        .mockResolvedValueOnce(reportFixture(51, { admission_log: bigLog, admission_log_total: 51 }))
        .mockResolvedValue(reportFixture(3, { admission_log: smallLog, admission_log_total: 3 }));
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Guest 1")).toBeTruthy();
      });
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
      await waitFor(() => {
        expect(screen.getByText("Guest 51")).toBeTruthy();
      });

      act(() => {
        streamHandler?.(liveEvent);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });

      // The reconciled data only has 3 rows (1 page) - page 2 no longer exists. Without the
      // clamp this would slice past the end and show the empty-filter message despite Guest 1
      // still being right there on the only page that does exist.
      await waitFor(() => {
        expect(fetchEventReports).toHaveBeenCalledTimes(2);
        expect(screen.getByText("Guest 1")).toBeTruthy();
      });
      expect(screen.queryByText("No admissions match the filter.")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("steps Previous from the clamped page after a reconcile leaves page ahead of safePage", async () => {
    // 250 rows @ 50/page → 5 pages. After reconcile to 60 rows → 2 pages, raw page stays 5
    // while the footer shows safePage=2. Previous must use safePage so one click reaches page 1.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const bigLog = Array.from({ length: 250 }, (_, i) => ({
        attendee_id: `att-${i + 1}`,
        name: `Guest ${i + 1}`,
        email: `guest-${i + 1}@example.com`,
        ticket_type: null,
        admitted_at: "2026-06-01T10:00:00.000Z",
        operator_user_id: null,
        operator_display_name: null,
        operator_email: null,
        device_id: null,
        items: [],
      }));
      const mediumLog = bigLog.slice(0, 60);
      fetchEventReports
        .mockResolvedValueOnce(reportFixture(250, { admission_log: bigLog, admission_log_total: 250 }))
        .mockResolvedValue(reportFixture(60, { admission_log: mediumLog, admission_log_total: 60 }));
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Guest 1")).toBeTruthy();
      });
      expect(screen.getByText("Page 1 of 5")).toBeTruthy();
      for (let i = 0; i < 4; i += 1) {
        fireEvent.click(screen.getByRole("button", { name: "Next" }));
      }
      await waitFor(() => {
        expect(screen.getByText("Page 5 of 5")).toBeTruthy();
        expect(screen.getByText("Guest 201")).toBeTruthy();
      });

      act(() => {
        streamHandler?.(liveEvent);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });

      await waitFor(() => {
        expect(fetchEventReports).toHaveBeenCalledTimes(2);
        expect(screen.getByText("Page 2 of 2")).toBeTruthy();
        expect(screen.getByText("Guest 51")).toBeTruthy();
      });

      fireEvent.click(screen.getByRole("button", { name: "Previous" }));
      await waitFor(() => {
        expect(screen.getByText("Page 1 of 2")).toBeTruthy();
        expect(screen.getByText("Guest 1")).toBeTruthy();
      });
      expect(screen.queryByText("Guest 51")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels a pending reconcile timer when the viewed event changes, instead of letting it fire against the old event later (#587 review)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fetchEventReports.mockImplementation(async (eventId: string) =>
        reportFixture(5, {
          event: { id: eventId, title: "Demo Event", date: "2026-07-01T18:00:00.000Z", capacity: 100 },
        }),
      );
      // createMemoryRouter + RouterProvider (not the plain <MemoryRouter> renderPage() uses), so
      // router.navigate() can change the :eventId param in place without remounting ReportsPage -
      // the same in-SPA navigation the bug this guards against actually happens on.
      const router = createMemoryRouter(
        [{ path: "/admin/events/:eventId/reports", element: <ReportsPage /> }],
        { initialEntries: ["/admin/events/evt-a/reports"] },
      );
      renderWithToast(<RouterProvider router={router} />);

      await waitFor(() => {
        expect(fetchEventReports).toHaveBeenCalledWith("evt-a", expect.anything());
      });

      // Arms a 3s reconcile timer scoped to evt-a.
      act(() => {
        streamHandler?.(liveEvent);
      });

      await router.navigate("/admin/events/evt-b/reports");
      await waitFor(() => {
        expect(fetchEventReports).toHaveBeenCalledWith("evt-b", expect.anything());
      });
      fetchEventReports.mockClear();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });

      // If the evt-a timer had survived the switch, this advance would fire a stale
      // fetchEventReports("evt-a") call whose result could silently overwrite evt-b's data.
      expect(fetchEventReports).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses clear empty-state markers when an admission has no device or issued items", async () => {
    const data = reportFixture(1, {
      admission_log: [{
        attendee_id: "att-empty",
        name: "No Device Guest",
        email: "guest@example.com",
        ticket_type: null,
        admitted_at: "2026-06-01T10:00:00.000Z",
        operator_user_id: null,
        operator_display_name: null,
        operator_email: null,
        device_id: null,
        items: [],
      }],
      admission_log_total: 1,
    });
    data.summary.peak_hour = null;
    data.summary.peak_hour_count = 0;
    fetchEventReports.mockResolvedValue(data);

    renderPage();

    await screen.findByText("No Device Guest");
    const table = document.querySelector(".table");
    expect(table).toBeTruthy();
    expect(within(table!).getByText("No Device Guest")).toBeTruthy();
    // Operator is never blank - it shows "(No operator)" instead of "-" - so only the empty
    // Items cell renders the "-" marker now (Device, when unset, renders no fallback at all;
    // it's just omitted as a secondary annotation next to the operator label).
    expect(within(table!).getByText("(No operator)")).toBeTruthy();
    expect(within(table!).getAllByText("-")).toHaveLength(1);
  });

  it("uses the same empty-state markers in the admission table on a narrow screen", async () => {
    mockMatchMedia(false);
    fetchEventReports.mockResolvedValue(
      reportFixture(1, {
        admission_log: [
          {
            attendee_id: "att-mobile-empty",
            name: "Mobile Guest",
            email: "mobile@example.com",
            ticket_type: null,
            admitted_at: "2026-06-01T10:00:00.000Z",
            operator_user_id: null,
            operator_display_name: null,
            operator_email: null,
            device_id: null,
            items: [],
          },
        ],
        admission_log_total: 1,
      }),
    );

    renderPage();

    await screen.findByText("Mobile Guest");
    const cards = document.querySelector(".reports-log-box");
    expect(cards).not.toBeNull();
    // Same reasoning as the desktop table test above - operator always shows "(No operator)"
    // instead of "-", so only the empty Items marker remains.
    expect(within(cards as HTMLElement).getByText("(No operator)")).toBeTruthy();
    expect(within(cards as HTMLElement).getAllByText("-")).toHaveLength(1);
  });

  it("shows the empty admission-log state on desktop and mobile when the log has no rows", async () => {
    // Page-level empty ("No check-ins yet") only when admitted === 0. AdmissionLog's own
    // empty copy needs admitted > 0 with an empty log payload.
    fetchEventReports.mockResolvedValue(
      reportFixture(3, { admission_log: [], admission_log_total: 3 }),
    );
    renderPage();
    expect(await screen.findByText("No admissions yet")).toBeTruthy();

    cleanup();
    mockMatchMedia(false);
    fetchEventReports.mockResolvedValue(
      reportFixture(3, { admission_log: [], admission_log_total: 3 }),
    );
    renderPage();
    expect(await screen.findByText("No admissions yet")).toBeTruthy();
    expect(document.querySelector(".reports-log-cards")).toBeNull();
  });

  it("shows No matches when ticket-type filters exclude every admission", async () => {
    fetchEventReports.mockResolvedValue(
      reportFixture(1, {
        by_ticket_type: [
          { key: "vip", type: "VIP", color: "purple", total: 1, admitted: 1, admission_pct: 100 },
          { key: "standard", type: "Standard", color: "gray", total: 1, admitted: 0, admission_pct: 0 },
        ],
        admission_log: [
          {
            attendee_id: "att-vip",
            name: "Vip Guest",
            email: "vip@example.com",
            ticket_type: "vip",
            admitted_at: "2026-06-01T10:00:00.000Z",
            operator_user_id: null,
            operator_display_name: null,
            operator_email: null,
            device_id: null,
            items: ["Badge"],
          },
        ],
        admission_log_total: 1,
      }),
    );

    renderPage();
    await screen.findByText("Vip Guest");

    fireEvent.click(screen.getByRole("button", { name: /Filters/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Filter by ticket type,/ }));
    fireEvent.click(screen.getByRole("button", { name: "Standard" }));

    expect(await screen.findByText("No matches")).toBeTruthy();
    expect(screen.queryByText("Vip Guest")).toBeNull();
  });
});

describe("ReportsPage: people on site (the companions let in with their guests)", () => {
  const withCompanions = (admitted: number, companions: number) =>
    reportFixture(admitted, { summary: { ...reportFixture(admitted).summary, companions_admitted: companions } });
  const sentence = () => document.querySelector(".reports-people-on-site")?.textContent ?? null;

  it("says nothing of companions while none has been let in: the figures look as they always did", async () => {
    fetchEventReports.mockResolvedValue(reportFixture(5));

    renderPage();

    await waitFor(() => expect(admittedValue()).toBe("5"));
    expect(sentence()).toBeNull();
    expect(screen.queryByText(/People on site/)).toBeNull();
  });

  it("adds one sentence under the figures: the guests and the companions, and how many of each", async () => {
    fetchEventReports.mockResolvedValue(withCompanions(5, 2));

    renderPage();

    await waitFor(() => expect(sentence()).toBe("People on site: 7 (5 guests and 2 companions)."));
    // The figures stay on the guests.
    expect(admittedValue()).toBe("5");
    expect(noShowsValue()).toBe("5");
  });

  it("says 'guest' and 'companion' for one of each", async () => {
    fetchEventReports.mockResolvedValue(withCompanions(1, 1));

    renderPage();

    await waitFor(() => expect(sentence()).toBe("People on site: 2 (1 guest and 1 companion)."));
  });

  it("counts a guest who has just checked in, before the report is read again", async () => {
    fetchEventReports.mockResolvedValue(withCompanions(5, 2));
    renderPage();
    await waitFor(() => expect(sentence()).toBe("People on site: 7 (5 guests and 2 companions)."));

    act(() => {
      streamHandler?.(liveEvent);
    });

    await waitFor(() => expect(sentence()).toBe("People on site: 8 (6 guests and 2 companions)."));
  });
});

describe("ReportsPage — Wallets tab", () => {
  /** Clicks the Wallets tab and waits for the switch to genuinely settle - the initial
   * admissions-tab fetch (fired on mount, independent of anything below) has resolved, the wallet
   * fetch has fired, and the tab's own aria-selected state reflects the switch. Root-caused via a
   * CI-only failure (passed locally every time, failed repeatedly on GitHub's own runner): every
   * test below used to click Wallets immediately after renderPage(), leaving the still-in-flight
   * admissions fetch's own pending state update racing the tab switch under CI's heavier
   * scheduling contention - a race this project's local dev machine never reproduced. Settling the
   * first fetch before triggering the second state transition removes that overlap entirely. */
  async function clickWalletsTab() {
    await waitFor(() => expect(fetchEventReports).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("tab", { name: "Wallets" }));
    await waitFor(() => {
      expect(fetchEventWalletReports).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("tab", { name: "Wallets", selected: true })).toBeTruthy();
    });
  }

  it("mounts WalletsReportsTab and fetches wallet data once the Wallets tab is clicked", async () => {
    fetchEventReports.mockResolvedValue(reportFixture(5));
    fetchEventWalletReports.mockResolvedValue(walletFixture());
    renderPage();

    expect(fetchEventWalletReports).not.toHaveBeenCalled();
    await clickWalletsTab();
  });

  it("does not refetch wallet data when switching tabs away and back (display:contents keeps it mounted)", async () => {
    fetchEventReports.mockResolvedValue(reportFixture(5));
    fetchEventWalletReports.mockResolvedValue(walletFixture());
    renderPage();

    await clickWalletsTab();

    fireEvent.click(screen.getByRole("tab", { name: "Event day" }));
    fireEvent.click(screen.getByRole("tab", { name: "Wallets" }));

    // A brief tick for any accidental re-fetch to have fired.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchEventWalletReports).toHaveBeenCalledTimes(1);
  });

  it("exports the wallets CSV, not the admissions CSV, while the Wallets tab is active", async () => {
    fetchEventReports.mockResolvedValue(reportFixture(5));
    fetchEventWalletReports.mockResolvedValue(walletFixture());
    // mockReset (not just a fresh mockResolvedValue) - clearAllMocks in afterEach doesn't touch a
    // mock's queued *Once implementations or its persistent default, only call history, so a full
    // reset here guarantees this test's own setup can't be shadowed by whatever an earlier test
    // left behind.
    exportEventWalletReportsCsv.mockReset().mockResolvedValue(undefined);
    renderPage();

    await clickWalletsTab();

    fireEvent.click(screen.getByRole("button", { name: /Export/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Spreadsheet/ }));

    await waitFor(() => expect(exportEventWalletReportsCsv).toHaveBeenCalledTimes(1));
  });

  it("exports the admissions CSV on the default Event day tab, not the wallets one", async () => {
    fetchEventReports.mockResolvedValue(reportFixture(5));
    renderPage();
    await waitFor(() => expect(fetchEventReports).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: /Export/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Spreadsheet/ }));

    await waitFor(() => expect(exportEventReportsCsv).toHaveBeenCalledTimes(1));
    expect(fetchEventWalletReports).not.toHaveBeenCalled();
  });

  it("shows a generic toast when the wallets CSV export throws a non-ApiError", async () => {
    fetchEventReports.mockResolvedValue(reportFixture(5));
    fetchEventWalletReports.mockResolvedValue(walletFixture());
    // mockReset, not mockRejectedValueOnce alone - see the identical comment on the CSV-export
    // test above.
    exportEventWalletReportsCsv.mockReset().mockRejectedValueOnce(new TypeError("network down"));
    renderPage();

    await clickWalletsTab();

    fireEvent.click(screen.getByRole("button", { name: /Export/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Spreadsheet/ }));

    // Matches AdminPages.errors.test.tsx's own proven-reliable pattern for this exact scenario
    // (toasts a generic export failure for a non-API error) - getByTestId + textContent + toMatch
    // inside waitFor, not findByText.
    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Export failed/);
    });
  });

  it("reports the API error status and toasts the export-failed message when the wallets CSV export fails with an ApiError", async () => {
    fetchEventReports.mockResolvedValue(reportFixture(5));
    fetchEventWalletReports.mockResolvedValue(walletFixture());
    // mockReset, not mockRejectedValueOnce alone - see the identical comment on the CSV-export
    // test above.
    exportEventWalletReportsCsv.mockReset().mockRejectedValueOnce(new MockApiError(500, "boom"));
    renderPage();

    await clickWalletsTab();

    fireEvent.click(screen.getByRole("button", { name: /Export/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Spreadsheet/ }));

    // reportApiError is only called inside the `err instanceof ApiError` branch of
    // handleExportCsv's catch block, before either the toast or the 401 redirect - checking it
    // first gives a direct signal on whether that branch was even entered, rather than only
    // seeing the toast's own (possibly generic-branch) text.
    await waitFor(() => {
      expect(reportApiError).toHaveBeenCalledWith(500);
    });
    // Status 500 with no known code falls through operatorApiErrorMessage's own safety checks to
    // its fallback argument, which handleExportCsv now shares with the non-ApiError branch below
    // (fix(admin) 2fcf00c0 deduped the two so an API error and a generic failure read identically) -
    // this and the non-ApiError test above intentionally converge on the same toast text; what
    // differs is that reportApiError fires only for the ApiError case, asserted above.
    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Export failed\./);
    });
  });

  it("opens the wallets PDF print URL, not the admissions one, while the Wallets tab is active", async () => {
    fetchEventReports.mockResolvedValue(reportFixture(5));
    fetchEventWalletReports.mockResolvedValue(walletFixture());
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    renderPage();

    await clickWalletsTab();

    fireEvent.click(screen.getByRole("button", { name: /Export/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /PDF/ }));

    expect(openSpy).toHaveBeenCalledWith(
      expect.stringContaining("report=wallets"),
      "_blank",
      "noopener,noreferrer",
    );
  });
});

describe("ReportsPage — wallet platform gating", () => {
  it("omits the Wallets tab entirely when the event has wallet_enabled=false", async () => {
    mockWalletEnabled = false;
    fetchEventReports.mockResolvedValue(reportFixture(5));
    renderPage();

    await waitFor(() => expect(fetchEventReports).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("tab", { name: "Wallets" })).toBeNull();
  });

  it("omits the Wallets tab when every individual platform (apple/google/samsung) is disabled, even with wallet_enabled=true", async () => {
    mockWalletAppleEnabled = false;
    mockWalletGoogleEnabled = false;
    mockWalletSamsungEnabled = false;
    fetchEventReports.mockResolvedValue(reportFixture(5));
    renderPage();

    await waitFor(() => expect(fetchEventReports).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("tab", { name: "Wallets" })).toBeNull();
  });

  it("keeps the Wallets tab when only one platform is enabled", async () => {
    mockWalletGoogleEnabled = false;
    fetchEventReports.mockResolvedValue(reportFixture(5));
    renderPage();

    await waitFor(() => expect(fetchEventReports).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("tab", { name: "Wallets" })).toBeTruthy();
  });

  // Regression (CodeRabbit review): this tab used to be gated by walletPlatforms.any, which is
  // deliberately Apple/Google only (real pass-lifecycle actions elsewhere in the admin can't
  // apply to Samsung) - that made the tab entirely unreachable for a Samsung-only event even
  // though it reads real per-attendee Samsung data the same way it already does for Apple/Google.
  it("keeps the Wallets tab reachable when only Samsung is enabled, even with Apple and Google both off", async () => {
    mockWalletAppleEnabled = false;
    mockWalletGoogleEnabled = false;
    fetchEventReports.mockResolvedValue(reportFixture(5));
    renderPage();

    await waitFor(() => expect(fetchEventReports).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("tab", { name: "Wallets" })).toBeTruthy();
  });

  it("redirects a stale ?tab=wallets link back to Event day when wallets are disabled for the event", async () => {
    mockWalletEnabled = false;
    fetchEventReports.mockResolvedValue(reportFixture(5));
    renderWithToast(
      <MemoryRouter initialEntries={["/admin/events/evt-1/reports?tab=wallets"]}>
        <Routes>
          <Route path="/admin/events/:eventId/reports" element={<ReportsPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Event day", selected: true })).toBeTruthy();
    });
    expect(screen.queryByRole("tab", { name: "Wallets" })).toBeNull();
    expect(fetchEventWalletReports).not.toHaveBeenCalled();
  });
});

const placeholder = () => screen.queryByRole("status", { name: "Loading the report" });
const eventDayRegion = () => screen.getByRole("region", { name: "Event day report" });

describe("ReportsPage: what the page does not read", () => {
  it("says there is no event when the route has none, without reading anything", () => {
    renderWithToast(
      <MemoryRouter initialEntries={["/admin/reports"]}>
        <Routes>
          <Route path="/admin/reports" element={<ReportsPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText("Missing event.")).toBeTruthy();
    expect(fetchEventReports).not.toHaveBeenCalled();
  });

  it("says there is no capacity set on the total attendees tile when the event has none", async () => {
    fetchEventReports.mockResolvedValue(
      reportFixture(5, { event: { id: "evt-1", title: "Demo Event", date: "2026-07-01T18:00:00.000Z", capacity: null } }),
    );
    renderPage();
    await waitFor(() => expect(admittedValue()).toBe("5"));
    expect(screen.getByText("No capacity set")).toBeTruthy();
  });
});

describe("ReportsPage: the first read of Event day", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    fetchEventReports.mockReset();
    // A read that a test has not set up hangs, instead of answering with nothing.
    fetchEventReports.mockImplementation(hangUntilAborted as never);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("holds the report's room invisibly for 200ms, then draws grey cards with their real titles, and says it is taking longer after 8 seconds", async () => {
    renderPage();
    await advanceTimers(0);

    const held = placeholder() as HTMLElement;
    expect(held.classList.contains("at-loading-hold")).toBe(true);
    for (const title of ["Total attendees", "Admitted", "No-shows", "Peak hour", "Hourly admissions", "By ticket type", "Check-in details", "Attendance confirmation", "Check-in method", "By operator", "Admission log"]) {
      expect(within(held).getByText(title)).toBeTruthy();
    }
    // The shapes are decoration; nothing claims that there are no check-ins; there is nothing to export yet.
    expect(held.querySelector(".reports-skeleton")?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.queryByText("No check-ins yet")).toBeNull();
    expect(isOff(screen.getByRole("button", { name: /Export/ }))).toBe(true);
    await advanceTimers(200);
    expect((placeholder() as HTMLElement).classList.contains("at-loading-hold")).toBe(false);
    await advanceTimers(7_799);
    expect(screen.queryByText(SLOW_NOTICE_TEXT)).toBeNull();
    await advanceTimers(1);
    expect(screen.getByText(SLOW_NOTICE_TEXT)).toBeTruthy();
  });

  it("never draws the placeholder for an answer that comes within 200ms", async () => {
    fetchEventReports.mockResolvedValueOnce(reportFixture(5));
    renderPage();
    await advanceTimers(0);

    expect(placeholder()).toBeNull();
    expect(admittedValue()).toBe("5");
    expect(isOff(screen.getByRole("button", { name: /Export/ }))).toBe(false);
  });

  it("fades the report in where the placeholder was once the read has answered, and the empty state too when nothing has been admitted", async () => {
    const answer = deferred<EventReportsResponse>();
    fetchEventReports.mockReturnValueOnce(answer.promise);
    renderPage();
    await advanceTimers(0);
    expect((placeholder() as HTMLElement).closest(".at-fade-in")).toBeNull();

    await act(async () => answer.resolve(reportFixture(5)));
    await advanceTimers(500);
    expect(placeholder()).toBeNull();
    expect(document.querySelector(".reports-stats-grid")?.closest(".reports-eventday__ready.at-fade-in")).not.toBeNull();
    cleanup();

    fetchEventReports.mockResolvedValueOnce(reportFixture(0));
    renderPage();
    await advanceTimers(0);
    expect(screen.getByText("No check-ins yet").closest(".reports-eventday__ready.at-fade-in")).not.toBeNull();
  });

  it("ends in an error after 30 seconds, with a Retry that stays on screen, busy, with its focus, and hands the focus to Event day's region when it works", async () => {
    fetchEventReports.mockImplementationOnce(hangUntilAborted as never);
    renderPage();
    await advanceTimers(0);
    await advanceTimers(30_000);
    await advanceTimers(0);
    expect(screen.getByRole("alert").textContent).toContain(LOAD_TIMEOUT_MESSAGE);
    expect(screen.getByRole("alert").textContent).toContain("Could not load report");
    expect(isOff(screen.getByRole("button", { name: /Export/ }))).toBe(true);

    const answer = deferred<EventReportsResponse>();
    fetchEventReports.mockReturnValueOnce(answer.promise);
    const retry = screen.getByRole("button", { name: "Retry" });
    retry.focus();
    fireEvent.click(retry);
    await advanceTimers(500);
    expect(retry.getAttribute("aria-busy")).toBe("true");
    expect(retry.hasAttribute("disabled")).toBe(false);
    expect(document.activeElement).toBe(retry);
    expect(screen.getByRole("alert").textContent).toContain(LOAD_TIMEOUT_MESSAGE);
    expect(placeholder()).toBeNull();

    await act(async () => answer.resolve(reportFixture(5)));
    await advanceTimers(500);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(admittedValue()).toBe("5");
    expect(document.activeElement).toBe(eventDayRegion());
  });

  it("announces a Retry that fails again with the same message: the message is mounted afresh in its live region", async () => {
    fetchEventReports.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline"));
    renderPage();
    await advanceTimers(0);

    const first = screen.getByText("Could not load report data.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await advanceTimers(500);
    // The 400ms minimum of the busy Retry ends in a timer that is set when the answer is in.
    await advanceTimers(400);

    expect(screen.getByText("Could not load report data.")).not.toBe(first);
  });

  it("says the viewer has no access on a 403, with a Retry, and tells the connection state", async () => {
    fetchEventReports.mockRejectedValueOnce(new MockApiError(403, "forbidden"));
    renderPage();
    await advanceTimers(0);

    expect(screen.getByRole("alert").textContent).toContain("You do not have access to this event.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(reportApiError).toHaveBeenCalledWith(403);
  });

  it("hands the browser to the login page on a 401, instead of flashing an error first", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, pathname: "/admin/events/evt-1/reports" });
    fetchEventReports.mockRejectedValueOnce(new MockApiError(401, "unauthenticated"));
    renderPage();
    await advanceTimers(0);

    expect(assign).toHaveBeenCalledWith("/login?next=%2Fadmin%2Fevents%2Fevt-1%2Freports");
    expect(reportApiError).toHaveBeenCalledWith(401);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("starts from the answer when a Retry works, without the live check-ins that were counted while the page was in error, and cancels the refresh they scheduled", async () => {
    fetchEventReports.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(reportFixture(5));
    renderPage();
    await advanceTimers(0);
    expect(screen.getByRole("alert")).toBeTruthy();

    // A live check-in arrives while the read has failed: it is counted, and a refresh is scheduled for 3 seconds on.
    act(() => {
      streamHandler?.(liveEvent);
    });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await advanceTimers(500);
    expect(admittedValue()).toBe("5");

    await advanceTimers(5_000);
    expect(fetchEventReports).toHaveBeenCalledTimes(2);
    expect(admittedValue()).toBe("5");
  });

  it("is a fresh page for another event, with a placeholder instead of the previous event's numbers", async () => {
    fetchEventReports.mockImplementation(async (eventId: string) => {
      if (eventId === "evt-b") return new Promise<never>(() => {});
      return reportFixture(5);
    });
    const router = createMemoryRouter([{ path: "/admin/events/:eventId/reports", element: <ReportsPage /> }], {
      initialEntries: ["/admin/events/evt-a/reports"],
    });
    renderWithToast(<RouterProvider router={router} />);
    await advanceTimers(0);
    expect(admittedValue()).toBe("5");

    await act(async () => {
      await router.navigate("/admin/events/evt-b/reports");
    });
    await advanceTimers(0);

    expect(placeholder()).not.toBeNull();
    expect(admittedValue()).toBe("");
  });
});

describe("ReportsPage: the export", () => {
  beforeEach(() => {
    fetchEventReports.mockReset();
    fetchEventReports.mockResolvedValue(reportFixture(5));
    exportEventReportsCsv.mockReset();
  });

  /** Opens the menu with the keyboard's focus on its trigger, and presses CSV. */
  async function pressCsv(): Promise<HTMLElement> {
    const trigger = screen.getByRole("button", { name: /Export/ });
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: /Spreadsheet/ }));
    await act(async () => {});
    return trigger;
  }

  it("shows a CSV export at work on the Export button, which keeps its place, and keeps the menu shut until the file is in", async () => {
    const file = deferred<void>();
    exportEventReportsCsv.mockReturnValueOnce(file.promise);
    renderPage();
    await waitFor(() => expect(admittedValue()).toBe("5"));

    const trigger = await pressCsv();
    expect(trigger.getAttribute("aria-busy")).toBe("true");
    expect(trigger.hasAttribute("disabled")).toBe(false);
    expect(trigger.textContent).toContain("Export");
    expect(document.activeElement).toBe(trigger);
    // A second press does not open the menu, so there is no second export.
    fireEvent.click(trigger);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(exportEventReportsCsv).toHaveBeenCalledTimes(1);

    await act(async () => file.resolve());
    expect(trigger.getAttribute("aria-busy")).toBeNull();
    fireEvent.click(trigger);
    expect(screen.getByRole("menu")).toBeTruthy();
  });

  it("brings the Export button back, with its focus, when the export fails", async () => {
    exportEventReportsCsv.mockRejectedValueOnce(new Error("boom"));
    renderPage();
    await waitFor(() => expect(admittedValue()).toBe("5"));

    const trigger = await pressCsv();
    await waitFor(() => expect(trigger.getAttribute("aria-busy")).toBeNull());

    expect(document.activeElement).toBe(trigger);
    expect(screen.getByText("Export failed.")).toBeTruthy();
  });
});

describe("ReportsPage: Export is off while the tab has nothing to export", () => {
  const exportButton = () => screen.getByRole("button", { name: /Export/ }) as HTMLButtonElement;
  const reason = () => document.getElementById(exportButton().getAttribute("aria-describedby") ?? "")?.textContent;

  beforeEach(() => {
    fetchEventReports.mockReset();
    fetchEventReports.mockResolvedValue(reportFixture(5));
  });

  it("Event day: only the empty state, and Export off, until someone has checked in (with or without attendees); on after", async () => {
    fetchEventReports.mockResolvedValueOnce(
      reportFixture(0, { summary: { ...reportFixture(0).summary, total_attendees: 0, no_shows: 0 } }),
    );
    const none = renderPage();
    await screen.findByText("No check-ins yet");
    await waitFor(() => expect(exportButton().disabled).toBe(true));
    expect(reason()).toBe("Nothing to export yet.");
    expect(screen.queryByText("Total attendees")).toBeNull();
    none.unmount();

    fetchEventReports.mockResolvedValueOnce(reportFixture(0));
    const noCheckIns = renderPage();
    await screen.findByText("No check-ins yet");
    await waitFor(() => expect(exportButton().disabled).toBe(true));
    expect(screen.queryByText("Total attendees")).toBeNull();
    noCheckIns.unmount();

    renderPage();
    await waitFor(() => expect(admittedValue()).toBe("5"));
    expect(exportButton().disabled).toBe(false);
  });

  it("Wallets: off while no pass was issued, on once there is one", async () => {
    const empty = walletFixture();
    empty.adoption = { got_pass: 0, got_pass_pct: 0, confirmed: 0, confirmed_pct: 0 };
    fetchEventWalletReports.mockResolvedValueOnce(empty);
    const { unmount } = renderPage("?tab=wallets");
    await screen.findByText("No wallet passes yet");
    await waitFor(() => expect(exportButton().disabled).toBe(true));
    expect(screen.queryByText("Wallet adoption")).toBeNull();
    expect(reason()).toBe("Nothing to export yet.");
    unmount();

    fetchEventWalletReports.mockResolvedValueOnce(walletFixture());
    renderPage("?tab=wallets");
    await waitFor(() => expect(fetchEventWalletReports).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText("No wallet passes yet")).toBeNull());
    expect(exportButton().disabled).toBe(false);
  });

  it("Mail: a menu opened while the tab was still reading closes when the tab turns out empty, and starts no export", async () => {
    const read = deferred<unknown>();
    fetchEventMailReports.mockReturnValueOnce(read.promise);
    renderPage("?tab=mail");
    fireEvent.click(exportButton());
    const csv = screen.getByRole("menuitem", { name: /Spreadsheet/ });

    read.resolve({ delivery: { total_attempts: 0 } });
    await screen.findByText("No emails sent yet");
    await waitFor(() => expect(exportButton().disabled).toBe(true));
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(csv);
    expect(exportEventMailReportsCsv).not.toHaveBeenCalled();
  });

  it("Mail: off while no email was sent", async () => {
    fetchEventMailReports.mockResolvedValueOnce({ delivery: { total_attempts: 0 } });
    renderPage("?tab=mail");
    await screen.findByText("No emails sent yet");
    await waitFor(() => expect(exportButton().disabled).toBe(true));
    expect(screen.queryByText("Event journey")).toBeNull();
    expect(reason()).toBe("Nothing to export yet.");
  });

  it("Custom fields: off while the event has no custom field", async () => {
    fetchEventCustomFieldReports.mockResolvedValueOnce({ fields: [], total_attendees: 0 });
    renderPage("?tab=customfields");
    await screen.findByText("No custom fields yet");
    await waitFor(() => expect(exportButton().disabled).toBe(true));
    expect(reason()).toBe("Nothing to export yet.");
  });

  const textField = (answered: number) => ({
    id: "f1",
    source_field: "diet",
    label: "Diet",
    description: null,
    type: "text" as const,
    distribution: null,
    response_rate: { answered, pct: answered > 0 ? 50 : 0 },
  });
  const selectField = (rows: Array<{ key: string; label: string; count: number; pct: number }>) => ({
    id: "f2",
    source_field: "size",
    label: "Size",
    description: null,
    type: "select" as const,
    distribution: rows,
    response_rate: null,
  });

  it("Custom fields: off while nobody has answered any field (no attendees, or only 'Not answered')", async () => {
    fetchEventCustomFieldReports.mockResolvedValueOnce({
      total_attendees: 0,
      fields: [textField(0), selectField([])],
    });
    const { unmount } = renderPage("?tab=customfields");
    await screen.findByText("No answers yet");
    await waitFor(() => expect(exportButton().disabled).toBe(true));
    expect(screen.queryByText("Diet")).toBeNull();
    unmount();

    fetchEventCustomFieldReports.mockResolvedValueOnce({
      total_attendees: 4,
      fields: [textField(0), selectField([{ key: "__not_answered__", label: "Not answered", count: 4, pct: 100 }])],
    });
    renderPage("?tab=customfields");
    await screen.findByText("No answers yet");
    await waitFor(() => expect(exportButton().disabled).toBe(true));
    expect(screen.queryByText("Size")).toBeNull();
  });

  it("Custom fields: on once any field has an answer", async () => {
    fetchEventCustomFieldReports.mockResolvedValueOnce({
      total_attendees: 4,
      fields: [
        textField(0),
        selectField([
          { key: "M", label: "M", count: 1, pct: 25 },
          { key: "__not_answered__", label: "Not answered", count: 3, pct: 75 },
        ]),
      ],
    });
    renderPage("?tab=customfields");
    await screen.findByText("Diet");
    await waitFor(() => expect(fetchEventCustomFieldReports).toHaveBeenCalled());
    expect(exportButton().disabled).toBe(false);
  });
});
