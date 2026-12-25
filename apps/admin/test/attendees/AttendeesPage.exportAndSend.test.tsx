// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router";
import { AttendeesPage } from "../../src/pages/AttendeesPage.js";
import { getTooltipText, mockMatchMedia } from "../test-utils.js";
import type { AttendeeRowDto } from "../../src/api/types.js";
import { reportApiError } from "../../src/connection/ConnectionStateProvider.js";
import { ARCHIVED_ACTION_TOOLTIP } from "../../src/components/ArchivedGuard.js";

const fetchEventAttendees = vi.fn();
const exportAttendees = vi.fn();
const bulkResendTickets = vi.fn();
const fetchBulkSendStatus = vi.fn();
const addToast = vi.fn();

const sampleRow: AttendeeRowDto = {
  id: "att-1",
  name: "Jane Doe",
  email: "jane@example.com",
  company: "Acme",
  department: null,
  ticket_type: "VIP",
  status: "registered",
  check_in_status: "not_admitted",
  admitted_at: null,
  updated_at: "2026-06-01T10:00:00.000Z",
  last_mail_status: "sent",
  rsvp_status: "confirmed",
  has_issued_items: false,
  wallet_status: null,
};

let listResponse = {
  items: [sampleRow] as AttendeeRowDto[],
  total: 1,
  page: 1,
  pageSize: 25,
};

function setListItems(items: AttendeeRowDto[]) {
  listResponse = {
    items,
    total: items.length,
    page: 1,
    pageSize: 25,
  };
}

function mockFetchEventAttendees() {
  fetchEventAttendees.mockImplementation((_eventId, _params, signal?: AbortSignal) => {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException("The operation was aborted.", "AbortError"));
        return;
      }
      const timer = window.setTimeout(() => {
        if (signal?.aborted) {
          reject(new DOMException("The operation was aborted.", "AbortError"));
          return;
        }
        resolve({
          ...listResponse,
          items: listResponse.items.map((item) => ({ ...item })),
        });
      }, 0);
      signal?.addEventListener(
        "abort",
        () => {
          window.clearTimeout(timer);
          reject(new DOMException("The operation was aborted.", "AbortError"));
        },
        { once: true },
      );
    });
  });
}

vi.mock("../../src/connection/ConnectionStateProvider.js");

vi.mock("@admitto/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@admitto/ui")>();
  return {
    ...actual,
    useToast: () => ({ addToast }),
  };
});

// Same hoisted capture-the-real-implementation pattern as AttendeesPage.bulkSelection.test.tsx -
// see that file for why it's intentionally kept duplicated rather than extracted.
const { pollBulkSendCompletion, setPollBulkSendCompletionActual, getPollBulkSendCompletionActual } =
  vi.hoisted(() => {
    let actual: typeof import("../../src/attendees/pollBulkSendCompletion.js").pollBulkSendCompletion;
    const pollBulkSendCompletion = vi.fn();
    return {
      pollBulkSendCompletion,
      setPollBulkSendCompletionActual: (
        fn: typeof import("../../src/attendees/pollBulkSendCompletion.js").pollBulkSendCompletion,
      ) => {
        actual = fn;
      },
      getPollBulkSendCompletionActual: () => actual,
    };
  });

vi.mock("../../src/attendees/pollBulkSendCompletion.js", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../src/attendees/pollBulkSendCompletion.js")>();
  setPollBulkSendCompletionActual(mod.pollBulkSendCompletion);
  return {
    pollBulkSendCompletion: (...args: unknown[]) => pollBulkSendCompletion(...args),
  };
});

vi.mock("../../src/api/client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/api/client.js")>()),
  fetchEventAttendees: (...args: unknown[]) => fetchEventAttendees(...args),
  fetchTicketTypes: vi.fn().mockResolvedValue([]),
  fetchEventItems: vi.fn().mockResolvedValue([]),
  fetchEventTemplates: vi.fn().mockResolvedValue([
    {
      id: "tpl-ticket",
      name: "ticket",
      label: "Ticket",
      subject_template: "",
      updated_at: "2026-01-01T00:00:00.000Z",
    },
  ]),
  fetchEventMailSettings: vi.fn().mockResolvedValue({
    eventId: "evt-1",
    organizationId: "org-1",
    isProduction: false,
    hasEventOverride: false,
    fields: { provider: { value: "smtp", source: "organization", locked: false } },
  }),
  exportAttendees: (...args: unknown[]) => exportAttendees(...args),
  bulkResendTickets: (...args: unknown[]) => bulkResendTickets(...args),
  fetchBulkSendStatus: (...args: unknown[]) => fetchBulkSendStatus(...args),
  sendEventBulk: vi.fn(),
}));

// Wallet fields default to unset below (walletPlatforms.any resolves false), hiding every
// wallet-scoped header item without per-test setup - the "Push updates" hidden-when-misconfigured
// test below is the sole exception and overrides this default for itself, restored in beforeEach
// (this file's own afterEach doesn't clear mock implementations). vi.hoisted so the factory below
// (itself hoisted above this file's imports) can reference it.
const { useOutletContextMock, defaultOutletContext } = vi.hoisted(() => {
  const defaultOutletContext = {
    event: {
      id: "evt-1",
      title: "Demo",
      timezone: "UTC",
      date: "2026-07-01",
      location: null,
      attendee_count: 1,
      archived_at: null,
    },
  };
  return { useOutletContextMock: vi.fn(() => defaultOutletContext), defaultOutletContext };
});

vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router")>();
  return {
    ...actual,
    useOutletContext: () => useOutletContextMock(),
  };
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/admin/events/evt-1/attendees"]}>
      <Routes>
        <Route path="/admin/events/:eventId/attendees" element={<AttendeesPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  addToast.mockClear();
  reportApiError.mockClear();
  fetchEventAttendees.mockReset();
  bulkResendTickets.mockReset();
  fetchBulkSendStatus.mockReset();
  fetchBulkSendStatus.mockResolvedValue({
    batchId: "batch-1",
    total: 1,
    queued: 0,
    sent: 1,
    failed: 0,
  });
  pollBulkSendCompletion.mockReset();
  pollBulkSendCompletion.mockImplementation((...args: Parameters<ReturnType<typeof getPollBulkSendCompletionActual>>) =>
    getPollBulkSendCompletionActual()(...args),
  );
  setListItems([sampleRow]);
  mockFetchEventAttendees();
  mockMatchMedia(true);
  useOutletContextMock.mockReturnValue(defaultOutletContext);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AttendeesPage export and header Send tickets", () => {
  it("toasts operator-safe export failure", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    exportAttendees.mockRejectedValueOnce(new ApiError(500, "secret_internal"));
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Export" })).toBeTruthy();
    });
    // Export formats live behind a single "Export" menu button (#354).
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Excel/ }));
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("Export failed.", "error");
    });
  });

  it("toasts the generic export failure when the request fails outside the API layer", async () => {
    exportAttendees.mockRejectedValueOnce(new Error("network transport detail"));
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Export" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Excel/ }));
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("Export failed.", "error");
    });
    expect(screen.queryByText("network transport detail")).toBeNull();
  });

  it("silently ignores an aborted export instead of toasting an error", async () => {
    const callsBefore = exportAttendees.mock.calls.length;
    exportAttendees.mockRejectedValueOnce(new DOMException("The operation was aborted.", "AbortError"));
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Export" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Excel/ }));
    await waitFor(() => {
      expect(exportAttendees.mock.calls).toHaveLength(callsBefore + 1);
    });
    expect(addToast).not.toHaveBeenCalled();
  });

  it("polls bulk-send status after header Send tickets queues work", async () => {
    bulkResendTickets.mockResolvedValueOnce({ batchId: "batch-hdr", queued: 2, skipped: 0, failed: 0 });
    fetchBulkSendStatus.mockResolvedValue({
      batchId: "batch-hdr",
      total: 2,
      queued: 0,
      sent: 2,
      failed: 0,
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "More actions" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Send tickets/ }));
    const dialog = screen.getByRole("dialog", { name: "Send tickets" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send tickets" }));
    await waitFor(() => {
      expect(fetchBulkSendStatus).toHaveBeenCalledWith("evt-1", "batch-hdr", expect.any(AbortSignal));
      expect(addToast).toHaveBeenCalledWith("Send complete: 2 tickets sent.", "success");
    });
  });

  it("toasts info when header Send tickets status polling throws", async () => {
    bulkResendTickets.mockResolvedValueOnce({ batchId: "batch-hdr-err", queued: 1, skipped: 0, failed: 0 });
    fetchBulkSendStatus.mockRejectedValue(new Error("network down"));
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "More actions" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Send tickets/ }));
    const dialog = screen.getByRole("dialog", { name: "Send tickets" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send tickets" }));
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith(
        "Could not refresh send status. Check Communication.",
        "info",
      );
    });
  });

  it("does not start header-send status polling when enqueue queues nothing", async () => {
    bulkResendTickets.mockResolvedValueOnce({ batchId: "batch-hdr-empty", queued: 0, skipped: 2, failed: 0 });
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "More actions" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Send tickets/ }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Send tickets" })).getByRole("button", {
        name: "Send tickets",
      }),
    );
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("No tickets were queued (2 skipped).", "info");
    });
    expect(pollBulkSendCompletion).not.toHaveBeenCalled();
  });

  it("does not toast poll errors after header-send polling was aborted on unmount", async () => {
    bulkResendTickets.mockResolvedValueOnce({ batchId: "batch-hdr-abort", queued: 1, skipped: 0, failed: 0 });
    pollBulkSendCompletion.mockImplementationOnce(async (_eventId, _batchId, _addToast, options) => {
      const signal = options?.signal;
      await new Promise<void>((_resolve, reject) => {
        const fail = () => reject(new Error("stale poll"));
        if (signal?.aborted) {
          fail();
          return;
        }
        signal?.addEventListener("abort", fail, { once: true });
      });
    });

    const { unmount } = renderPage();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "More actions" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Send tickets/ }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Send tickets" })).getByRole("button", {
        name: "Send tickets",
      }),
    );
    await waitFor(() => expect(pollBulkSendCompletion).toHaveBeenCalled());
    unmount();
    await waitFor(() => {
      expect(addToast).not.toHaveBeenCalledWith(
        "Could not refresh send status. Check Communication.",
        "info",
      );
    });
  });

  it("aborts an in-flight header-send poll when another header send starts", async () => {
    bulkResendTickets
      .mockResolvedValueOnce({ batchId: "batch-hdr-a", queued: 1, skipped: 0, failed: 0 })
      .mockResolvedValueOnce({ batchId: "batch-hdr-b", queued: 1, skipped: 0, failed: 0 });
    const firstSignalRef: { current?: AbortSignal } = {};
    pollBulkSendCompletion.mockImplementation(async (_eventId, batchId, addToastArg, options) => {
      if (batchId === "batch-hdr-a") {
        firstSignalRef.current = options?.signal;
        await new Promise<void>((_resolve, reject) => {
          options?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        });
        return;
      }
      return getPollBulkSendCompletionActual()(_eventId, batchId, addToastArg, options);
    });

    renderPage();
    expect(await screen.findByRole("button", { name: "More actions" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Send tickets/ }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Send tickets" })).getByRole("button", {
        name: "Send tickets",
      }),
    );
    await waitFor(() => expect(firstSignalRef.current).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Send tickets/ }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Send tickets" })).getByRole("button", {
        name: "Send tickets",
      }),
    );

    await waitFor(() => {
      expect(firstSignalRef.current?.aborted).toBe(true);
      expect(pollBulkSendCompletion).toHaveBeenCalledWith(
        "evt-1",
        "batch-hdr-b",
        addToast,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
  });

  it("shows operator-safe bulk send failure", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    bulkResendTickets.mockRejectedValueOnce(new ApiError(500, "secret_internal"));
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "More actions" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Send tickets/ }));
    const dialog = screen.getByRole("dialog", { name: "Send tickets" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send tickets" }));
    await waitFor(() => {
      expect(within(dialog).getByText(/Send failed/)).toBeTruthy();
    });
  });

  it("leaves no divider under 'Send tickets' when a wallet platform is on but the event is not configured", async () => {
    useOutletContextMock.mockReturnValue({
      event: { ...defaultOutletContext.event, wallet_enabled: true, wallet_apple_enabled: true, wallet_configured: false },
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "More actions" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    const menu = screen.getByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      expect.stringMatching(/^Import/),
      expect.stringMatching(/^Send tickets/),
    ]);
    expect(menu.querySelector(".more-actions-menu__divider")).toBeNull();
  });

  it("disables Export with a reason when there are no attendees, and enables it when there are some", async () => {
    setListItems([]);
    const { unmount } = renderPage();
    const exportButton = await screen.findByRole("button", { name: "Export" });
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect((exportButton as HTMLButtonElement).disabled).toBe(true);
    });
    expect(exportButton.getAttribute("aria-describedby")).not.toBeNull();
    expect(document.getElementById(exportButton.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
      "No attendees to export.",
    );
    fireEvent.click(exportButton);
    expect(screen.queryByRole("menuitem", { name: /^Excel/ })).toBeNull();
    unmount();

    setListItems([sampleRow]);
    renderPage();
    const enabled = await screen.findByRole("button", { name: "Export" });
    await waitFor(() => {
      expect((enabled as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(enabled);
    expect(screen.getByRole("menuitem", { name: /^Excel/ })).toBeTruthy();
  });

  it("disables the Export items of the More menu on a narrow screen when there are no attendees", async () => {
    mockMatchMedia(false);
    setListItems([]);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "More" }));
    await waitFor(() => {
      expect((screen.getByRole("menuitem", { name: /^Excel/ }) as HTMLButtonElement).disabled).toBe(true);
    });
  });

  it("names the three export items of the narrow More menu by the group they are in", async () => {
    mockMatchMedia(false);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "More" }));
    const group = screen.getByRole("group", { name: "Export" });
    expect(within(group).getAllByRole("menuitem")).toHaveLength(3);
  });

  it("hides the header 'Push updates' item when wallet platforms are enabled but not configured (bot review)", async () => {
    useOutletContextMock.mockReturnValue({
      event: {
        ...defaultOutletContext.event,
        wallet_enabled: true,
        wallet_apple_enabled: true,
        wallet_google_enabled: true,
        wallet_configured: false,
      },
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "More actions" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.queryByRole("menuitem", { name: /^Push updates/ })).toBeNull();
  });

  it("shows the archived tooltip on the header 'Push updates' item for an archived, wallet-configured event", async () => {
    useOutletContextMock.mockReturnValue({
      event: {
        ...defaultOutletContext.event,
        archived_at: "2026-01-01T00:00:00.000Z",
        wallet_enabled: true,
        wallet_apple_enabled: true,
        wallet_google_enabled: true,
        wallet_configured: true,
      },
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "More actions" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    const pushUpdatesItem = screen.getByRole("menuitem", { name: /^Push updates/ });
    expect(getTooltipText(pushUpdatesItem)).toBe(ARCHIVED_ACTION_TOOLTIP);
  });

  it("keeps the header 'Refresh status' item enabled for an archived, wallet-configured event, unlike 'Push updates': it only reads", async () => {
    useOutletContextMock.mockReturnValue({
      event: {
        ...defaultOutletContext.event,
        archived_at: "2026-01-01T00:00:00.000Z",
        wallet_enabled: true,
        wallet_apple_enabled: true,
        wallet_google_enabled: true,
        wallet_configured: true,
      },
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "More actions" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));

    const refreshItem = screen.getByRole("menuitem", { name: /^Refresh status/ }) as HTMLButtonElement;
    expect(refreshItem.disabled).toBe(false);
    expect(getTooltipText(refreshItem)).toBeNull();
    expect((screen.getByRole("menuitem", { name: /^Push updates/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("offers the header 'Refresh status', but not 'Push updates', with the Wallet switch off once the event's credentials are configured: it only reads", async () => {
    useOutletContextMock.mockReturnValue({
      event: {
        ...defaultOutletContext.event,
        wallet_enabled: false,
        wallet_apple_enabled: true,
        wallet_google_enabled: true,
        wallet_configured: true,
      },
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "More actions" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));

    expect((screen.getByRole("menuitem", { name: /^Refresh status/ }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole("menuitem", { name: /^Push updates/ })).toBeNull();
  });

  it("hides the header 'Refresh status' when the event has no credentials configured, whatever the Wallet switch says", async () => {
    useOutletContextMock.mockReturnValue({
      event: {
        ...defaultOutletContext.event,
        wallet_enabled: true,
        wallet_apple_enabled: true,
        wallet_google_enabled: true,
        wallet_configured: false,
      },
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "More actions" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));

    expect(screen.queryByRole("menuitem", { name: /^Refresh status/ })).toBeNull();
  });

  it("hides the header 'Refresh status' wallet item when the event has no wallet platform configured", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "More actions" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));

    expect(screen.queryByRole("menuitem", { name: /^Refresh status/ })).toBeNull();
  });
});
