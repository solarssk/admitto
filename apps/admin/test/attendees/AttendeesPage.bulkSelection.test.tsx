// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RouterProvider } from "react-router/dom";
import { createMemoryRouter, MemoryRouter, Route, Routes } from "react-router";
import { AttendeesPage } from "../../src/pages/AttendeesPage.js";
import { ARCHIVED_ACTION_TOOLTIP } from "../../src/components/ArchivedGuard.js";
import { getTooltipText, mockMatchMedia } from "../test-utils.js";
import type { AttendeeRowDto } from "../../src/api/types.js";
import { reportApiError } from "../../src/connection/ConnectionStateProvider.js";

// Read lazily by the mocked useOutletContext below, so a test can archive the event.
let mockArchivedAt: string | null = null;
let mockWalletEnabled = true;
let mockWalletConfigured = true;
const fetchEventAttendees = vi.fn();
const fetchEventMailSettings = vi.fn();
const sendEventBulk = vi.fn();
const fetchBulkSendStatus = vi.fn();
const bulkRemoveAttendees = vi.fn();
const bulkEraseAttendees = vi.fn();
const bulkCheckInAttendees = vi.fn();
const bulkRevokeCheckIn = vi.fn();
const bulkRevokePass = vi.fn();
const bulkVoidWalletPass = vi.fn();
const bulkReissueWalletPass = vi.fn();
const bulkRefreshWalletStatus = vi.fn();
const bulkDeleteWalletPass = vi.fn();
const bulkRemoveWalletPass = vi.fn();
const bulkChangeTicketType = vi.fn();
const bulkChangeRsvpStatus = vi.fn();
const bulkSetAttendeeField = vi.fn();
const exportSelectedAttendees = vi.fn();
const fetchTicketTypes = vi.fn();
const fetchEventItems = vi.fn();
const bulkRevokeItems = vi.fn();
const addToast = vi.fn();
const pollWalletPushCompletion = vi.fn();
const triggerEventWideWalletPush = vi.fn();
const triggerEventWideWalletRefreshStatus = vi.fn();
const pollWalletRefreshStatusCompletion = vi.fn();
const triggerEventWideWalletVoidActive = vi.fn();
const triggerEventWideWalletRemoveInactive = vi.fn();
const pollWalletCleanupCompletion = vi.fn();

function mailSettings(provider: string | null) {
  return {
    eventId: "evt-1",
    organizationId: "org-1",
    isProduction: false,
    hasEventOverride: false,
    fields: { provider: { value: provider, source: "organization", locked: false } },
  };
}

function makeRow(id: string, name: string): AttendeeRowDto {
  return {
    id,
    name,
    email: `${id}@example.com`,
    company: "Acme",
    department: null,
    ticket_type: "VIP",
    status: "registered",
    check_in_status: "not_admitted",
    admitted_at: null,
    updated_at: "2026-06-01T10:00:00.000Z",
    last_mail_status: "sent",
    rsvp_status: "confirmed",
    has_issued_items: true,
  };
}

const rowA = makeRow("att-1", "Jane Doe");
const rowB = makeRow("att-2", "John Smith");
const rowC = makeRow("att-3", "Alex Kim");

vi.mock("../../src/connection/ConnectionStateProvider.js");

vi.mock("@admitto/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@admitto/ui")>();
  return {
    ...actual,
    useToast: () => ({ addToast }),
  };
});

// Deliberately duplicated (see AttendeesPage.exportAndSend.test.tsx) - vi.mock() has no
// vi.spyOn()-style call-through shortcut for ES modules (vitest-dev/vitest#6100).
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

vi.mock("../../src/attendees/pollWalletPushCompletion.js", () => ({
  pollWalletPushCompletion: (...args: unknown[]) => pollWalletPushCompletion(...args),
}));

vi.mock("../../src/attendees/pollWalletRefreshStatusCompletion.js", () => ({
  pollWalletRefreshStatusCompletion: (...args: unknown[]) => pollWalletRefreshStatusCompletion(...args),
}));

vi.mock("../../src/attendees/pollWalletCleanupCompletion.js", () => ({
  pollWalletCleanupCompletion: (...args: unknown[]) => pollWalletCleanupCompletion(...args),
}));

vi.mock("../../src/api/client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/api/client.js")>()),
  fetchEventAttendees: (...args: unknown[]) => fetchEventAttendees(...args),
  fetchTicketTypes: (...args: unknown[]) => fetchTicketTypes(...args),
  bulkChangeTicketType: (...args: unknown[]) => bulkChangeTicketType(...args),
  bulkChangeRsvpStatus: (...args: unknown[]) => bulkChangeRsvpStatus(...args),
  bulkSetAttendeeField: (...args: unknown[]) => bulkSetAttendeeField(...args),
  fetchEventMailSettings: (...args: unknown[]) => fetchEventMailSettings(...args),
  fetchEventItems: (...args: unknown[]) => fetchEventItems(...args),
  bulkRevokeItems: (...args: unknown[]) => bulkRevokeItems(...args),
  exportAttendees: vi.fn(),
  exportSelectedAttendees: (...args: unknown[]) => exportSelectedAttendees(...args),
  bulkResendTickets: vi.fn(),
  sendEventBulk: (...args: unknown[]) => sendEventBulk(...args),
  fetchBulkSendStatus: (...args: unknown[]) => fetchBulkSendStatus(...args),
  bulkRemoveAttendees: (...args: unknown[]) => bulkRemoveAttendees(...args),
  bulkEraseAttendees: (...args: unknown[]) => bulkEraseAttendees(...args),
  bulkCheckInAttendees: (...args: unknown[]) => bulkCheckInAttendees(...args),
  bulkRevokeCheckIn: (...args: unknown[]) => bulkRevokeCheckIn(...args),
  bulkRevokePass: (...args: unknown[]) => bulkRevokePass(...args),
  bulkVoidWalletPass: (...args: unknown[]) => bulkVoidWalletPass(...args),
  bulkReissueWalletPass: (...args: unknown[]) => bulkReissueWalletPass(...args),
  bulkRefreshWalletStatus: (...args: unknown[]) => bulkRefreshWalletStatus(...args),
  bulkDeleteWalletPass: (...args: unknown[]) => bulkDeleteWalletPass(...args),
  bulkRemoveWalletPass: (...args: unknown[]) => bulkRemoveWalletPass(...args),
  triggerEventWideWalletPush: (...args: unknown[]) => triggerEventWideWalletPush(...args),
  triggerEventWideWalletRefreshStatus: (...args: unknown[]) => triggerEventWideWalletRefreshStatus(...args),
  triggerEventWideWalletVoidActive: (...args: unknown[]) => triggerEventWideWalletVoidActive(...args),
  triggerEventWideWalletRemoveInactive: (...args: unknown[]) => triggerEventWideWalletRemoveInactive(...args),
  updateAttendee: vi.fn(),
}));

vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router")>();
  return {
    ...actual,
    useOutletContext: () => ({
      event: {
        id: "evt-1",
        title: "Demo",
        timezone: "UTC",
        date: "2026-07-01",
        location: null,
        attendee_count: 3,
        archived_at: mockArchivedAt,
        wallet_enabled: mockWalletEnabled,
        wallet_apple_enabled: true,
        wallet_google_enabled: true,
        wallet_configured: mockWalletConfigured,
      },
    }),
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

function bulkBar() {
  const bar = document.querySelector(".attendees-bulkbar");
  if (!bar) throw new Error("Bulk bar not found");
  return within(bar as HTMLElement);
}

/** Remove from event lives behind the bulk bar's "More actions" menu (not a bare button) - open it
 * first. The accessible name concatenates the label and hint text, so the prefix is matched. */
function openAndArmRemoveDialog() {
  return openMenuItemAndArmDialog(/^Remove from event/);
}

/** "Check in" is a bare bulk-bar button (not behind "More actions") gated by its own confirm
 * dialog (no arming delay) — click it, then confirm within the dialog it opens. */
function openAndConfirmBulkCheckIn() {
  fireEvent.click(bulkBar().getByRole("button", { name: "Check in" }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Check in" }));
}

/** Opens the "More actions" menu, then clicks the given menu item and returns the confirm dialog. */
function openMenuItemAndArmDialog(menuItemName: RegExp, dialogName?: string) {
  fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));
  return clickMenuItemAndArmDialog(menuItemName, dialogName);
}

/** Opens a bulk confirm / card-picker dialog (no arming delay). */
function clickMenuItemAndArmDialog(menuItemName: RegExp, dialogName?: string) {
  fireEvent.click(bulkBar().getByRole("menuitem", { name: menuItemName }));
  return dialogName ? screen.getByRole("dialog", { name: dialogName }) : screen.getByRole("dialog");
}

beforeEach(() => {
  mockArchivedAt = null;
  mockWalletEnabled = true;
  mockWalletConfigured = true;
  mockMatchMedia(true);
  fetchEventMailSettings.mockResolvedValue(mailSettings("smtp"));
  fetchTicketTypes.mockResolvedValue([]);
  fetchEventItems.mockResolvedValue([]);
  fetchBulkSendStatus.mockResolvedValue({
    batchId: "batch-1",
    total: 1,
    queued: 0,
    sent: 1,
    failed: 0,
  });
  pollBulkSendCompletion.mockImplementation((...args: Parameters<ReturnType<typeof getPollBulkSendCompletionActual>>) =>
    getPollBulkSendCompletionActual()(...args),
  );
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("AttendeesPage row selection + bulk bar (#355)", () => {
  it("shows the bulk bar with '1 selected', then '2 selected' as rows are checked", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });

    renderPage();

    await screen.findByText("Jane Doe");
    expect(document.querySelector(".attendees-bulkbar")).toBeNull();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(bulkBar().getByText("1")).toBeTruthy());
    expect(bulkBar().getByText("selected")).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select John Smith" }));
    await waitFor(() => expect(bulkBar().getByText("2")).toBeTruthy());
  });

  it("selects/deselects all currently-loaded rows via the header checkbox", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });

    renderPage();

    await screen.findByText("Jane Doe");

    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    await waitFor(() => expect(bulkBar().getByText("3")).toBeTruthy());
    expect((screen.getByRole("checkbox", { name: "Select Jane Doe" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: "Select John Smith" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: "Select Alex Kim" }) as HTMLInputElement).checked).toBe(true);

    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeNull());
  });

  it("clears the selection and hides the bar when the bulk bar's clear control is clicked", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    fireEvent.click(bulkBar().getByRole("button", { name: "Clear selection" }));

    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeNull());
    expect((screen.getByRole("checkbox", { name: "Select Jane Doe" }) as HTMLInputElement).checked).toBe(false);
  });

  it("closes the Send tickets confirmation on a click outside, since it only asks for a choice", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(bulkBar().getByText("1")).toBeTruthy());

    fireEvent.click(bulkBar().getByRole("button", { name: "Send tickets" }));
    expect(screen.getByRole("dialog", { name: "Send tickets?" })).toBeTruthy();
    fireEvent.click(document.querySelector(".at-modal-backdrop") as HTMLElement);

    expect(screen.queryByRole("dialog", { name: "Send tickets?" })).toBeNull();
    expect(sendEventBulk).not.toHaveBeenCalled();
  });

  it("sends tickets to the selected attendees via sendEventBulk, toasts, and clears the selection", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    sendEventBulk.mockResolvedValue({ batchId: "batch-1", queued: 2, skipped: 0, failed: 0 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select John Smith" }));
    await waitFor(() => expect(bulkBar().getByText("2")).toBeTruthy());

    fireEvent.click(bulkBar().getByRole("button", { name: "Send tickets" }));
    const confirmDialog = screen.getByRole("dialog", { name: "Send tickets?" });
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "Send" }));

    await waitFor(() => {
      // No templateId — the server falls back to the built-in default ("ticket")
      // template when it's omitted, so this works even with no persisted template row.
      expect(sendEventBulk).toHaveBeenCalledWith("evt-1", {
        filter: { type: "attendee_ids", ids: ["att-1", "att-2"] },
      });
    });
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("Queued tickets for 2 attendees.", "success");
    });
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeNull());
    await waitFor(() => {
      expect(fetchBulkSendStatus).toHaveBeenCalledWith("evt-1", "batch-1", expect.any(AbortSignal));
      expect(addToast).toHaveBeenCalledWith("Send complete: 1 ticket sent.", "success");
    });
  });

  it("toasts info when bulk-send status polling throws", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA], total: 1, page: 1, pageSize: 25 });
    sendEventBulk.mockResolvedValue({ batchId: "batch-err", queued: 1, skipped: 0, failed: 0 });
    fetchBulkSendStatus.mockRejectedValue(new Error("network down"));

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    fireEvent.click(bulkBar().getByRole("button", { name: "Send tickets" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Send tickets?" })).getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith(
        "Could not refresh send status. Check Communication.",
        "info",
      );
    });
  });

  it("does not toast poll errors after selected-send polling was aborted on unmount", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA], total: 1, page: 1, pageSize: 25 });
    sendEventBulk.mockResolvedValue({ batchId: "batch-abort", queued: 1, skipped: 0, failed: 0 });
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
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    fireEvent.click(bulkBar().getByRole("button", { name: "Send tickets" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Send tickets?" })).getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(pollBulkSendCompletion).toHaveBeenCalled();
    });
    unmount();

    await waitFor(() => {
      expect(addToast).not.toHaveBeenCalledWith(
        "Could not refresh send status. Check Communication.",
        "info",
      );
    });
  });

  it("aborts an in-flight selected-send poll when another selected send starts", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB], total: 2, page: 1, pageSize: 25 });
    sendEventBulk
      .mockResolvedValueOnce({ batchId: "batch-a", queued: 1, skipped: 0, failed: 0 })
      .mockResolvedValueOnce({ batchId: "batch-b", queued: 1, skipped: 0, failed: 0 });

    const firstSignalRef: { current?: AbortSignal } = {};
    pollBulkSendCompletion.mockImplementation(async (_eventId, batchId, _addToast, options) => {
      if (batchId === "batch-a") {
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
      return getPollBulkSendCompletionActual()(
        _eventId,
        batchId,
        _addToast,
        options,
      );
    });

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    fireEvent.click(bulkBar().getByRole("button", { name: "Send tickets" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Send tickets?" })).getByRole("button", { name: "Send" }));

    await waitFor(() => expect(firstSignalRef.current).toBeTruthy());

    fireEvent.click(screen.getByRole("checkbox", { name: "Select John Smith" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());
    fireEvent.click(bulkBar().getByRole("button", { name: "Send tickets" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Send tickets?" })).getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(firstSignalRef.current?.aborted).toBe(true);
      expect(pollBulkSendCompletion).toHaveBeenCalledWith(
        "evt-1",
        "batch-b",
        addToast,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
  });

  it("does not poll bulk-send status when enqueue queues nothing", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA], total: 1, page: 1, pageSize: 25 });
    sendEventBulk.mockResolvedValue({ batchId: null, queued: 0, skipped: 1, failed: 0 });

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    fireEvent.click(bulkBar().getByRole("button", { name: "Send tickets" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Send tickets?" })).getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("No tickets were queued (1 skipped).", "info");
    });
    expect(fetchBulkSendStatus).not.toHaveBeenCalled();
  });

  it("toasts an operator-safe error when sendEventBulk fails", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    sendEventBulk.mockRejectedValueOnce(new ApiError(500, "secret_internal"));

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    fireEvent.click(bulkBar().getByRole("button", { name: "Send tickets" }));
    const confirmDialog = screen.getByRole("dialog", { name: "Send tickets?" });
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("Send failed.", "error");
    });
    // The selection survives a failed send — only a successful queue clears it.
    expect(document.querySelector(".attendees-bulkbar")).toBeTruthy();
  });

  it("disables 'Send tickets' in the bulk bar when the event has no effective mail transport", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchEventMailSettings.mockResolvedValue(mailSettings(null));

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));

    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());
    expect((bulkBar().getByRole("button", { name: "Send tickets" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("clears the selection when the list reloads (e.g. page change)", async () => {
    // Selecting a row swaps the toolbar (search + filter selects) for the bulk bar (#355 mobile
    // rework), so the filter selects used to trigger this reload are no longer reachable while a
    // row is selected. Pagination controls stay in the footer regardless of selection state, so
    // they're used here to trigger the same "any list reload clears selectedIds" behavior.
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 30, page: 1, pageSize: 25 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenLastCalledWith(
        "evt-1",
        expect.objectContaining({ page: 2 }),
        expect.anything(),
      );
    });
    expect(document.querySelector(".attendees-bulkbar")).toBeNull();
  });
});

describe("AttendeesPage bulk remove from event", () => {
  const rowCheckedIn = { ...rowA, check_in_status: "admitted" as const, admitted_at: "2026-06-01T09:30:00.000Z" };

  async function selectOnly(...names: string[]) {
    await screen.findByText("Jane Doe");
    for (const name of names) fireEvent.click(screen.getByRole("checkbox", { name: `Select ${name}` }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());
  }

  it("removes the selected attendees via bulkRemoveAttendees with the chosen reason, toasts, and clears the selection", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRemoveAttendees.mockResolvedValue({ removed: 2, not_found: 0 });

    renderPage();

    await selectOnly("Jane Doe", "John Smith");
    await waitFor(() => expect(bulkBar().getByText("2")).toBeTruthy());

    const dialog = openAndArmRemoveDialog();
    expect(within(dialog).getByText("Remove 2 people from the event?")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /^Reason,/ }));
    fireEvent.click(screen.getByRole("button", { name: "Wrong import file" }));
    const readsBefore = fetchEventAttendees.mock.calls.length;
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove from event" }));

    await waitFor(() => {
      expect(bulkRemoveAttendees).toHaveBeenCalledWith("evt-1", ["att-1", "att-2"], "wrong_import");
    });
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("2 people removed from the event", "success");
    });
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeNull());
    // The dialog is closed (by role: its title counts the selection, which is empty by now) and the list is read
    // again, so the removed rows leave the screen.
    expect(screen.queryByRole("dialog", { name: /^Remove \d+ (person|people) from the event\?$/ })).toBeNull();
    await waitFor(() => expect(fetchEventAttendees.mock.calls.length).toBeGreaterThan(readsBefore));
  });

  it("keeps the dialog open while the removal runs: Escape does nothing until it has answered", async () => {
    let resolveRemoval!: (value: { removed: number; not_found: number }) => void;
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRemoveAttendees.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRemoval = resolve;
      }),
    );

    renderPage();
    await selectOnly("Jane Doe");

    const dialog = openAndArmRemoveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove from event" }));
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: "Remove from event" }).getAttribute("aria-busy")).toBe("true"),
    );

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Remove 1 person from the event?" })).toBeTruthy();

    await act(async () => {
      resolveRemoval({ removed: 1, not_found: 0 });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Remove 1 person from the event?" })).toBeNull());
  });

  it("sends Duplicate entry when the reason was not changed", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRemoveAttendees.mockResolvedValue({ removed: 1, not_found: 0 });

    renderPage();
    await selectOnly("Jane Doe");

    const dialog = openAndArmRemoveDialog();
    expect(within(dialog).getByRole("button", { name: "Reason, Duplicate entry" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove from event" }));

    await waitFor(() => {
      expect(bulkRemoveAttendees).toHaveBeenCalledWith("evt-1", ["att-1"], "duplicate");
    });
  });

  it("shows an operator-safe error inside the dialog and keeps the selection when bulkRemoveAttendees fails", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRemoveAttendees.mockRejectedValueOnce(new ApiError(500, "secret_internal"));

    renderPage();
    await selectOnly("Jane Doe");

    const dialog = openAndArmRemoveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove from event" }));

    // Inline in the dialog, not a toast - matches the attendee detail page's single remove
    // flow and the project's own "destructive actions don't also toast" convention.
    await screen.findByText("Could not remove attendees. Try again.");
    expect(addToast).not.toHaveBeenCalled();
    expect(screen.getByText("Remove 1 person from the event?")).toBeTruthy();
    expect(document.querySelector(".attendees-bulkbar")).toBeTruthy();
  });

  it("Cancel closes the bulk remove dialog without calling bulkRemoveAttendees", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });

    renderPage();
    await selectOnly("Jane Doe");

    const dialog = openAndArmRemoveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByText("Remove 1 person from the event?")).toBeNull();
    expect(bulkRemoveAttendees).not.toHaveBeenCalled();
  });

  it("redirects to /login on a 401 instead of showing an inline error", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    const assignSpy = vi.fn();
    const locationDescriptor = Object.getOwnPropertyDescriptor(window, "location");
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { pathname: "/admin/events/evt-1/attendees", assign: assignSpy },
    });
    try {
      fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
      bulkRemoveAttendees.mockRejectedValueOnce(new ApiError(401, "unauthorized"));

      renderPage();
      await selectOnly("Jane Doe");

      const dialog = openAndArmRemoveDialog();
      fireEvent.click(within(dialog).getByRole("button", { name: "Remove from event" }));

      await waitFor(() => {
        expect(assignSpy).toHaveBeenCalledWith(expect.stringContaining("/login?next="));
      });
      expect(reportApiError).toHaveBeenCalledWith(401);
    } finally {
      if (locationDescriptor) Object.defineProperty(window, "location", locationDescriptor);
    }
  });

  it("shows a generic inline error when bulkRemoveAttendees rejects with something other than ApiError", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRemoveAttendees.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    renderPage();
    await selectOnly("Jane Doe");

    const dialog = openAndArmRemoveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove from event" }));

    await screen.findByText("Could not remove attendees. Try again.");
    expect(document.querySelector(".attendees-bulkbar")).toBeTruthy();
  });

  it("uses singular wording when exactly one attendee is removed", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRemoveAttendees.mockResolvedValueOnce({ removed: 1, not_found: 0 });

    renderPage();
    await selectOnly("Jane Doe");

    const dialog = openAndArmRemoveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove from event" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("Attendee removed from the event", "success");
    });
  });

  it("says who was gone already, when someone else removed them a moment before", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRemoveAttendees.mockResolvedValueOnce({ removed: 1, not_found: 1 });

    renderPage();
    await selectOnly("Jane Doe", "John Smith");

    const dialog = openAndArmRemoveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove from event" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("Attendee removed from the event. 1 was already gone.", "success");
    });
  });

  it("says the check-ins go too, counting only the selected people who have checked in", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowCheckedIn, rowB, rowC], total: 3, page: 1, pageSize: 25 });

    renderPage();
    await selectOnly("Jane Doe", "John Smith");

    const dialog = openAndArmRemoveDialog();
    expect(
      within(dialog).getByText("1 person has already checked in. The check-in is removed from Reports too."),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    // Nobody selected has checked in: no line.
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Alex Kim" }));
    const second = openAndArmRemoveDialog();
    expect(within(second).queryByText(/checked in/)).toBeNull();
  });

  it("points a privacy request to Erase, and Erase points back", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });

    renderPage();
    await selectOnly("Jane Doe");

    const remove = openAndArmRemoveDialog();
    fireEvent.click(within(remove).getByRole("button", { name: "Use Erase personal data" }));

    expect(screen.queryByText("Remove 1 person from the event?")).toBeNull();
    const erase = await screen.findByRole("dialog", { name: "Erase personal data of 1 person?" });

    fireEvent.click(within(erase).getByRole("button", { name: "Use Remove from event" }));

    expect(screen.queryByRole("dialog", { name: "Erase personal data of 1 person?" })).toBeNull();
    await screen.findByRole("dialog", { name: "Remove 1 person from the event?" });
    expect(bulkRemoveAttendees).not.toHaveBeenCalled();
    expect(bulkEraseAttendees).not.toHaveBeenCalled();
  });

  it("ignores a stale bulk remove completion after navigating to a different event mid-request (CodeRabbit review)", async () => {
    let resolveRemoval!: (value: { removed: number; not_found: number }) => void;
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRemoveAttendees.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRemoval = resolve;
      }),
    );

    const router = createMemoryRouter(
      [{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }],
      { initialEntries: ["/admin/events/evt-1/attendees"] },
    );
    render(<RouterProvider router={router} />);
    await selectOnly("Jane Doe");

    const dialog = openAndArmRemoveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove from event" }));

    // Navigate to a different event while the request is still in flight - the completion
    // below must not toast, close the dialog, or clear the selection on behalf of an event
    // that's no longer the one being viewed.
    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });

    await act(async () => {
      resolveRemoval({ removed: 1, not_found: 0 });
      await Promise.resolve();
    });

    expect(addToast).not.toHaveBeenCalledWith(expect.stringContaining("removed from the event"), "success");
  });

  it("ignores a stale bulk remove failure after navigating to a different event mid-request (CodeRabbit review)", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    let rejectRemoval!: (err: unknown) => void;
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRemoveAttendees.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectRemoval = reject;
      }),
    );

    const router = createMemoryRouter(
      [{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }],
      { initialEntries: ["/admin/events/evt-1/attendees"] },
    );
    render(<RouterProvider router={router} />);
    await selectOnly("Jane Doe");

    const dialog = openAndArmRemoveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove from event" }));

    // Navigate away before the request rejects - the failure below must not set an inline
    // error on a dialog that belonged to an event the operator has since left.
    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });

    await act(async () => {
      rejectRemoval(new ApiError(500, "secret_internal"));
      await Promise.resolve().catch(() => {});
    });

    expect(screen.queryByText("Could not remove attendees. Try again.")).toBeNull();
  });

  it("still clears the busy/spinner state after navigating away mid-request, even though the toast and dialog-close side effects are skipped (CodeRabbit review)", async () => {
    let resolveRemoval!: (value: { removed: number; not_found: number }) => void;
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRemoveAttendees.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRemoval = resolve;
      }),
    );

    const router = createMemoryRouter(
      [{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }],
      { initialEntries: ["/admin/events/evt-1/attendees"] },
    );
    render(<RouterProvider router={router} />);
    await selectOnly("Jane Doe");

    const dialog = openAndArmRemoveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove from event" }));
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: "Remove from event" }).getAttribute("aria-busy")).toBe("true"),
    );

    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });

    await act(async () => {
      resolveRemoval({ removed: 1, not_found: 0 });
      await Promise.resolve();
    });

    // The dialog itself stays open (closing it is a skipped success side effect, same as the
    // toast covered above) but its busy state is this component's own local state, not tied to
    // which event initiated the request - it must still clear, or the confirm button is stuck
    // busy forever once the operator has navigated away.
    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Remove from event" }).getAttribute("aria-busy")).toBeNull();
    });
  });
});

describe("AttendeesPage bulk revoke pass (#549)", () => {
  it("revokes the pass for the selected attendees via the More actions menu, toasts, and clears the selection", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRevokePass.mockResolvedValue({ revoked: 2, skipped: 0, errored: 0 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select John Smith" }));
    await waitFor(() => expect(bulkBar().getByText("2")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/Revoke pass/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await waitFor(() => {
      expect(bulkRevokePass).toHaveBeenCalledWith("evt-1", ["att-1", "att-2"], { notify: false });
    });
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("2 passes revoked.", "success");
    });
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeNull());
  });

  describe("Tell the guests by email", () => {
    async function selectTwoAndOpenRevokeDialog() {
      fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
      renderPage();
      await screen.findByText("Jane Doe");
      fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
      fireEvent.click(screen.getByRole("checkbox", { name: "Select John Smith" }));
      await waitFor(() => expect(bulkBar().getByText("2")).toBeTruthy());
      return openMenuItemAndArmDialog(/Revoke pass/);
    }
    const tellBox = (dialog: HTMLElement) =>
      within(dialog).getByRole("checkbox", { name: "Tell the guests by email" }) as HTMLInputElement;

    it("is off, says what the message says, and is not sent when it is left off", async () => {
      bulkRevokePass.mockResolvedValue({ revoked: 2, skipped: 0, errored: 0 });
      const dialog = await selectTwoAndOpenRevokeDialog();

      expect(tellBox(dialog).checked).toBe(false);
      expect(within(dialog).getByText("The message says the ticket was cancelled.")).toBeTruthy();
      fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

      await waitFor(() => expect(bulkRevokePass).toHaveBeenCalledWith("evt-1", ["att-1", "att-2"], { notify: false }));
    });

    it("asks to tell the guests when it is ticked, and the toast says how many will get an email", async () => {
      bulkRevokePass.mockResolvedValue({ revoked: 2, skipped: 0, errored: 0, notified: 2, notice_failed: 0 });
      const dialog = await selectTwoAndOpenRevokeDialog();

      fireEvent.click(tellBox(dialog));
      fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

      await waitFor(() => expect(bulkRevokePass).toHaveBeenCalledWith("evt-1", ["att-1", "att-2"], { notify: true }));
      await waitFor(() =>
        expect(addToast).toHaveBeenCalledWith("2 passes revoked. 2 guests will get an email.", "success"),
      );
    });

    it("warns, and still reports the passes, when some emails could not be queued", async () => {
      bulkRevokePass.mockResolvedValue({ revoked: 2, skipped: 0, errored: 0, notified: 1, notice_failed: 1 });
      const dialog = await selectTwoAndOpenRevokeDialog();

      fireEvent.click(tellBox(dialog));
      fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

      await waitFor(() =>
        expect(addToast).toHaveBeenCalledWith(
          "2 passes revoked. 1 guest will get an email. 1 email could not be queued.",
          "warning",
        ),
      );
    });

    it("warns that no email could be queued when none was", async () => {
      bulkRevokePass.mockResolvedValue({ revoked: 2, skipped: 0, errored: 0, notified: 0, notice_failed: 2 });
      const dialog = await selectTwoAndOpenRevokeDialog();

      fireEvent.click(tellBox(dialog));
      fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

      await waitFor(() =>
        expect(addToast).toHaveBeenCalledWith("2 passes revoked. 2 emails could not be queued.", "warning"),
      );
    });

    it("starts off every time the dialog opens", async () => {
      const dialog = await selectTwoAndOpenRevokeDialog();
      fireEvent.click(tellBox(dialog));
      expect(tellBox(dialog).checked).toBe(true);
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

      expect(tellBox(openMenuItemAndArmDialog(/Revoke pass/)).checked).toBe(false);
    });

    it("says nothing about emails when the server did not report any (the box was not ticked)", async () => {
      bulkRevokePass.mockResolvedValue({ revoked: 1, skipped: 1, errored: 0 });
      const dialog = await selectTwoAndOpenRevokeDialog();

      fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

      await waitFor(() =>
        expect(addToast).toHaveBeenCalledWith("1 pass revoked (1 already revoked or cancelled).", "success"),
      );
    });

    it("uses the singular label when one pass can be revoked", async () => {
      fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
      renderPage();
      await screen.findByText("Jane Doe");
      fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
      await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

      const dialog = openMenuItemAndArmDialog(/Revoke pass/);

      expect(within(dialog).getByRole("checkbox", { name: "Tell the guest by email" })).toBeTruthy();
    });
  });

  it("toasts that everyone was already revoked or cancelled when nobody new was revoked", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRevokePass.mockResolvedValue({ revoked: 0, skipped: 1, errored: 0 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/Revoke pass/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("All selected attendees were already revoked or cancelled.", "info");
    });
  });

  it("doesn't claim everyone was already revoked when a mixed batch also had unexpected failures (code review)", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRevokePass.mockResolvedValue({ revoked: 0, skipped: 1, errored: 1 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/Revoke pass/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith(
        "No passes revoked (1 already revoked or cancelled, 1 failed unexpectedly).",
        "error",
      );
    });
    expect(addToast).not.toHaveBeenCalledWith(
      "All selected attendees were already revoked or cancelled.",
      "info",
    );
  });

  it("shows an operator-safe error inside the dialog and keeps the selection when bulkRevokePass fails", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRevokePass.mockRejectedValueOnce(new ApiError(500, "secret_internal"));

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/Revoke pass/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    // Inline in the dialog, not a toast - matches bulk delete's own convention.
    await screen.findByText("Revoke pass failed.");
    expect(addToast).not.toHaveBeenCalled();
    expect(document.querySelector(".attendees-bulkbar")).toBeTruthy();
  });

  it("redirects to /login on a 401", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    const assignSpy = vi.fn();
    const locationDescriptor = Object.getOwnPropertyDescriptor(window, "location");
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { pathname: "/admin/events/evt-1/attendees", assign: assignSpy },
    });
    try {
      fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
      bulkRevokePass.mockRejectedValueOnce(new ApiError(401, "unauthorized"));

      renderPage();

      await screen.findByText("Jane Doe");
      fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
      await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

      const dialog = openMenuItemAndArmDialog(/Revoke pass/);
      fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

      await waitFor(() => {
        expect(assignSpy).toHaveBeenCalledWith(expect.stringContaining("/login?next="));
      });
      expect(reportApiError).toHaveBeenCalledWith(401);
    } finally {
      if (locationDescriptor) Object.defineProperty(window, "location", locationDescriptor);
    }
  });

  it("shows a generic inline error when bulkRevokePass rejects with something other than ApiError", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRevokePass.mockRejectedValueOnce(new Error("network down"));

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/Revoke pass/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await screen.findByText("Failed to revoke pass.");
    expect(addToast).not.toHaveBeenCalled();
  });

  it("ignores a stale bulk-revoke-pass error after navigating to a different event mid-request", async () => {
    let rejectRevoke!: (err: unknown) => void;
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRevokePass.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectRevoke = reject;
      }),
    );

    const router = createMemoryRouter(
      [{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }],
      { initialEntries: ["/admin/events/evt-1/attendees"] },
    );
    render(<RouterProvider router={router} />);

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/Revoke pass/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });

    await act(async () => {
      rejectRevoke(new Error("network down"));
      await Promise.resolve();
    });

    expect(addToast).not.toHaveBeenCalled();
    expect(screen.queryByText("Failed to revoke pass.")).toBeNull();
  });

  it("ignores a stale bulk-revoke-pass completion after navigating to a different event mid-request", async () => {
    let resolveRevoke!: (value: { revoked: number; skipped: number; errored: number }) => void;
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRevokePass.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRevoke = resolve;
      }),
    );

    const router = createMemoryRouter(
      [{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }],
      { initialEntries: ["/admin/events/evt-1/attendees"] },
    );
    render(<RouterProvider router={router} />);

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/Revoke pass/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });

    await act(async () => {
      resolveRevoke({ revoked: 1, skipped: 0, errored: 0 });
      await Promise.resolve();
    });

    expect(addToast).not.toHaveBeenCalledWith(expect.stringContaining("revoked"), "success");
  });

  it("Cancel closes the bulk-revoke-pass dialog without calling bulkRevokePass", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/Revoke pass/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(bulkRevokePass).not.toHaveBeenCalled();
  });
});

/** A row with a WalletPass, so canBulkWallet (AttendeesTable) is true and the Void/Push
 * updates/Delete wallet menu items aren't disabled - makeRow's own default omits wallet_status,
 * so its default rows never exercise that gate at all. */
function walletRow(id: string, name: string): AttendeeRowDto {
  return {
    ...makeRow(id, name),
    wallet_status: {
      apple_active_registrations: 1,
      apple_inactive_registrations: 0,
      google_active_registrations: 0,
      google_inactive_registrations: 0,
    },
  };
}

describe("AttendeesPage bulk wallet actions (#879)", () => {
  const walletA = walletRow("att-1", "Jane Doe");
  const walletB = walletRow("att-2", "John Smith");

  it("voids the wallet pass for the selected attendees via the More actions menu, toasts, and clears the selection", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [walletA, walletB], total: 2, page: 1, pageSize: 25 });
    bulkVoidWalletPass.mockResolvedValue({ voided: 1, skipped: 0, errored: 0 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/^Void wallet pass/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Void" }));

    await waitFor(() => {
      expect(bulkVoidWalletPass).toHaveBeenCalledWith("evt-1", ["att-1"]);
    });
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("1 wallet pass voided.", "success");
    });
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeNull());
  });

  it("toasts that nobody had a pass to void when the whole selection is skipped", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [walletA, walletB], total: 2, page: 1, pageSize: 25 });
    bulkVoidWalletPass.mockResolvedValue({ voided: 0, skipped: 1, errored: 0 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/^Void wallet pass/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Void" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith(
        "None of the selected attendees had a pass to void - no pass, or already voided.",
        "info",
      );
    });
  });

  it("pushes updates to the wallet pass for the selected attendees via the More actions menu, toasts, and clears the selection", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [walletA, walletB], total: 2, page: 1, pageSize: 25 });
    bulkReissueWalletPass.mockResolvedValue({ reissued: 1, skipped: 0, errored: 0 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/^Push updates/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Push updates" }));

    await waitFor(() => {
      expect(bulkReissueWalletPass).toHaveBeenCalledWith("evt-1", ["att-1"]);
    });
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("1 wallet pass updated.", "success");
    });
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeNull());
  });

  it("refreshes the wallet status for the selected attendees via the More actions menu (no confirmation - read-only), toasts, and clears the selection", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [walletA, walletB], total: 2, page: 1, pageSize: 25 });
    bulkRefreshWalletStatus.mockResolvedValue({ refreshed: 1, skipped: 0, errored: 0 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));
    fireEvent.click(bulkBar().getByRole("menuitem", { name: /^Refresh status/ }));

    // Read-only at the provider - fires immediately, no ConfirmDialog to click through.
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => {
      expect(bulkRefreshWalletStatus).toHaveBeenCalledWith("evt-1", ["att-1"]);
    });
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("1 wallet pass refreshed.", "success");
    });
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeNull());
  });

  it("toasts that nobody had a pass with a known device-registration ID when the whole selection is skipped", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [walletA, walletB], total: 2, page: 1, pageSize: 25 });
    bulkRefreshWalletStatus.mockResolvedValue({ refreshed: 0, skipped: 1, errored: 0 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));
    fireEvent.click(bulkBar().getByRole("menuitem", { name: /^Refresh status/ }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith(
        "None of the selected attendees had a wallet pass with a known device-registration ID to check.",
        "info",
      );
    });
  });

  it("deletes the wallet pass for the selected attendees via the More actions menu, toasts, and clears the selection", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [walletA, walletB], total: 2, page: 1, pageSize: 25 });
    bulkDeleteWalletPass.mockResolvedValue({ deleted: 1, skipped: 0, errored: 0 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/^Delete wallet pass/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(bulkDeleteWalletPass).toHaveBeenCalledWith("evt-1", ["att-1"]);
    });
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("1 wallet pass deleted.", "success");
    });
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeNull());
  });

  it("disables the wallet menu items with a tooltip when nothing in the selection has a wallet pass", async () => {
    const noPassRow = { ...rowA, wallet_status: null };
    fetchEventAttendees.mockResolvedValue({ items: [noPassRow, rowB, rowC], total: 3, page: 1, pageSize: 25 });

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());
    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));

    const item = bulkBar().getByRole("menuitem", { name: /^Void wallet pass/ }) as HTMLButtonElement;
    expect(item.disabled).toBe(true);
    expect(getTooltipText(item)).toBe("None of the selected attendees have added a wallet pass.");

    const refreshItem = bulkBar().getByRole("menuitem", { name: /^Refresh status/ }) as HTMLButtonElement;
    expect(refreshItem.disabled).toBe(true);
    expect(getTooltipText(refreshItem)).toBe("None of the selected attendees have added a wallet pass.");
  });

  it("keeps the wind-down items (Void, Refresh status, Remove, Delete) enabled on an archived event while Push updates is disabled", async () => {
    mockArchivedAt = "2026-01-01T00:00:00.000Z";
    fetchEventAttendees.mockResolvedValue({ items: [walletA, walletB], total: 2, page: 1, pageSize: 25 });

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());
    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));

    for (const name of [/^Void wallet pass/, /^Refresh status/, /^Remove from provider/, /^Delete wallet pass/]) {
      expect((bulkBar().getByRole("menuitem", { name }) as HTMLButtonElement).disabled).toBe(false);
    }
    // Push updates changes what attendees' wallets show, so the archived lock stays.
    const push = bulkBar().getByRole("menuitem", { name: /^Push updates/ }) as HTMLButtonElement;
    expect(push.disabled).toBe(true);
    expect(getTooltipText(push)).toBe(ARCHIVED_ACTION_TOOLTIP);
  });

  it("keeps the wind-down items with the Wallet switch off, and hides only Push updates", async () => {
    mockWalletEnabled = false;
    fetchEventAttendees.mockResolvedValue({ items: [walletA, walletB], total: 2, page: 1, pageSize: 25 });

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());
    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));

    for (const name of [/^Void wallet pass/, /^Refresh status/, /^Remove from provider/, /^Delete wallet pass/]) {
      expect((bulkBar().getByRole("menuitem", { name }) as HTMLButtonElement).disabled).toBe(false);
    }
    expect(bulkBar().queryByRole("menuitem", { name: /^Push updates/ })).toBeNull();
  });

  it("removes the selected attendees' passes from the provider, toasts, and clears the selection", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [walletA, walletB], total: 2, page: 1, pageSize: 25 });
    bulkRemoveWalletPass.mockResolvedValue({ removed: 1, skipped: 0, errored: 0 });

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/^Remove from provider/);
    expect(within(dialog).getByText("Remove wallet passes from the provider?")).toBeTruthy();
    expect(within(dialog).getByText(/voided or expired passes among the 1 selected attendee/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => expect(bulkRemoveWalletPass).toHaveBeenCalledWith("evt-1", ["att-1"]));
    await waitFor(() => expect(addToast).toHaveBeenCalledWith("1 wallet pass removed.", "success"));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeNull());
  });

  it("keeps the selection and the dialog open, with a retry hint, when some removals fail", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [walletA, walletB], total: 2, page: 1, pageSize: 25 });
    bulkRemoveWalletPass.mockResolvedValue({ removed: 1, skipped: 0, errored: 2 });

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select John Smith" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/^Remove from provider/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => expect(addToast).toHaveBeenCalledWith(
      "1 wallet pass removed (2 failed unexpectedly).",
      "warning",
    ));
    expect(
      await within(dialog).findByText(
        "2 passes could not be removed. Try again. Passes that were already removed are not tried again.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(document.querySelector(".attendees-bulkbar")).toBeTruthy();

    // Cancelling after a partial failure refreshes the list, which the failed attempt skipped.
    const loadsBefore = fetchEventAttendees.mock.calls.length;
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(fetchEventAttendees.mock.calls.length).toBeGreaterThan(loadsBefore));
  });

  it("uses the singular in the retry hint when exactly one removal fails", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [walletA, walletB], total: 2, page: 1, pageSize: 25 });
    bulkRemoveWalletPass.mockResolvedValue({ removed: 0, skipped: 0, errored: 1 });

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/^Remove from provider/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    expect(
      await within(dialog).findByText(
        "1 pass could not be removed. Try again. Passes that were already removed are not tried again.",
      ),
    ).toBeTruthy();
  });

  it("Cancel closes the bulk remove dialog without calling bulkRemoveWalletPass", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [walletA, walletB], total: 2, page: 1, pageSize: 25 });

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/^Remove from provider/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(bulkRemoveWalletPass).not.toHaveBeenCalled();
  });

  it("toasts the all-skipped info message when nothing in the selection could be removed", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [walletA, walletB], total: 2, page: 1, pageSize: 25 });
    bulkRemoveWalletPass.mockResolvedValue({ removed: 0, skipped: 1, errored: 0 });

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/^Remove from provider/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() =>
      expect(addToast).toHaveBeenCalledWith(
        "None of the selected attendees had a voided or expired pass to remove from the provider.",
        "info",
      ),
    );
  });

  it("Cancel closes the bulk-wallet-void dialog without calling bulkVoidWalletPass", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [walletA, walletB], total: 2, page: 1, pageSize: 25 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/^Void wallet pass/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(bulkVoidWalletPass).not.toHaveBeenCalled();
  });

  it("Cancel closes the bulk-wallet-reissue dialog without calling bulkReissueWalletPass", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [walletA, walletB], total: 2, page: 1, pageSize: 25 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/^Push updates/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(bulkReissueWalletPass).not.toHaveBeenCalled();
  });

  it("Cancel closes the bulk-wallet-delete dialog without calling bulkDeleteWalletPass", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [walletA, walletB], total: 2, page: 1, pageSize: 25 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/^Delete wallet pass/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(bulkDeleteWalletPass).not.toHaveBeenCalled();
  });

  it("toasts a mixed no-success error instead of the all-skipped info message when errored > 0", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [walletA, walletB], total: 2, page: 1, pageSize: 25 });
    bulkVoidWalletPass.mockResolvedValue({ voided: 0, skipped: 1, errored: 1 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/^Void wallet pass/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Void" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith(
        "No wallet passes voided (1 had no pass, or it was already voided, 1 failed unexpectedly).",
        "error",
      );
    });
    expect(addToast).not.toHaveBeenCalledWith(
      "None of the selected attendees had a pass to void - no pass, or already voided.",
      "info",
    );
  });
});

describe("AttendeesPage bulk check-in", () => {
  it("checks in the selected attendees via bulkCheckInAttendees, toasts, and clears the selection", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkCheckInAttendees.mockResolvedValue({ checkedIn: 2, alreadyCheckedIn: 0, revoked: 0, invalid: 0, errored: 0 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select John Smith" }));
    await waitFor(() => expect(bulkBar().getByText("2")).toBeTruthy());

    openAndConfirmBulkCheckIn();

    await waitFor(() => {
      expect(bulkCheckInAttendees).toHaveBeenCalledWith("evt-1", ["att-1", "att-2"]);
    });
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("2 attendees checked in.", "success");
    });
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeNull());
  });

  it("Cancel closes the bulk-check-in dialog without calling bulkCheckInAttendees (codecov review)", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    fireEvent.click(bulkBar().getByRole("button", { name: "Check in" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(bulkCheckInAttendees).not.toHaveBeenCalled();
  });

  it("notes already-admitted attendees in the toast instead of erroring", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkCheckInAttendees.mockResolvedValue({ checkedIn: 1, alreadyCheckedIn: 1, revoked: 0, invalid: 0, errored: 0 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    openAndConfirmBulkCheckIn();

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("1 attendee checked in (1 already admitted).", "success");
    });
  });

  it("toasts that everyone was already checked in when nobody new was admitted", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkCheckInAttendees.mockResolvedValue({ checkedIn: 0, alreadyCheckedIn: 3, revoked: 0, invalid: 0, errored: 0 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    openAndConfirmBulkCheckIn();

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("All selected attendees were already checked in.", "info");
    });
  });

  it("toasts a revoked/invalid breakdown when nobody could be checked in", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkCheckInAttendees.mockResolvedValue({ checkedIn: 0, alreadyCheckedIn: 0, revoked: 1, invalid: 1, errored: 0 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    openAndConfirmBulkCheckIn();

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("No attendees checked in (1 pass revoked, 1 not found).", "error");
    });
  });

  it("toasts a warning with the failure count when some check-ins errored unexpectedly", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkCheckInAttendees.mockResolvedValue({ checkedIn: 1, alreadyCheckedIn: 0, revoked: 0, invalid: 0, errored: 2 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    openAndConfirmBulkCheckIn();

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("1 attendee checked in (2 failed unexpectedly).", "warning");
    });
  });

  it("redirects to /login on a 401", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    const assignSpy = vi.fn();
    const locationDescriptor = Object.getOwnPropertyDescriptor(window, "location");
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { pathname: "/admin/events/evt-1/attendees", assign: assignSpy },
    });
    try {
      fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
      bulkCheckInAttendees.mockRejectedValueOnce(new ApiError(401, "unauthorized"));

      renderPage();

      await screen.findByText("Jane Doe");
      fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
      await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

      openAndConfirmBulkCheckIn();

      await waitFor(() => {
        expect(assignSpy).toHaveBeenCalledWith(expect.stringContaining("/login?next="));
      });
      expect(reportApiError).toHaveBeenCalledWith(401);
    } finally {
      if (locationDescriptor) Object.defineProperty(window, "location", locationDescriptor);
    }
  });

  it("toasts an operator-safe error and keeps the selection when bulkCheckInAttendees fails", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkCheckInAttendees.mockRejectedValueOnce(new ApiError(500, "secret_internal"));

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    openAndConfirmBulkCheckIn();

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("Check-in failed.", "error");
    });
    expect(document.querySelector(".attendees-bulkbar")).toBeTruthy();
  });

  it("shows a generic error toast when the request throws a non-API error", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkCheckInAttendees.mockRejectedValueOnce(new Error("network down"));

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    openAndConfirmBulkCheckIn();

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("Failed to check in attendees.", "error");
    });
  });

  it("ignores a stale bulk-checkin error after navigating to a different event mid-request", async () => {
    let rejectCheckIn!: (err: unknown) => void;
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkCheckInAttendees.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectCheckIn = reject;
      }),
    );

    const router = createMemoryRouter(
      [{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }],
      { initialEntries: ["/admin/events/evt-1/attendees"] },
    );
    render(<RouterProvider router={router} />);

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    openAndConfirmBulkCheckIn();

    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });

    await act(async () => {
      rejectCheckIn(new Error("network down"));
      await Promise.resolve();
    });

    expect(addToast).not.toHaveBeenCalledWith(expect.stringContaining("Check-in"), "error");
    expect(addToast).not.toHaveBeenCalledWith("Failed to check in attendees.", "error");
  });

  it("ignores a stale bulk-checkin completion after navigating to a different event mid-request (CodeRabbit-style race guard)", async () => {
    let resolveCheckIn!: (value: {
      checkedIn: number;
      alreadyCheckedIn: number;
      revoked: number;
      invalid: number;
      errored: number;
    }) => void;
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkCheckInAttendees.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveCheckIn = resolve;
      }),
    );

    const router = createMemoryRouter(
      [{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }],
      { initialEntries: ["/admin/events/evt-1/attendees"] },
    );
    render(<RouterProvider router={router} />);

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    openAndConfirmBulkCheckIn();

    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });

    await act(async () => {
      resolveCheckIn({ checkedIn: 1, alreadyCheckedIn: 0, revoked: 0, invalid: 0, errored: 0 });
      await Promise.resolve();
    });

    expect(addToast).not.toHaveBeenCalledWith(expect.stringContaining("checked in"), "success");
  });
});

describe("AttendeesPage bulk revoke check-in (#522 follow-up)", () => {
  const rowAdmitted = { ...rowA, check_in_status: "admitted" as const };

  it("revokes check-in for the selected attendees via the More actions menu, toasts, and clears the selection", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowAdmitted, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRevokeCheckIn.mockResolvedValue({ revoked: 1, notAdmitted: 0, blocked: 0, errored: 0 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/Revoke check-in/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await waitFor(() => {
      expect(bulkRevokeCheckIn).toHaveBeenCalledWith("evt-1", ["att-1"]);
    });
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("1 check-in revoked.", "success");
    });
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeNull());
  });

  it("toasts that nobody was checked in when the whole selection had nothing to revoke", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowAdmitted, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRevokeCheckIn.mockResolvedValue({ revoked: 0, notAdmitted: 1, blocked: 0, errored: 0 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/Revoke check-in/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("None of the selected attendees were checked in.", "info");
    });
  });

  it("doesn't claim nobody was checked in when a blocked-pass attendee was actually checked in (code review)", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowAdmitted, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRevokeCheckIn.mockResolvedValue({ revoked: 0, notAdmitted: 1, blocked: 1, errored: 0 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/Revoke check-in/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith(
        "No check-ins revoked (1 weren't checked in, 1 pass no longer active).",
        "error",
      );
    });
    expect(addToast).not.toHaveBeenCalledWith("None of the selected attendees were checked in.", "info");
  });

  it("shows an operator-safe error inside the dialog and keeps the selection when bulkRevokeCheckIn fails", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    fetchEventAttendees.mockResolvedValue({ items: [rowAdmitted, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRevokeCheckIn.mockRejectedValueOnce(new ApiError(500, "secret_internal"));

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/Revoke check-in/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    // Inline in the dialog, not a toast - matches bulk revoke pass/items' own convention.
    await screen.findByText("Revoke check-in failed.");
    expect(addToast).not.toHaveBeenCalled();
    expect(document.querySelector(".attendees-bulkbar")).toBeTruthy();
  });

  it("toasts a warning with the failure count when some check-ins errored unexpectedly", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowAdmitted, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRevokeCheckIn.mockResolvedValue({ revoked: 1, notAdmitted: 0, blocked: 0, errored: 2 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/Revoke check-in/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("1 check-in revoked (2 failed unexpectedly).", "warning");
    });
  });

  it("redirects to /login on a 401", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    const assignSpy = vi.fn();
    const locationDescriptor = Object.getOwnPropertyDescriptor(window, "location");
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { pathname: "/admin/events/evt-1/attendees", assign: assignSpy },
    });
    try {
      fetchEventAttendees.mockResolvedValue({ items: [rowAdmitted, rowB, rowC], total: 3, page: 1, pageSize: 25 });
      bulkRevokeCheckIn.mockRejectedValueOnce(new ApiError(401, "unauthorized"));

      renderPage();

      await screen.findByText("Jane Doe");
      fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
      await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

      const dialog = openMenuItemAndArmDialog(/Revoke check-in/);
      fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

      await waitFor(() => {
        expect(assignSpy).toHaveBeenCalledWith(expect.stringContaining("/login?next="));
      });
      expect(reportApiError).toHaveBeenCalledWith(401);
    } finally {
      if (locationDescriptor) Object.defineProperty(window, "location", locationDescriptor);
    }
  });

  it("shows a generic inline error when bulkRevokeCheckIn rejects with something other than ApiError", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowAdmitted, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRevokeCheckIn.mockRejectedValueOnce(new Error("network down"));

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/Revoke check-in/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await screen.findByText("Failed to revoke check-in.");
    expect(addToast).not.toHaveBeenCalled();
  });

  it("ignores a stale bulk-revoke-check-in error after navigating to a different event mid-request", async () => {
    let rejectRevoke!: (err: unknown) => void;
    fetchEventAttendees.mockResolvedValue({ items: [rowAdmitted, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRevokeCheckIn.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectRevoke = reject;
      }),
    );

    const router = createMemoryRouter(
      [{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }],
      { initialEntries: ["/admin/events/evt-1/attendees"] },
    );
    render(<RouterProvider router={router} />);

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/Revoke check-in/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });

    await act(async () => {
      rejectRevoke(new Error("network down"));
      await Promise.resolve();
    });

    expect(addToast).not.toHaveBeenCalledWith(expect.stringContaining("Revoke"), "error");
    expect(addToast).not.toHaveBeenCalledWith("Failed to revoke check-in.", "error");
  });

  it("ignores a stale bulk-revoke-check-in completion after navigating to a different event mid-request", async () => {
    let resolveRevoke!: (value: {
      revoked: number;
      notAdmitted: number;
      blocked: number;
      errored: number;
    }) => void;
    fetchEventAttendees.mockResolvedValue({ items: [rowAdmitted, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkRevokeCheckIn.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRevoke = resolve;
      }),
    );

    const router = createMemoryRouter(
      [{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }],
      { initialEntries: ["/admin/events/evt-1/attendees"] },
    );
    render(<RouterProvider router={router} />);

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    const dialog = openMenuItemAndArmDialog(/Revoke check-in/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });

    await act(async () => {
      resolveRevoke({ revoked: 1, notAdmitted: 0, blocked: 0, errored: 0 });
      await Promise.resolve();
    });

    expect(addToast).not.toHaveBeenCalledWith(expect.stringContaining("revoked"), "success");
  });

  it("Cancel closes the bulk-revoke-check-in dialog without calling bulkRevokeCheckIn", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowAdmitted, rowB, rowC], total: 3, page: 1, pageSize: 25 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));
    fireEvent.click(bulkBar().getByRole("menuitem", { name: /Revoke check-in/ }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(bulkRevokeCheckIn).not.toHaveBeenCalled();
  });
});

describe("AttendeesPage bulk export selected (#520)", () => {
  it("exports exactly the selected attendees as CSV and keeps the selection", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    exportSelectedAttendees.mockResolvedValue(undefined);

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select John Smith" }));
    await waitFor(() => expect(bulkBar().getByText("2")).toBeTruthy());

    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));
    fireEvent.click(bulkBar().getByRole("menuitem", { name: /Export selected/ }));

    await waitFor(() => {
      expect(exportSelectedAttendees).toHaveBeenCalledWith(
        "evt-1",
        ["att-1", "att-2"],
        "csv",
        expect.anything(),
      );
    });
    // No success toast and the selection stays — the download starting is the feedback,
    // matching the header Export dropdown's behavior.
    expect(addToast).not.toHaveBeenCalled();
    expect(document.querySelector(".attendees-bulkbar")).toBeTruthy();
  });

  it("shows a dynamic 'CSV of N attendees' hint on the menu item", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));
    expect(bulkBar().getByText("CSV of 1 attendee")).toBeTruthy();
    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));

    fireEvent.click(screen.getByRole("checkbox", { name: "Select John Smith" }));
    await waitFor(() => expect(bulkBar().getByText("2")).toBeTruthy());
    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));
    expect(bulkBar().getByText("CSV of 2 attendees")).toBeTruthy();
  });

  it("shows a dynamic hint on 'Send tickets' like 'Export selected', and says when to use 'Remove from event' (PO review — consistency)", async () => {
    // "Send tickets" only lives in this menu below 768px (its own button on desktop).
    mockMatchMedia(false);
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    fireEvent.click(bulkBar().getByRole("button", { name: "More" }));
    expect(bulkBar().getByText("Email tickets to 1 attendee")).toBeTruthy();
    expect(bulkBar().getByText("For mistakes, duplicates or test people. Changes Reports.")).toBeTruthy();
  });

  it("toasts an operator-safe error and keeps the selection when the export fails", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    exportSelectedAttendees.mockRejectedValueOnce(new ApiError(500, "secret_internal"));

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));
    fireEvent.click(bulkBar().getByRole("menuitem", { name: /Export selected/ }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("Export failed.", "error");
    });
    expect(document.querySelector(".attendees-bulkbar")).toBeTruthy();
  });

  it("redirects to /login on a 401", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    exportSelectedAttendees.mockRejectedValueOnce(new ApiError(401, "unauthorized"));
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, pathname: "/admin/events/evt-1/attendees" });

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));
    fireEvent.click(bulkBar().getByRole("menuitem", { name: /Export selected/ }));

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith(
        `/login?next=${encodeURIComponent("/admin/events/evt-1/attendees")}`,
      );
    });
  });

  it("toasts a generic 'Export failed.' message when the failure isn't an ApiError", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    exportSelectedAttendees.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    renderPage();

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));
    fireEvent.click(bulkBar().getByRole("menuitem", { name: /Export selected/ }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("Export failed.", "error");
    });
  });

  it("ignores a stale bulk-export error after navigating to a different event mid-request", async () => {
    let rejectExport!: (err: unknown) => void;
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    exportSelectedAttendees.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectExport = reject;
      }),
    );

    const router = createMemoryRouter(
      [{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }],
      { initialEntries: ["/admin/events/evt-1/attendees"] },
    );
    render(<RouterProvider router={router} />);

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));
    fireEvent.click(bulkBar().getByRole("menuitem", { name: /Export selected/ }));

    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });

    await act(async () => {
      rejectExport(new Error("network down"));
      await Promise.resolve();
    });

    expect(addToast).not.toHaveBeenCalledWith("Export failed.", "error");
  });
});

describe("AttendeesPage bulk change ticket type (#521)", () => {
  const catalog = [
    { id: "tt-1", key: "vip", label: "VIP", color: "purple", sort_order: 0, attendee_count: 1, created_at: "2026-06-01T00:00:00.000Z" },
    { id: "tt-2", key: "standard", label: "Standard", color: "gray", sort_order: 1, attendee_count: 2, created_at: "2026-06-01T00:00:00.000Z" },
  ];

  async function selectTwoRowsAndOpenMenu() {
    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select John Smith" }));
    await waitFor(() => expect(bulkBar().getByText("2")).toBeTruthy());
    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));
  }

  it("opens the picker with the event's configured types, applies, toasts, and clears the selection", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchTicketTypes.mockResolvedValue(catalog);
    bulkChangeTicketType.mockResolvedValue({ updatedCount: 2, alreadySetCount: 0 });

    await selectTwoRowsAndOpenMenu();
    const item = bulkBar().getByRole("menuitem", { name: /Change ticket type/ });
    expect(item.textContent).toContain("Choose from 2 configured types");
    const dialog = clickMenuItemAndArmDialog(/Change ticket type/, "Change ticket type");
    expect(within(dialog).getByRole("radio", { name: "VIP" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("radio", { name: "Standard" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(bulkChangeTicketType).toHaveBeenCalledWith("evt-1", ["att-1", "att-2"], "standard");
    });
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("2 attendees set to Standard", "success");
    });
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeNull());
  });

  it("polls wallet push completion when the response includes a job id", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchTicketTypes.mockResolvedValue(catalog);
    bulkChangeTicketType.mockResolvedValue({ updatedCount: 2, alreadySetCount: 0, walletPushJobId: "job-abc" });
    pollWalletPushCompletion.mockResolvedValue(undefined);

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Change ticket type/, "Change ticket type");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(pollWalletPushCompletion).toHaveBeenCalledWith(
        "evt-1",
        "job-abc",
        addToast,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
  });

  it("toasts a fallback message when the wallet push poll itself fails to run", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchTicketTypes.mockResolvedValue(catalog);
    bulkChangeTicketType.mockResolvedValue({ updatedCount: 2, alreadySetCount: 0, walletPushJobId: "job-abc" });
    pollWalletPushCompletion.mockRejectedValue(new Error("network down"));

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Change ticket type/, "Change ticket type");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("Could not refresh wallet push status.", "info");
    });
  });

  it("does not poll wallet push completion when nothing actually changed (no job enqueued)", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchTicketTypes.mockResolvedValue(catalog);
    bulkChangeTicketType.mockResolvedValue({ updatedCount: 0, alreadySetCount: 2, walletPushJobId: null });

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Change ticket type/, "Change ticket type");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => expect(bulkChangeTicketType).toHaveBeenCalledOnce());
    expect(pollWalletPushCompletion).not.toHaveBeenCalled();
  });

  it("closes the picker on Cancel without applying anything, and keeps the selection", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchTicketTypes.mockResolvedValue(catalog);

    await selectTwoRowsAndOpenMenu();
    fireEvent.click(bulkBar().getByRole("menuitem", { name: /Change ticket type/ }));
    const dialog = screen.getByRole("dialog", { name: "Change ticket type" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog", { name: "Change ticket type" })).toBeNull();
    expect(bulkChangeTicketType).not.toHaveBeenCalled();
    expect(document.querySelector(".attendees-bulkbar")).toBeTruthy();
  });

  it("notes attendees that already had the type in the success toast", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchTicketTypes.mockResolvedValue(catalog);
    bulkChangeTicketType.mockResolvedValue({ updatedCount: 1, alreadySetCount: 1 });

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Change ticket type/, "Change ticket type");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("1 attendee set to VIP (1 already had it)", "success");
    });
  });

  it("notes attendees skipped by a concurrent edit alongside the success toast (bot review: CAS race fix)", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchTicketTypes.mockResolvedValue(catalog);
    bulkChangeTicketType.mockResolvedValue({ updatedCount: 1, alreadySetCount: 0, conflictCount: 1 });

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Change ticket type/, "Change ticket type");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith(
        "1 attendee set to VIP (1 skipped, changed by someone else just now)",
        "success",
      );
    });
  });

  it("toasts info when every selected attendee already has the type", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchTicketTypes.mockResolvedValue(catalog);
    bulkChangeTicketType.mockResolvedValue({ updatedCount: 0, alreadySetCount: 2 });

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Change ticket type/, "Change ticket type");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("All selected attendees already have VIP.", "info");
    });
  });

  it("toasts an error (not the 'already had it' message) when none of the selected attendees could be found (#521 code review)", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchTicketTypes.mockResolvedValue(catalog);
    // Both zero — nothing was found at all, distinct from "found but already had it"
    // (updatedCount: 0, alreadySetCount > 0), which is a different, non-error toast below.
    bulkChangeTicketType.mockResolvedValue({ updatedCount: 0, alreadySetCount: 0 });

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Change ticket type/, "Change ticket type");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith(
        "None of the selected attendees could be found. They may have been removed.",
        "error",
      );
    });
    expect(addToast).not.toHaveBeenCalledWith(expect.stringContaining("already have"), expect.anything());
  });

  it("shows the deleted-type error inline in the dialog and keeps the selection", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchTicketTypes.mockResolvedValue(catalog);
    bulkChangeTicketType.mockRejectedValueOnce(new ApiError(400, "unknown_ticket_type"));

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Change ticket type/, "Change ticket type");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toContain("no longer exists");
    });
    // Dialog stays open, selection survives, no toast for a dialog-scoped error.
    expect(screen.getByRole("dialog", { name: "Change ticket type" })).toBeTruthy();
    expect(document.querySelector(".attendees-bulkbar")).toBeTruthy();
    expect(addToast).not.toHaveBeenCalled();
  });

  it("redirects to /login on a 401", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    fetchTicketTypes.mockResolvedValue(catalog);
    bulkChangeTicketType.mockRejectedValueOnce(new ApiError(401, "unauthorized"));
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, pathname: "/admin/events/evt-1/attendees" });

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Change ticket type/, "Change ticket type");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith(
        `/login?next=${encodeURIComponent("/admin/events/evt-1/attendees")}`,
      );
    });
  });

  it("shows a generic inline error in the dialog when the failure isn't an ApiError", async () => {
    fetchTicketTypes.mockResolvedValue(catalog);
    bulkChangeTicketType.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Change ticket type/, "Change ticket type");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toBe("Failed to change ticket type.");
    });
  });

  it("disables the menu item when the event has no configured ticket types", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchTicketTypes.mockResolvedValue([]);

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());
    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));

    const item = bulkBar().getByRole("menuitem", { name: /Change ticket type/ }) as HTMLButtonElement;
    expect(item.disabled).toBe(true);
    expect(getTooltipText(item)).toContain("No ticket types configured");
  });

  it("blames a failed catalog load, not 'no types configured', when the fetch itself failed (#521 code review)", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchTicketTypes.mockRejectedValue(new Error("network down"));

    renderPage();
    await screen.findByText("Jane Doe");
    // The error sits inside the Filters dropdown panel now (PO review) — open it to confirm
    // the ticketTypesError state has actually settled before proceeding.
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    await screen.findByText("Could not load types.");

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());
    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));

    const item = bulkBar().getByRole("menuitem", { name: /Change ticket type/ }) as HTMLButtonElement;
    expect(item.disabled).toBe(true);
    expect(getTooltipText(item)).not.toContain("No ticket types configured");
    expect(getTooltipText(item)).toContain("Could not load ticket types");
  });

  it("lets the operator retry the catalog load from the bulk bar's More actions menu, without losing the selection (Codex review)", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchTicketTypes.mockRejectedValueOnce(new Error("network down"));

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());
    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));

    await waitFor(() => expect(bulkBar().getByText("Retry loading ticket types")).toBeTruthy());

    fetchTicketTypes.mockResolvedValueOnce([
      { id: "tt-1", key: "vip", label: "VIP", color: "purple", sort_order: 0, attendee_count: 1, created_at: "2026-06-01T00:00:00.000Z" },
    ]);
    fireEvent.click(bulkBar().getByText("Retry loading ticket types"));

    await waitFor(() => {
      const item = bulkBar().getByRole("menuitem", { name: /Change ticket type/ }) as HTMLButtonElement;
      expect(item.disabled).toBe(false);
    });
    // The selection survives the retry — the whole point was not losing it.
    expect(bulkBar().getByText("1")).toBeTruthy();
  });
});

describe("AttendeesPage bulk change attendance status", () => {
  async function selectTwoRowsAndOpenMenu() {
    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select John Smith" }));
    await waitFor(() => expect(bulkBar().getByText("2")).toBeTruthy());
    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));
  }

  it("opens the picker with the fixed 5 statuses, applies, toasts, and clears the selection", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkChangeRsvpStatus.mockResolvedValue({ updatedCount: 2, alreadySetCount: 0 });

    await selectTwoRowsAndOpenMenu();
    const item = bulkBar().getByRole("menuitem", { name: /Change attendance status/ });
    expect(item.textContent).toContain("Set for 2 attendees");
    const dialog = clickMenuItemAndArmDialog(/Change attendance status/, "Change attendance status");
    expect(within(dialog).getByRole("radio", { name: "Confirmed" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("radio", { name: "Declined" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(bulkChangeRsvpStatus).toHaveBeenCalledWith("evt-1", ["att-1", "att-2"], "declined");
    });
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith('2 attendees set to "Declined"', "success");
    });
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeNull());
  });

  it("closes the picker on Cancel without applying anything, and keeps the selection", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });

    await selectTwoRowsAndOpenMenu();
    fireEvent.click(bulkBar().getByRole("menuitem", { name: /Change attendance status/ }));
    const dialog = screen.getByRole("dialog", { name: "Change attendance status" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog", { name: "Change attendance status" })).toBeNull();
    expect(bulkChangeRsvpStatus).not.toHaveBeenCalled();
    expect(document.querySelector(".attendees-bulkbar")).toBeTruthy();
  });

  it("notes attendees that already had the status in the success toast", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkChangeRsvpStatus.mockResolvedValue({ updatedCount: 1, alreadySetCount: 1 });

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Change attendance status/, "Change attendance status");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith('1 attendee set to "Confirmed" (1 already had it)', "success");
    });
  });

  it("toasts info when every selected attendee already has the status", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkChangeRsvpStatus.mockResolvedValue({ updatedCount: 0, alreadySetCount: 2 });

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Change attendance status/, "Change attendance status");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith(
        'All selected attendees already have attendance status "Confirmed".',
        "info",
      );
    });
  });

  it("toasts an error (not the 'already had it' message) when none of the selected attendees could be found", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkChangeRsvpStatus.mockResolvedValue({ updatedCount: 0, alreadySetCount: 0 });

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Change attendance status/, "Change attendance status");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith(
        "None of the selected attendees could be found. They may have been removed.",
        "error",
      );
    });
    expect(addToast).not.toHaveBeenCalledWith(expect.stringContaining("already have"), expect.anything());
  });

  it("notes attendees skipped by a concurrent edit alongside the success toast (bot review: CAS race fix)", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkChangeRsvpStatus.mockResolvedValue({ updatedCount: 1, alreadySetCount: 0, conflictCount: 1 });

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Change attendance status/, "Change attendance status");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith(
        '1 attendee set to "Confirmed" (1 skipped, changed by someone else just now)',
        "success",
      );
    });
  });

  it("includes the conflict note alongside the already-set info toast", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkChangeRsvpStatus.mockResolvedValue({ updatedCount: 0, alreadySetCount: 1, conflictCount: 1 });

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Change attendance status/, "Change attendance status");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith(
        'All selected attendees already have attendance status "Confirmed" (1 skipped, changed by someone else just now).',
        "info",
      );
    });
  });

  it("toasts a warning (not the 'none found' error) when every selected attendee lost the race to a concurrent edit", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkChangeRsvpStatus.mockResolvedValue({ updatedCount: 0, alreadySetCount: 0, conflictCount: 2 });

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Change attendance status/, "Change attendance status");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith(
        "No attendees were updated (2 skipped, changed by someone else just now).",
        "warning",
      );
    });
    expect(addToast).not.toHaveBeenCalledWith(expect.stringContaining("may have been removed"), expect.anything());
  });

  it("redirects to /login on a 401", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    bulkChangeRsvpStatus.mockRejectedValueOnce(new ApiError(401, "unauthorized"));
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, pathname: "/admin/events/evt-1/attendees" });

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Change attendance status/, "Change attendance status");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith(
        `/login?next=${encodeURIComponent("/admin/events/evt-1/attendees")}`,
      );
    });
  });

  it("shows a generic inline error in the dialog when the failure isn't an ApiError", async () => {
    bulkChangeRsvpStatus.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Change attendance status/, "Change attendance status");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toBe("Failed to change attendance status.");
    });
  });
});

describe("AttendeesPage bulk Set company / Set department", () => {
  async function selectTwoRowsAndOpenMenu() {
    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select John Smith" }));
    await waitFor(() => expect(bulkBar().getByText("2")).toBeTruthy());
    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));
  }

  it("sets company for the selected attendees, toasts, and clears the selection", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkSetAttendeeField.mockResolvedValue({ updatedCount: 2, alreadySetCount: 0, conflictCount: 0 });

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Set company/, "Set company");
    fireEvent.change(within(dialog).getByLabelText("Company"), { target: { value: "Acme Inc." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(bulkSetAttendeeField).toHaveBeenCalledWith("evt-1", ["att-1", "att-2"], "company", "Acme Inc.");
    });
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith('2 attendees set to company "Acme Inc."', "success");
    });
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeNull());
  });

  it("sets department for the selected attendees the same way", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkSetAttendeeField.mockResolvedValue({ updatedCount: 2, alreadySetCount: 0, conflictCount: 0 });

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Set department/, "Set department");
    fireEvent.change(within(dialog).getByLabelText("Department"), { target: { value: "Sales" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(bulkSetAttendeeField).toHaveBeenCalledWith("evt-1", ["att-1", "att-2"], "department", "Sales");
    });
  });

  it("polls wallet push completion when the response includes a job id (bot review)", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkSetAttendeeField.mockResolvedValue({
      updatedCount: 2,
      alreadySetCount: 0,
      conflictCount: 0,
      walletPushJobId: "job-set-field",
    });
    pollWalletPushCompletion.mockResolvedValue(undefined);

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Set company/, "Set company");
    fireEvent.change(within(dialog).getByLabelText("Company"), { target: { value: "Acme Inc." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(pollWalletPushCompletion).toHaveBeenCalledWith(
        "evt-1",
        "job-set-field",
        addToast,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
  });

  it("toasts a fallback message when the wallet push poll itself fails to run", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkSetAttendeeField.mockResolvedValue({
      updatedCount: 2,
      alreadySetCount: 0,
      conflictCount: 0,
      walletPushJobId: "job-set-field",
    });
    pollWalletPushCompletion.mockRejectedValue(new Error("network down"));

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Set department/, "Set department");
    fireEvent.change(within(dialog).getByLabelText("Department"), { target: { value: "Sales" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("Could not refresh wallet push status.", "info");
    });
  });

  it("does not poll wallet push completion when nothing actually changed (no job enqueued)", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkSetAttendeeField.mockResolvedValue({
      updatedCount: 0,
      alreadySetCount: 2,
      conflictCount: 0,
      walletPushJobId: null,
    });

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Set company/, "Set company");
    fireEvent.change(within(dialog).getByLabelText("Company"), { target: { value: "Acme Inc." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => expect(bulkSetAttendeeField).toHaveBeenCalledOnce());
    expect(pollWalletPushCompletion).not.toHaveBeenCalled();
  });

  it("does not toast a wallet push poll failure once the operator has navigated to a different event mid-poll", async () => {
    let rejectPoll!: (err: unknown) => void;
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    bulkSetAttendeeField.mockResolvedValue({
      updatedCount: 2,
      alreadySetCount: 0,
      conflictCount: 0,
      walletPushJobId: "job-set-field",
    });
    pollWalletPushCompletion.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectPoll = reject;
      }),
    );

    const router = createMemoryRouter(
      [{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }],
      { initialEntries: ["/admin/events/evt-1/attendees"] },
    );
    render(<RouterProvider router={router} />);

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select John Smith" }));
    await waitFor(() => expect(bulkBar().getByText("2")).toBeTruthy());
    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));
    const dialog = clickMenuItemAndArmDialog(/Set company/, "Set company");
    fireEvent.change(within(dialog).getByLabelText("Company"), { target: { value: "Acme Inc." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => expect(pollWalletPushCompletion).toHaveBeenCalled());

    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });

    await act(async () => {
      rejectPoll(new Error("network down"));
      await Promise.resolve();
    });

    expect(addToast).not.toHaveBeenCalledWith("Could not refresh wallet push status.", "info");
  });

  it("keeps Apply disabled until a non-empty, non-whitespace value is typed", async () => {
    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Set company/, "Set company");

    const applyButton = () => within(dialog).getByRole("button", { name: "Apply" }) as HTMLButtonElement;
    expect(applyButton().disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Company"), { target: { value: "   " } });
    expect(applyButton().disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Company"), { target: { value: "Acme" } });
    expect(applyButton().disabled).toBe(false);
  });

  it("shows an inline error in the dialog when the request fails, leaving the selection intact", async () => {
    bulkSetAttendeeField.mockRejectedValueOnce(new Error("network down"));

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Set company/, "Set company");
    fireEvent.change(within(dialog).getByLabelText("Company"), { target: { value: "Acme" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toBe("Failed to set company.");
    });
    expect(document.querySelector(".attendees-bulkbar")).toBeTruthy();
  });

  it("closes without applying when Cancel is clicked", async () => {
    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Set company/, "Set company");
    fireEvent.change(within(dialog).getByLabelText("Company"), { target: { value: "Acme" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog", { name: "Set company" })).toBeNull();
    expect(bulkSetAttendeeField).not.toHaveBeenCalled();
  });

  it("ignores a backdrop click while the request is still in flight", async () => {
    let resolveField!: (value: { updatedCount: number; alreadySetCount: number; conflictCount: number }) => void;
    bulkSetAttendeeField.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveField = resolve;
      }),
    );

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Set company/, "Set company");
    fireEvent.change(within(dialog).getByLabelText("Company"), { target: { value: "Acme" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => expect(bulkSetAttendeeField).toHaveBeenCalled());
    fireEvent.click(document.querySelector(".at-modal-backdrop")!);
    expect(screen.getByRole("dialog", { name: "Set company" })).toBeTruthy();

    await act(async () => {
      resolveField({ updatedCount: 2, alreadySetCount: 0, conflictCount: 0 });
      await Promise.resolve();
    });
  });

  it("closes the department dialog without applying when Cancel is clicked", async () => {
    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Set department/, "Set department");
    fireEvent.change(within(dialog).getByLabelText("Department"), { target: { value: "Sales" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog", { name: "Set department" })).toBeNull();
    expect(bulkSetAttendeeField).not.toHaveBeenCalled();
  });

  it("ignores a backdrop click on the department dialog while the request is still in flight", async () => {
    let resolveField!: (value: { updatedCount: number; alreadySetCount: number; conflictCount: number }) => void;
    bulkSetAttendeeField.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveField = resolve;
      }),
    );

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Set department/, "Set department");
    fireEvent.change(within(dialog).getByLabelText("Department"), { target: { value: "Sales" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => expect(bulkSetAttendeeField).toHaveBeenCalled());
    fireEvent.click(document.querySelector(".at-modal-backdrop")!);
    expect(screen.getByRole("dialog", { name: "Set department" })).toBeTruthy();

    await act(async () => {
      resolveField({ updatedCount: 2, alreadySetCount: 0, conflictCount: 0 });
      await Promise.resolve();
    });
  });

  it("uses singular phrasing in the hint line for a single selected attendee", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(bulkBar().getByText("1")).toBeTruthy());
    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));
    const dialog = clickMenuItemAndArmDialog(/Set company/, "Set company");

    expect(within(dialog).getByText("Set the company for 1 selected attendee.")).toBeTruthy();
  });
});

describe("AttendeesPage bulk revoke items (#551)", () => {
  const items = [
    {
      id: "item-1",
      key: "badge",
      label: "Badge",
      description: null,
      type: "custom",
      enabled: true,
      icon: null,
      config: null,
    },
  ];

  async function selectTwoRowsAndOpenMenu() {
    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select John Smith" }));
    await waitFor(() => expect(bulkBar().getByText("2")).toBeTruthy());
    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));
  }

  it("revokes items for the selected attendees via the More actions menu, toasts, and clears the selection", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchEventItems.mockResolvedValue(items);
    bulkRevokeItems.mockResolvedValue({ revokedCount: 3 });

    await selectTwoRowsAndOpenMenu();
    const item = bulkBar().getByRole("menuitem", { name: /Revoke items/ });
    expect(item.textContent).toContain("Reset all issued items for 2 attendees");
    const dialog = clickMenuItemAndArmDialog(/Revoke items/, "Revoke items for 2 attendees?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await waitFor(() => {
      expect(bulkRevokeItems).toHaveBeenCalledWith("evt-1", ["att-1", "att-2"]);
    });
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("3 items revoked.", "success");
    });
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeNull());
  });

  it("toasts an info message (not an error) when nothing was issued for the selection", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchEventItems.mockResolvedValue(items);
    bulkRevokeItems.mockResolvedValue({ revokedCount: 0 });

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Revoke items/, "Revoke items for 2 attendees?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("No issued items to revoke for the selected attendees.", "info");
    });
  });

  it("Cancel closes the dialog without calling bulkRevokeItems, and keeps the selection", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchEventItems.mockResolvedValue(items);

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Revoke items/, "Revoke items for 2 attendees?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog", { name: "Revoke items for 2 attendees?" })).toBeNull();
    expect(bulkRevokeItems).not.toHaveBeenCalled();
    expect(document.querySelector(".attendees-bulkbar")).toBeTruthy();
  });

  it("shows an operator-safe error inside the dialog and keeps the selection when bulkRevokeItems fails", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchEventItems.mockResolvedValue(items);
    bulkRevokeItems.mockRejectedValueOnce(new ApiError(500, "secret_internal"));

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Revoke items/, "Revoke items for 2 attendees?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await screen.findByText("Revoke items failed.");
    expect(addToast).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Revoke items for 2 attendees?" })).toBeTruthy();
    expect(document.querySelector(".attendees-bulkbar")).toBeTruthy();
  });

  it("redirects to /login on a 401 instead of showing an inline error", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchEventItems.mockResolvedValue(items);
    bulkRevokeItems.mockRejectedValueOnce(new ApiError(401, "unauthorized"));
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, pathname: "/admin/events/evt-1/attendees" });

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Revoke items/, "Revoke items for 2 attendees?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith(
        `/login?next=${encodeURIComponent("/admin/events/evt-1/attendees")}`,
      );
    });
  });

  it("shows a generic inline error when bulkRevokeItems rejects with something other than ApiError", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchEventItems.mockResolvedValue(items);
    bulkRevokeItems.mockRejectedValueOnce(new Error("network down"));

    await selectTwoRowsAndOpenMenu();
    const dialog = clickMenuItemAndArmDialog(/Revoke items/, "Revoke items for 2 attendees?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await screen.findByText("Failed to revoke items.");
    expect(addToast).not.toHaveBeenCalled();
  });

  it("ignores a stale bulk-revoke-items error after navigating to a different event mid-request", async () => {
    let rejectRevoke!: (err: unknown) => void;
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchEventItems.mockResolvedValue(items);
    bulkRevokeItems.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectRevoke = reject;
      }),
    );

    const router = createMemoryRouter(
      [{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }],
      { initialEntries: ["/admin/events/evt-1/attendees"] },
    );
    render(<RouterProvider router={router} />);

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select John Smith" }));
    await waitFor(() => expect(bulkBar().getByText("2")).toBeTruthy());
    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));
    const dialog = clickMenuItemAndArmDialog(/Revoke items/, "Revoke items for 2 attendees?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });

    await act(async () => {
      rejectRevoke(new Error("network down"));
      await Promise.resolve();
    });

    expect(addToast).not.toHaveBeenCalled();
    expect(screen.queryByText("Failed to revoke items.")).toBeNull();
  });

  it("ignores a stale bulk-revoke-items completion after navigating to a different event mid-request", async () => {
    let resolveRevoke!: (value: { revokedCount: number }) => void;
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchEventItems.mockResolvedValue(items);
    bulkRevokeItems.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRevoke = resolve;
      }),
    );

    const router = createMemoryRouter(
      [{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }],
      { initialEntries: ["/admin/events/evt-1/attendees"] },
    );
    render(<RouterProvider router={router} />);

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select John Smith" }));
    await waitFor(() => expect(bulkBar().getByText("2")).toBeTruthy());
    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));
    const dialog = clickMenuItemAndArmDialog(/Revoke items/, "Revoke items for 2 attendees?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });

    await act(async () => {
      resolveRevoke({ revokedCount: 2 });
      await Promise.resolve();
    });

    expect(addToast).not.toHaveBeenCalledWith(expect.stringContaining("revoked"), "success");
  });

  it("disables the menu item when the event has no configured items", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchEventItems.mockResolvedValue([]);

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());
    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));

    const item = bulkBar().getByRole("menuitem", { name: /Revoke items/ }) as HTMLButtonElement;
    expect(item.disabled).toBe(true);
    expect(getTooltipText(item)).toContain("No items configured");
  });

  it("disables the menu item when nothing in the selection has anything issued, even though the event has configured items (CodeRabbit review)", async () => {
    const nothingIssuedRow = { ...rowA, has_issued_items: false };
    fetchEventAttendees.mockResolvedValue({ items: [nothingIssuedRow, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchEventItems.mockResolvedValue(items);

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());
    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));

    const item = bulkBar().getByRole("menuitem", { name: /Revoke items/ }) as HTMLButtonElement;
    expect(item.disabled).toBe(true);
    expect(getTooltipText(item)).toBe("None of the selected attendees have anything issued.");
  });

  it("lets the operator retry the items load from the bulk bar's More actions menu, without losing the selection", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchEventItems.mockRejectedValueOnce(new Error("network down"));

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());
    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));

    await waitFor(() => expect(bulkBar().getByText("Retry loading items")).toBeTruthy());

    fetchEventItems.mockResolvedValueOnce(items);
    fireEvent.click(bulkBar().getByText("Retry loading items"));

    await waitFor(() => {
      const item = bulkBar().getByRole("menuitem", { name: /Revoke items/ }) as HTMLButtonElement;
      expect(item.disabled).toBe(false);
    });
    // The selection survives the retry — the whole point was not losing it.
    expect(bulkBar().getByText("1")).toBeTruthy();
    // And the failure is over: it is no longer among the things the page says is wrong.
    const spoken = screen.getAllByRole("alert").find((el) => el.classList.contains("sr-only"))!;
    expect(spoken.textContent).not.toContain("Could not load items.");
  });

  it("says the items failure from page entry, keeps saying it while a retry runs, and says it again when the retry fails again", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    fetchEventItems.mockRejectedValueOnce(new Error("network down"));

    renderPage();
    await screen.findByText("Jane Doe");
    const announcer = () => screen.getAllByRole("alert").find((el) => el.classList.contains("sr-only"))!;
    // Nothing is selected and no menu is open: the failure is already spoken. (This file never mocks the
    // custom-field catalog, so that one is always among the messages too.)
    await waitFor(() => expect(announcer().textContent).toContain("Could not load items."));
    const before = announcer();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());
    fireEvent.click(bulkBar().getByRole("button", { name: "More actions" }));

    let failRetry: (error: Error) => void = () => {};
    fetchEventItems.mockImplementationOnce(
      () => new Promise((_, reject) => {
        failRetry = reject;
      }),
    );
    fireEvent.click(bulkBar().getByText("Retry loading items"));
    // The retry keeps the failure on screen (the same node, the same text) until it has an answer.
    expect(announcer()).toBe(before);
    expect(announcer().textContent).toContain("Could not load items.");

    await act(async () => failRetry(new Error("still down")));
    // Same text again, in a new node: that is what a live region announces. Retry has no busy flag of its own
    // to wait for here, so the end of the retry is the signal.
    await waitFor(() => expect(announcer()).not.toBe(before), { timeout: 3000 });
    expect(announcer().textContent).toContain("Could not load items.");
  });
});

describe("AttendeesPage bulk bar on mobile (PO review — bar must never change height)", () => {
  it("shortens 'More actions' to 'More' below 768px so it fits alongside the count, and the menu still works", async () => {
    mockMatchMedia(false);
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    expect(bulkBar().queryByRole("button", { name: "More actions" })).toBeNull();
    fireEvent.click(bulkBar().getByRole("button", { name: "More" }));
    expect(bulkBar().getByRole("menuitem", { name: /Export selected/ })).toBeTruthy();
  });

  it("keeps the full 'More actions' label at desktop widths", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    expect(bulkBar().getByRole("button", { name: "More actions" })).toBeTruthy();
  });

  it("moves 'Send tickets' into the 'More' menu below 768px instead of its own button, so count + Check in + More fit one line", async () => {
    mockMatchMedia(false);
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    sendEventBulk.mockResolvedValue({ batchId: "batch-1", queued: 1, skipped: 0, failed: 0 });

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    expect(bulkBar().queryByRole("button", { name: "Send tickets" })).toBeNull();
    expect(bulkBar().getByRole("button", { name: "Check in" })).toBeTruthy();

    fireEvent.click(bulkBar().getByRole("button", { name: "More" }));
    fireEvent.click(bulkBar().getByRole("menuitem", { name: /^Send tickets/ }));
    const confirmDialog = screen.getByRole("dialog", { name: "Send tickets?" });
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(sendEventBulk).toHaveBeenCalledWith("evt-1", {
        filter: { type: "attendee_ids", ids: ["att-1"] },
      });
    });
  });

  it("keeps 'Send tickets' as its own button at desktop widths", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Jane Doe" }));
    await waitFor(() => expect(document.querySelector(".attendees-bulkbar")).toBeTruthy());

    expect(bulkBar().getByRole("button", { name: "Send tickets" })).toBeTruthy();
  });
});


describe("AttendeesPage header 'Push updates' (event-wide, wallet configured)", () => {
  beforeEach(() => {
    triggerEventWideWalletPush.mockReset();
    pollWalletPushCompletion.mockReset().mockResolvedValue(undefined);
  });

  it("confirms, triggers the event-wide job, toasts that it's queued, and polls for completion", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    triggerEventWideWalletPush.mockResolvedValue({ jobId: "job-1" });

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Push updates/ }));

    const dialog = screen.getByRole("dialog", { name: "Push updates to every installed wallet pass?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Push updates" }));

    await waitFor(() => {
      expect(triggerEventWideWalletPush).toHaveBeenCalledWith("evt-1");
    });
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("Push queued - you'll see a summary once it finishes.", "info");
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Push updates to every installed wallet pass?" })).toBeNull();
    });
    await waitFor(() => {
      expect(pollWalletPushCompletion).toHaveBeenCalledWith(
        "evt-1",
        "job-1",
        expect.any(Function),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
  });

  it("shows an inline dialog error and keeps the dialog open when the trigger request fails", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    triggerEventWideWalletPush.mockRejectedValueOnce(new Error("network down"));

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Push updates/ }));

    const dialog = screen.getByRole("dialog", { name: "Push updates to every installed wallet pass?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Push updates" }));

    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toBe("Failed to push updates.");
    });
    expect(pollWalletPushCompletion).not.toHaveBeenCalled();
  });

  it("keeps the header item's label, marks it busy and disables it while the trigger request is in flight", async () => {
    let resolveTrigger!: (value: { jobId: string }) => void;
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    triggerEventWideWalletPush.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveTrigger = resolve;
      }),
    );

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Push updates/ }));
    const dialog = screen.getByRole("dialog", { name: "Push updates to every installed wallet pass?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Push updates" }));

    await waitFor(() => expect(triggerEventWideWalletPush).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    const busyItem = screen.getByRole("menuitem", { name: /^Push updates/ });
    expect(busyItem.getAttribute("aria-disabled")).toBe("true");
    expect(busyItem.getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByText(/Pushing updates…/)).toBeNull();

    // The dialog's backdrop is wired to onCancel unconditionally (unlike its Cancel button,
    // which the confirm-dialog component itself disables while loading) - onCancel's own busy
    // guard must be the thing keeping the dialog open here, not a disabled backdrop.
    fireEvent.click(document.querySelector(".at-modal-backdrop")!);
    expect(screen.getByRole("dialog", { name: "Push updates to every installed wallet pass?" })).toBeTruthy();

    await act(async () => {
      resolveTrigger({ jobId: "job-1" });
      await Promise.resolve();
    });
  });

  it("maps the 'already running' API error to its dedicated copy", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    triggerEventWideWalletPush.mockRejectedValueOnce(new ApiError(409, "wallet_push_already_running"));

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Push updates/ }));

    const dialog = screen.getByRole("dialog", { name: "Push updates to every installed wallet pass?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Push updates" }));

    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toBe(
        "A push is already running for this event. Try again once it finishes.",
      );
    });
  });

  it("closes without triggering when Cancel is clicked", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Push updates/ }));

    const dialog = screen.getByRole("dialog", { name: "Push updates to every installed wallet pass?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog", { name: "Push updates to every installed wallet pass?" })).toBeNull();
    expect(triggerEventWideWalletPush).not.toHaveBeenCalled();
  });

  it("toasts a fallback message when the completion poll itself fails (not aborted)", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    triggerEventWideWalletPush.mockResolvedValue({ jobId: "job-1" });
    pollWalletPushCompletion.mockRejectedValueOnce(new Error("network down"));

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Push updates/ }));
    const dialog = screen.getByRole("dialog", { name: "Push updates to every installed wallet pass?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Push updates" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("Could not refresh wallet push status.", "info");
    });
  });

  it("does not toast a poll failure once the operator has navigated to a different event mid-poll", async () => {
    let rejectPoll!: (err: unknown) => void;
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    triggerEventWideWalletPush.mockResolvedValue({ jobId: "job-1" });
    pollWalletPushCompletion.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectPoll = reject;
      }),
    );

    const router = createMemoryRouter(
      [{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }],
      { initialEntries: ["/admin/events/evt-1/attendees"] },
    );
    render(<RouterProvider router={router} />);

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Push updates/ }));
    const dialog = screen.getByRole("dialog", { name: "Push updates to every installed wallet pass?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Push updates" }));

    await waitFor(() => expect(pollWalletPushCompletion).toHaveBeenCalled());

    // Navigating to a different event aborts the poll's AbortController (cleanup effect keyed on
    // eventId) before the rejection below settles - the poll's own catch checks ac.signal.aborted
    // and must skip the toast rather than reporting a stale event's failure.
    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });

    await act(async () => {
      rejectPoll(new Error("network down"));
      await Promise.resolve();
    });

    expect(addToast).not.toHaveBeenCalledWith("Could not refresh wallet push status.", "info");
  });

  it("ignores a stale success (queued toast + poll) after navigating to a different event mid-request (CodeRabbit review)", async () => {
    let resolveTrigger!: (value: { jobId: string }) => void;
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    triggerEventWideWalletPush.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveTrigger = resolve;
      }),
    );

    const router = createMemoryRouter(
      [{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }],
      { initialEntries: ["/admin/events/evt-1/attendees"] },
    );
    render(<RouterProvider router={router} />);

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Push updates/ }));
    const dialog = screen.getByRole("dialog", { name: "Push updates to every installed wallet pass?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Push updates" }));

    await waitFor(() => expect(triggerEventWideWalletPush).toHaveBeenCalledWith("evt-1"));

    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });

    await act(async () => {
      resolveTrigger({ jobId: "job-1" });
      await Promise.resolve();
    });

    expect(addToast).not.toHaveBeenCalledWith("Push queued - you'll see a summary once it finishes.", "info");
    expect(pollWalletPushCompletion).not.toHaveBeenCalled();
    // The confirmation belonged to evt-1, so it closed with the navigation instead of lingering on evt-2.
    expect(screen.queryByRole("dialog", { name: "Push updates to every installed wallet pass?" })).toBeNull();
  });

  it("ignores a stale trigger error after navigating to a different event mid-request (CodeRabbit review)", async () => {
    let rejectTrigger!: (err: unknown) => void;
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    triggerEventWideWalletPush.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectTrigger = reject;
      }),
    );

    const router = createMemoryRouter(
      [{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }],
      { initialEntries: ["/admin/events/evt-1/attendees"] },
    );
    render(<RouterProvider router={router} />);

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Push updates/ }));
    const dialog = screen.getByRole("dialog", { name: "Push updates to every installed wallet pass?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Push updates" }));

    await waitFor(() => expect(triggerEventWideWalletPush).toHaveBeenCalledWith("evt-1"));

    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });

    await act(async () => {
      rejectTrigger(new Error("network down"));
      await Promise.resolve();
    });

    // The dialog closed with the navigation, and the failed evt-1 request must not put its error onto a
    // dialog the operator opens for evt-2.
    expect(screen.queryByRole("dialog", { name: "Push updates to every installed wallet pass?" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Push updates/ }));
    const evt2Dialog = screen.getByRole("dialog", { name: "Push updates to every installed wallet pass?" });
    expect(within(evt2Dialog).queryByRole("alert")).toBeNull();
  });
});

describe("AttendeesPage header 'Refresh status' (event-wide, wallet configured)", () => {
  beforeEach(() => {
    triggerEventWideWalletRefreshStatus.mockReset();
    pollWalletRefreshStatusCompletion.mockReset().mockResolvedValue(undefined);
  });

  it("confirms, triggers the event-wide job, toasts that it's queued, and polls for completion", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    triggerEventWideWalletRefreshStatus.mockResolvedValue({ jobId: "job-1" });

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Refresh status/ }));

    const dialog = screen.getByRole("dialog", { name: "Refresh the wallet status for every active wallet pass?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Refresh status" }));

    await waitFor(() => {
      expect(triggerEventWideWalletRefreshStatus).toHaveBeenCalledWith("evt-1");
    });
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("Refresh queued - you'll see a summary once it finishes.", "info");
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Refresh the wallet status for every active wallet pass?" })).toBeNull();
    });
    await waitFor(() => {
      expect(pollWalletRefreshStatusCompletion).toHaveBeenCalledWith(
        "evt-1",
        "job-1",
        expect.any(Function),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
  });

  it("shows an inline dialog error and keeps the dialog open when the trigger request fails", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    triggerEventWideWalletRefreshStatus.mockRejectedValueOnce(new Error("network down"));

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Refresh status/ }));

    const dialog = screen.getByRole("dialog", { name: "Refresh the wallet status for every active wallet pass?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Refresh status" }));

    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toBe("Failed to refresh wallet status.");
    });
    expect(pollWalletRefreshStatusCompletion).not.toHaveBeenCalled();
  });

  it("closes without triggering when Cancel is clicked", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Refresh status/ }));

    const dialog = screen.getByRole("dialog", { name: "Refresh the wallet status for every active wallet pass?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(
      screen.queryByRole("dialog", { name: "Refresh the wallet status for every active wallet pass?" }),
    ).toBeNull();
    expect(triggerEventWideWalletRefreshStatus).not.toHaveBeenCalled();
  });

  it("keeps the header item's label, marks it busy and disables it while the trigger request is in flight", async () => {
    let resolveTrigger!: (value: { jobId: string }) => void;
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    triggerEventWideWalletRefreshStatus.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveTrigger = resolve;
      }),
    );

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Refresh status/ }));
    const dialog = screen.getByRole("dialog", { name: "Refresh the wallet status for every active wallet pass?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Refresh status" }));

    await waitFor(() => expect(triggerEventWideWalletRefreshStatus).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    const busyItem = screen.getByRole("menuitem", { name: /^Refresh status/ });
    expect(busyItem.getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByText(/Refreshing status…/)).toBeNull();
    expect(busyItem.getAttribute("aria-disabled")).toBe("true");

    // The dialog's backdrop is wired to onCancel unconditionally (unlike its Cancel button,
    // which the confirm-dialog component itself disables while loading) - onCancel's own busy
    // guard must be the thing keeping the dialog open here, not a disabled backdrop.
    fireEvent.click(document.querySelector(".at-modal-backdrop")!);
    expect(
      screen.getByRole("dialog", { name: "Refresh the wallet status for every active wallet pass?" }),
    ).toBeTruthy();

    await act(async () => {
      resolveTrigger({ jobId: "job-1" });
      await Promise.resolve();
    });
  });

  it("reloads the attendee list once the background job's poll reports success (P2 review)", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    triggerEventWideWalletRefreshStatus.mockResolvedValue({ jobId: "job-1" });

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Refresh status/ }));
    const dialog = screen.getByRole("dialog", { name: "Refresh the wallet status for every active wallet pass?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Refresh status" }));

    await waitFor(() => expect(pollWalletRefreshStatusCompletion).toHaveBeenCalled());
    const callsBefore = fetchEventAttendees.mock.calls.length;
    const options = pollWalletRefreshStatusCompletion.mock.calls[0]?.[3] as { onSuccess?: () => void };

    act(() => options.onSuccess?.());

    await waitFor(() => {
      expect(fetchEventAttendees.mock.calls.length).toBeGreaterThan(callsBefore);
    });
  });

  it("toasts a fallback message when the completion poll itself fails (not aborted)", async () => {
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    triggerEventWideWalletRefreshStatus.mockResolvedValue({ jobId: "job-1" });
    pollWalletRefreshStatusCompletion.mockRejectedValueOnce(new Error("network down"));

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Refresh status/ }));
    const dialog = screen.getByRole("dialog", { name: "Refresh the wallet status for every active wallet pass?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Refresh status" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("Could not refresh wallet status.", "info");
    });
  });

  it("ignores a stale success (queued toast + poll) after navigating to a different event mid-request (CodeRabbit review)", async () => {
    let resolveTrigger!: (value: { jobId: string }) => void;
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    triggerEventWideWalletRefreshStatus.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveTrigger = resolve;
      }),
    );

    const router = createMemoryRouter(
      [{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }],
      { initialEntries: ["/admin/events/evt-1/attendees"] },
    );
    render(<RouterProvider router={router} />);

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Refresh status/ }));
    const dialog = screen.getByRole("dialog", { name: "Refresh the wallet status for every active wallet pass?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Refresh status" }));

    await waitFor(() => expect(triggerEventWideWalletRefreshStatus).toHaveBeenCalledWith("evt-1"));

    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });

    await act(async () => {
      resolveTrigger({ jobId: "job-1" });
      await Promise.resolve();
    });

    expect(addToast).not.toHaveBeenCalledWith("Refresh queued - you'll see a summary once it finishes.", "info");
    expect(pollWalletRefreshStatusCompletion).not.toHaveBeenCalled();
    // The confirmation belonged to evt-1, so it closed with the navigation instead of lingering on evt-2.
    expect(screen.queryByRole("dialog", { name: "Refresh the wallet status for every active wallet pass?" })).toBeNull();
  });

  it("ignores a stale trigger error after navigating to a different event mid-request (CodeRabbit review)", async () => {
    let rejectTrigger!: (err: unknown) => void;
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    triggerEventWideWalletRefreshStatus.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectTrigger = reject;
      }),
    );

    const router = createMemoryRouter(
      [{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }],
      { initialEntries: ["/admin/events/evt-1/attendees"] },
    );
    render(<RouterProvider router={router} />);

    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Refresh status/ }));
    const dialog = screen.getByRole("dialog", { name: "Refresh the wallet status for every active wallet pass?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Refresh status" }));

    await waitFor(() => expect(triggerEventWideWalletRefreshStatus).toHaveBeenCalledWith("evt-1"));

    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });

    await act(async () => {
      rejectTrigger(new Error("network down"));
      await Promise.resolve();
    });

    // The dialog closed with the navigation, and the failed evt-1 request must not put its error onto a
    // dialog the operator opens for evt-2.
    expect(screen.queryByRole("dialog", { name: "Refresh the wallet status for every active wallet pass?" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Refresh status/ }));
    const evt2Dialog = screen.getByRole("dialog", { name: "Refresh the wallet status for every active wallet pass?" });
    expect(within(evt2Dialog).queryByRole("alert")).toBeNull();
  });
});

/** The two event-wide wallet confirmations behind the header's "More actions", one table for both. The
 * page stays mounted when the route's `:eventId` changes, so each confirmation has to be tied to the event
 * it was opened on: a dialog left over from evt-1 must never be able to queue a job for evt-2. */
describe.each([
  {
    action: "Push updates",
    trigger: triggerEventWideWalletPush,
    poll: pollWalletPushCompletion,
    menuItem: /^Push updates/,
    dialogTitle: "Push updates to every installed wallet pass?",
    confirmLabel: "Push updates",
    queuedToast: "Push queued - you'll see a summary once it finishes.",
  },
  {
    action: "Refresh status",
    trigger: triggerEventWideWalletRefreshStatus,
    poll: pollWalletRefreshStatusCompletion,
    menuItem: /^Refresh status/,
    dialogTitle: "Refresh the wallet status for every active wallet pass?",
    confirmLabel: "Refresh status",
    queuedToast: "Refresh queued - you'll see a summary once it finishes.",
  },
])(
  "AttendeesPage header '$action' confirmation follows the event it was opened on",
  ({ trigger, poll, menuItem, dialogTitle, confirmLabel, queuedToast }) => {
    function renderOnRouter() {
      const router = createMemoryRouter(
        [{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }],
        { initialEntries: ["/admin/events/evt-1/attendees"] },
      );
      render(<RouterProvider router={router} />);
      return router;
    }

    /** Navigates and waits until the page has loaded that event's attendees. */
    async function navigateTo(router: ReturnType<typeof createMemoryRouter>, eventId: string) {
      const callsBefore = fetchEventAttendees.mock.calls.length;
      await act(async () => router.navigate(`/admin/events/${eventId}/attendees`));
      await waitFor(() => {
        expect(fetchEventAttendees.mock.calls.slice(callsBefore).some((call) => call[0] === eventId)).toBe(true);
      });
    }

    function openConfirmation() {
      fireEvent.click(screen.getByRole("button", { name: "More actions" }));
      fireEvent.click(screen.getByRole("menuitem", { name: menuItem }));
      return screen.getByRole("dialog", { name: dialogTitle });
    }

    beforeEach(() => {
      trigger.mockReset().mockResolvedValue({ jobId: "job-1" });
      poll.mockReset().mockResolvedValue(undefined);
      fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
    });

    it("closes when the route moves to another event, so confirming cannot queue a job for it", async () => {
      const router = renderOnRouter();
      await screen.findByText("Jane Doe");
      openConfirmation();

      await navigateTo(router, "evt-2");

      expect(screen.queryByRole("dialog", { name: dialogTitle })).toBeNull();
      expect(screen.queryByRole("button", { name: confirmLabel })).toBeNull();
      expect(trigger).not.toHaveBeenCalled();
      expect(poll).not.toHaveBeenCalled();
      expect(addToast).not.toHaveBeenCalledWith(queuedToast, "info");

      // Opening it again on evt-2 is a fresh confirmation: only now, and only for evt-2, is a job queued.
      const evt2Dialog = openConfirmation();
      expect(trigger).not.toHaveBeenCalled();
      fireEvent.click(within(evt2Dialog).getByRole("button", { name: confirmLabel }));
      await waitFor(() => expect(trigger).toHaveBeenCalledTimes(1));
      expect(trigger).toHaveBeenCalledWith("evt-2");
    });

    it("does not come back when the operator returns to the event it was opened on", async () => {
      const router = renderOnRouter();
      await screen.findByText("Jane Doe");
      openConfirmation();

      await navigateTo(router, "evt-2");
      await navigateTo(router, "evt-1");

      expect(screen.queryByRole("dialog", { name: dialogTitle })).toBeNull();
      expect(trigger).not.toHaveBeenCalled();
    });

    it("takes its inline error along: neither evt-2 nor a return to evt-1 shows the failed confirmation again", async () => {
      trigger.mockRejectedValueOnce(new Error("network down"));
      const router = renderOnRouter();
      await screen.findByText("Jane Doe");
      const dialog = openConfirmation();
      fireEvent.click(within(dialog).getByRole("button", { name: confirmLabel }));
      await within(dialog).findByRole("alert");

      await navigateTo(router, "evt-2");
      expect(screen.queryByRole("dialog", { name: dialogTitle })).toBeNull();

      await navigateTo(router, "evt-1");
      expect(screen.queryByRole("dialog", { name: dialogTitle })).toBeNull();
      expect(trigger).toHaveBeenCalledTimes(1);
    });
  },
);

describe("AttendeesPage header 'Void active passes' (event-wide, wallet configured)", () => {
  const DIALOG = "Void every active wallet pass for this event?";

  beforeEach(() => {
    triggerEventWideWalletVoidActive.mockReset();
    pollWalletCleanupCompletion.mockReset().mockResolvedValue(undefined);
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
  });

  /** Opens the header menu and the confirm dialog of the event-wide void. */
  async function openVoidActiveDialog() {
    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Void active passes/ }));
    return screen.getByRole("dialog", { name: DIALOG });
  }

  it("confirms, queues the event-wide job, toasts that it's queued, and polls for completion", async () => {
    triggerEventWideWalletVoidActive.mockResolvedValue({ jobId: "job-1" });

    const dialog = await openVoidActiveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Void all" }));

    await waitFor(() => expect(triggerEventWideWalletVoidActive).toHaveBeenCalledWith("evt-1"));
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("Voiding started. You'll see a summary when it's done.", "info");
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: DIALOG })).toBeNull());
    await waitFor(() => {
      expect(pollWalletCleanupCompletion).toHaveBeenCalledWith(
        "void_active",
        "evt-1",
        "job-1",
        expect.any(Function),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
  });

  it("is also offered with the Wallet switch off (it only needs the event's credentials)", async () => {
    mockWalletEnabled = false;

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));

    expect(screen.getByRole("menuitem", { name: /^Void active passes/ })).toBeTruthy();
  });

  it("is not offered when the event has no wallet configured", async () => {
    mockWalletConfigured = false;

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));

    expect(screen.queryByRole("menuitem", { name: /^Void active passes/ })).toBeNull();
  });

  it("shows an inline dialog error and keeps the dialog open when queueing fails", async () => {
    triggerEventWideWalletVoidActive.mockRejectedValueOnce(new Error("network down"));

    const dialog = await openVoidActiveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Void all" }));

    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toBe("Failed to void the wallet passes.");
    });
    expect(pollWalletCleanupCompletion).not.toHaveBeenCalled();
  });

  it("closes without queueing anything when Cancel is clicked", async () => {
    const dialog = await openVoidActiveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog", { name: DIALOG })).toBeNull();
    expect(triggerEventWideWalletVoidActive).not.toHaveBeenCalled();
  });

  it("shows the busy label and keeps the dialog open while the request is in flight", async () => {
    let resolveTrigger!: (value: { jobId: string }) => void;
    triggerEventWideWalletVoidActive.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveTrigger = resolve;
      }),
    );

    const dialog = await openVoidActiveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Void all" }));
    await waitFor(() => expect(triggerEventWideWalletVoidActive).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menuitem", { name: /^Voiding passes…/ }).getAttribute("aria-disabled")).toBe("true");
    // The backdrop is wired to onCancel unconditionally: the hook's own busy guard keeps it open.
    fireEvent.click(document.querySelector(".at-modal-backdrop")!);
    expect(screen.getByRole("dialog", { name: DIALOG })).toBeTruthy();

    await act(async () => {
      resolveTrigger({ jobId: "job-1" });
      await Promise.resolve();
    });
  });

  it("reloads the attendee list once the background job reports success", async () => {
    triggerEventWideWalletVoidActive.mockResolvedValue({ jobId: "job-1" });

    const dialog = await openVoidActiveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Void all" }));
    await waitFor(() => expect(pollWalletCleanupCompletion).toHaveBeenCalled());
    const callsBefore = fetchEventAttendees.mock.calls.length;
    const options = pollWalletCleanupCompletion.mock.calls[0]?.[4] as { onSuccess?: () => void };

    act(() => options.onSuccess?.());

    await waitFor(() => expect(fetchEventAttendees.mock.calls.length).toBeGreaterThan(callsBefore));
  });

  it("toasts a fallback when the completion poll itself fails (not aborted)", async () => {
    triggerEventWideWalletVoidActive.mockResolvedValue({ jobId: "job-1" });
    pollWalletCleanupCompletion.mockRejectedValueOnce(new Error("network down"));

    const dialog = await openVoidActiveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Void all" }));

    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith(
        "Could not check on the voiding. It may still be running in the background.",
        "info",
      );
    });
  });

  it("closes the dialog when the route moves to another event, and voids the new event only after its own confirmation", async () => {
    triggerEventWideWalletVoidActive.mockResolvedValue({ jobId: "job-2" });
    const router = createMemoryRouter([{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }], {
      initialEntries: ["/admin/events/evt-1/attendees"],
    });
    render(<RouterProvider router={router} />);
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Void active passes/ }));
    expect(screen.getByRole("dialog", { name: DIALOG })).toBeTruthy();

    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });

    // Nothing left open to click: the confirmation belonged to evt-1.
    expect(screen.queryByRole("dialog", { name: DIALOG })).toBeNull();
    expect(triggerEventWideWalletVoidActive).not.toHaveBeenCalled();

    // Confirming again on the new event voids that event, after opening its own dialog.
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Void active passes/ }));
    fireEvent.click(within(screen.getByRole("dialog", { name: DIALOG })).getByRole("button", { name: "Void all" }));
    await waitFor(() => expect(triggerEventWideWalletVoidActive).toHaveBeenCalledWith("evt-2"));
  });

  it("does not come back when the operator returns to the event it was opened on", async () => {
    const router = createMemoryRouter([{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }], {
      initialEntries: ["/admin/events/evt-1/attendees"],
    });
    render(<RouterProvider router={router} />);
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Void active passes/ }));
    expect(screen.getByRole("dialog", { name: DIALOG })).toBeTruthy();

    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });
    await act(async () => router.navigate("/admin/events/evt-1/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees.mock.calls.filter((call) => call[0] === "evt-1").length).toBeGreaterThan(1);
    });

    // The confirmation from before the round trip must not silently reappear and be confirmable -
    // it belonged to a menu click that is no longer the one that's open.
    expect(screen.queryByRole("dialog", { name: DIALOG })).toBeNull();
    expect(triggerEventWideWalletVoidActive).not.toHaveBeenCalled();
  });

  it("shows the server's message inline when a void is already running for the event", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    triggerEventWideWalletVoidActive.mockRejectedValueOnce(new ApiError(409, "wallet_cleanup_already_running"));

    const dialog = await openVoidActiveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Void all" }));

    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toBe(
        "A wallet clean-up job is already running for this event. Try again once it finishes.",
      );
    });
    expect(pollWalletCleanupCompletion).not.toHaveBeenCalled();
  });

  it("ignores a stale success after navigating to a different event mid-request", async () => {
    let resolveTrigger!: (value: { jobId: string }) => void;
    triggerEventWideWalletVoidActive.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveTrigger = resolve;
      }),
    );
    const router = createMemoryRouter([{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }], {
      initialEntries: ["/admin/events/evt-1/attendees"],
    });
    render(<RouterProvider router={router} />);
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Void active passes/ }));
    fireEvent.click(within(screen.getByRole("dialog", { name: DIALOG })).getByRole("button", { name: "Void all" }));
    await waitFor(() => expect(triggerEventWideWalletVoidActive).toHaveBeenCalledWith("evt-1"));

    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });
    await act(async () => {
      resolveTrigger({ jobId: "job-1" });
      await Promise.resolve();
    });

    expect(addToast).not.toHaveBeenCalledWith("Voiding started. You'll see a summary when it's done.", "info");
    expect(pollWalletCleanupCompletion).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: DIALOG })).toBeNull();
  });

  it("ignores a stale error after navigating to a different event mid-request", async () => {
    let rejectTrigger!: (err: unknown) => void;
    triggerEventWideWalletVoidActive.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectTrigger = reject;
      }),
    );
    const router = createMemoryRouter([{ path: "/admin/events/:eventId/attendees", element: <AttendeesPage /> }], {
      initialEntries: ["/admin/events/evt-1/attendees"],
    });
    render(<RouterProvider router={router} />);
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Void active passes/ }));
    const dialog = screen.getByRole("dialog", { name: DIALOG });
    fireEvent.click(within(dialog).getByRole("button", { name: "Void all" }));
    await waitFor(() => expect(triggerEventWideWalletVoidActive).toHaveBeenCalledWith("evt-1"));

    await act(async () => router.navigate("/admin/events/evt-2/attendees"));
    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith("evt-2", expect.anything(), expect.anything());
    });
    await act(async () => {
      rejectTrigger(new Error("network down"));
      await Promise.resolve();
    });

    expect(within(dialog).queryByRole("alert")).toBeNull();
  });
});

// The confirmation's event-scoped behaviour (closes on navigation, does not come back, drops a
// stale success/error) comes from the same useWalletCleanupAction hook the "Void active passes"
// suite above already exercises in full at the AttendeesPage level, and again at the hook level in
// useWalletVoidActive.test.tsx - this block only checks the "Remove inactive passes" wiring that
// actually differs: which endpoint, copy, and dialog text are used.
describe("AttendeesPage header 'Remove inactive passes' (event-wide, wallet configured)", () => {
  const DIALOG = "Remove inactive wallet passes for this event?";

  beforeEach(() => {
    triggerEventWideWalletRemoveInactive.mockReset();
    pollWalletCleanupCompletion.mockReset().mockResolvedValue(undefined);
    fetchEventAttendees.mockResolvedValue({ items: [rowA, rowB, rowC], total: 3, page: 1, pageSize: 25 });
  });

  async function openRemoveInactiveDialog() {
    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Remove inactive passes/ }));
    return screen.getByRole("dialog", { name: DIALOG });
  }

  it("confirms, queues the event-wide job, toasts that it's queued, and polls with the 'remove_inactive' action", async () => {
    triggerEventWideWalletRemoveInactive.mockResolvedValue({ jobId: "job-1" });

    const dialog = await openRemoveInactiveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove all" }));

    await waitFor(() => expect(triggerEventWideWalletRemoveInactive).toHaveBeenCalledWith("evt-1"));
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith("Removing started. You'll see a summary when it's done.", "info");
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: DIALOG })).toBeNull());
    await waitFor(() => {
      expect(pollWalletCleanupCompletion).toHaveBeenCalledWith(
        "remove_inactive",
        "evt-1",
        "job-1",
        expect.any(Function),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
  });

  it("is also offered with the Wallet switch off (it only needs the event's credentials)", async () => {
    mockWalletEnabled = false;

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));

    expect(screen.getByRole("menuitem", { name: /^Remove inactive passes/ })).toBeTruthy();
  });

  it("is not offered when the event has no wallet configured", async () => {
    mockWalletConfigured = false;

    renderPage();
    await screen.findByText("Jane Doe");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));

    expect(screen.queryByRole("menuitem", { name: /^Remove inactive passes/ })).toBeNull();
  });

  it("shows an inline dialog error and keeps the dialog open when queueing fails", async () => {
    triggerEventWideWalletRemoveInactive.mockRejectedValueOnce(new Error("network down"));

    const dialog = await openRemoveInactiveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove all" }));

    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toBe("Failed to remove the wallet passes.");
    });
    expect(pollWalletCleanupCompletion).not.toHaveBeenCalled();
  });

  it("closes without queueing anything when Cancel is clicked", async () => {
    const dialog = await openRemoveInactiveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog", { name: DIALOG })).toBeNull();
    expect(triggerEventWideWalletRemoveInactive).not.toHaveBeenCalled();
  });

  it("shows the busy label while the request is in flight", async () => {
    let resolveTrigger!: (value: { jobId: string }) => void;
    triggerEventWideWalletRemoveInactive.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveTrigger = resolve;
      }),
    );

    const dialog = await openRemoveInactiveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove all" }));
    await waitFor(() => expect(triggerEventWideWalletRemoveInactive).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menuitem", { name: /^Removing passes…/ }).getAttribute("aria-disabled")).toBe("true");

    await act(async () => {
      resolveTrigger({ jobId: "job-1" });
      await Promise.resolve();
    });
  });

  it("reloads the attendee list once the background job reports success", async () => {
    triggerEventWideWalletRemoveInactive.mockResolvedValue({ jobId: "job-1" });

    const dialog = await openRemoveInactiveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove all" }));
    await waitFor(() => expect(pollWalletCleanupCompletion).toHaveBeenCalled());
    const callsBefore = fetchEventAttendees.mock.calls.length;
    const options = pollWalletCleanupCompletion.mock.calls[0]?.[4] as { onSuccess?: () => void };

    act(() => options.onSuccess?.());

    await waitFor(() => expect(fetchEventAttendees.mock.calls.length).toBeGreaterThan(callsBefore));
  });

  it("shows the server's message inline when a removal is already running for the event", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    triggerEventWideWalletRemoveInactive.mockRejectedValueOnce(new ApiError(409, "wallet_cleanup_already_running"));

    const dialog = await openRemoveInactiveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove all" }));

    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toBe(
        "A wallet clean-up job is already running for this event. Try again once it finishes.",
      );
    });
    expect(pollWalletCleanupCompletion).not.toHaveBeenCalled();
  });
});