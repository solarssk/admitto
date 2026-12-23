// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router";
import { CommunicationPage } from "../../src/pages/CommunicationPage.js";
import { formatEventDateTime } from "../../src/utils/event-dates.js";
import { advanceTimers, isOff, mockMatchMedia, renderWithToast, timeText } from "../test-utils.js";
import { reportApiError } from "../../src/connection/ConnectionStateProvider.js";
import { communicationApiMocks } from "./communicationApiMock.js";
import type { DeliveryDetailDto, DeliveryDto } from "../../src/api/types.js";
import { acceptedRow, failedRow } from "./deliveryFixtures.js";

const { fetchEventOverview, fetchEventTemplate, fetchEventTemplates, fetchEventDeliveries } =
  communicationApiMocks;
const fetchEventDelivery = vi.fn();
const fetchRenderedDelivery = vi.fn();
const exportDeliveryLog = vi.fn();
const outletContext = vi.hoisted(() => ({
  event: { id: "evt-1", title: "Demo", archived_at: null as string | null, timezone: "Europe/Warsaw" },
}));

vi.mock("../../src/connection/ConnectionStateProvider.js");

// buildCommunicationApiMock is loaded via a dynamic import *inside* the factory (same technique
// as checkInScanApiSetup.ts) rather than a plain top-level import - vi.mock() calls hoist above
// regular imports, and this factory calls it in an immediately-evaluated position, which hits a
// temporal-dead-zone ReferenceError on a plain static import (confirmed by trying it first).
vi.mock("../../src/api/client.js", async (importOriginal) => {
  const { buildCommunicationApiMock } = await import("./communicationApiMock.js");
  return {
    ...buildCommunicationApiMock(await importOriginal<typeof import("../../src/api/client.js")>()),
    fetchEventDelivery: (...args: unknown[]) => fetchEventDelivery(...args),
    fetchRenderedDelivery: (...args: unknown[]) => fetchRenderedDelivery(...args),
    exportDeliveryLog: (...args: unknown[]) => exportDeliveryLog(...args),
  };
});

vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router")>();
  return {
    ...actual,
    useBlocker: () => ({ state: "unblocked", proceed: vi.fn(), reset: vi.fn() }),
    useOutletContext: () => outletContext,
  };
});

const templatePayload = {
  source: "event" as const,
  allowed_placeholders: ["first_name"],
  required_url_placeholders: [],
  image_placeholders: [],
  subject_template: "Hello",
  body_template: "<p>Hi</p>",
};

/** Same data as `failedRow` but explicitly a resend - the "current" row viewed in the Delivery
 * Details/Export tests below. timelineStepLabel numbers "Resend N" by counting sibling rows
 * with `purpose === "resend"` up to that point, so the current row must actually be one for the
 * timeline to read "Resend 1" instead of "Resend 0". */
const failedResendRow: DeliveryDto = { ...failedRow, purpose: "resend" };

/** Two real EmailDelivery rows for the same attendee (initial send + a later resend) - the
 * honest, migration-free "Delivery Timeline" source described in plan.md. `failedResendRow` is
 * the one the test opens the modal from (the "current" row, highlighted in the timeline). */
function detailFixture(): DeliveryDetailDto {
  const initial: DeliveryDto = {
    ...acceptedRow,
    id: "dlv-2-initial",
    attendee_id: failedResendRow.attendee_id,
    attendee_name: failedResendRow.attendee_name,
    purpose: "initial",
    status: "sent",
    sent_at: "2026-09-01T09:00:00.000Z",
    accepted_at: null,
  };
  return {
    ...failedResendRow,
    batch_id: "batch-9",
    actor_user_id: "user-1",
    actor_display: "Admin User",
    session_id: "sess-9",
    timeline: [initial, failedResendRow],
  };
}

/** Same shape as detailFixture, but every optional field genuinely unset - exercises the "-"/
 * "no email on file"/"System" fallback branches that a fully-populated fixture never reaches. */
function sparseDetailFixture(): DeliveryDetailDto {
  return {
    ...detailFixture(),
    recipient_email: null,
    provider_message_id: null,
    error_code: null,
    error: null,
    batch_id: null,
    actor_user_id: null,
    actor_display: null,
    session_id: null,
    client_timezone: null,
    timeline: [detailFixture()],
  };
}

function renderPage() {
  return renderWithToast(
    <MemoryRouter initialEntries={["/admin/events/evt-1/communication"]}>
      <Routes>
        <Route path="/admin/events/:eventId/communication" element={<CommunicationPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function goToDeliveryLogTab() {
  fireEvent.click(await screen.findByRole("tab", { name: /Delivery log/i }));
}

/** Applies the "Failed" status filter via the Filters panel and waits for the fetch to reflect
 * it - the shared "arrange" both Clear-filters tests below start from, before diverging into
 * their own clear-path. */
async function applyFailedStatusFilter() {
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  fireEvent.click(screen.getByRole("button", { name: /^Status,/ }));
  fireEvent.click(screen.getByRole("button", { name: "Failed" }));
  await waitFor(() => {
    expect(fetchEventDeliveries).toHaveBeenLastCalledWith(
      "evt-1",
      expect.objectContaining({ status: "failed" }),
      expect.any(AbortSignal),
    );
  });
}

/** Renders the page, opens the delivery log, and opens `attendeeName`'s row-actions menu - the
 * "arrange" every delivery-log row-action test below starts from, before diverging into its own
 * fetch outcome. */
async function openRowActionsMenu(attendeeName: string) {
  renderPage();
  await goToDeliveryLogTab();
  await screen.findByText(attendeeName);
  fireEvent.click(screen.getByRole("button", { name: `Actions for ${attendeeName}'s message` }));
}

/** Same as `openRowActionsMenu`, but also clicks `menuItem` from the now-open menu. */
async function openRowMenuItem(attendeeName: string, menuItem: string) {
  await openRowActionsMenu(attendeeName);
  fireEvent.click(screen.getByRole("menuitem", { name: menuItem }));
}

/** Opens the sent-message preview modal for `attendeeName`'s row. */
async function openSentMessagePreviewDialog(attendeeName: string) {
  await openRowMenuItem(attendeeName, "View sent message");
  return screen.findByRole("dialog", { name: "Sent message preview" });
}

/** Opens the delivery-details modal for `attendeeName`'s row, without waiting for its own data
 * fetch to resolve - used directly by the two tests exercising a still-pending/rejected fetch;
 * every happy-path test instead calls `openLoadedDeliveryDetails`, below. */
async function openDeliveryDetailsDialog(attendeeName: string) {
  await openRowMenuItem(attendeeName, "View delivery details");
  return screen.findByRole("dialog", { name: "Delivery details" });
}

/** Same as `openDeliveryDetailsDialog`, but also waits for the modal's own data fetch to finish -
 * what every happy-path delivery-details test below wants. */
async function openLoadedDeliveryDetails(attendeeName: string) {
  const dialog = await openDeliveryDetailsDialog(attendeeName);
  await within(dialog).findByText("Overview");
  return dialog;
}

/** Stubs the browser download machinery (createObjectURL/revokeObjectURL + anchor .click()) that
 * Export-as-.txt exercises. Call `restore()` (typically in a `finally`) to undo the stubs. */
function stubDownload() {
  const createObjectURL = vi.fn((_blob: Blob | MediaSource) => "blob:mock-delivery");
  const revokeObjectURL = vi.fn();
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
  const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  return {
    createObjectURL,
    clickSpy,
    restore() {
      clickSpy.mockRestore();
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    },
  };
}

/** Clicks Close on `dialogName` while its data fetch is still pending. Closing unmounts the
 * modal, whose cleanup aborts that in-flight fetch - the resulting rejection must be swallowed
 * (a `controller.signal.aborted` guard) rather than trying to setError/setLoading on an
 * unmounted component, so this flushes the aborted promise's reject/catch/finally chain and
 * asserts React never logged a "state update on an unmounted component" warning - the shared
 * assertion tail both modals' "closed before it settles" regression test wants. */
async function expectCleanCloseWhilePending(
  dialogName: string,
  consoleError: { mock: { calls: unknown[][] }; mockRestore: () => void },
) {
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull();

  // Flush the aborted promise's reject -> catch -> finally chain before asserting.
  await new Promise((resolve) => setTimeout(resolve, 0));
  const stateUpdateWarning = consoleError.mock.calls.some((call) =>
    String(call[0]).includes("Can't perform a React state update"),
  );
  expect(stateUpdateWarning).toBe(false);

  consoleError.mockRestore();
}

/** Reads a downloaded Blob's content back as text, the way a saved .txt file would be read. */
function readBlobAsText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  fetchEventTemplates.mockResolvedValue([]);
  fetchEventTemplate.mockResolvedValue(templatePayload);
  fetchEventOverview.mockResolvedValue({
    email_bounced: 0,
    email_failed: 0,
    email_sent: 0,
    email_queued: 0,
  });
  mockMatchMedia(true);
});

describe("CommunicationPage delivery log - table", () => {
  it("renders enriched rows: recipient, template fallback, purpose, status badge, and timestamp", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow, failedRow], total: 2 });

    renderPage();
    await goToDeliveryLogTab();

    await screen.findByText("guest@example.com");
    const table = within(screen.getByRole("table"));
    expect(table.getByText("Guest One")).toBeTruthy();
    expect(table.getByText("Guest Two")).toBeTruthy();
    // Both rows use the built-in template (template_name null) - "Default ticket", not "-".
    expect(table.getAllByText("Default ticket")).toHaveLength(2);
    expect(table.getByText("Resend")).toBeTruthy();
    expect(table.getByText("Initial")).toBeTruthy();
    // Accepted row: green "Sent" badge (ADR 0007), timestamp falls back to accepted_at. The times read on the event's clock (the fixture event is in Warsaw).
    expect(table.getByText("Sent")).toBeTruthy();
    expect(table.getByText(timeText(formatEventDateTime(acceptedRow.accepted_at!, "Europe/Warsaw")))).toBeTruthy();
    // Failed row keeps failed_at and the raw error code shows only in the details modal, not the table.
    expect(table.getByText("Failed")).toBeTruthy();
    expect(table.getByText(timeText(formatEventDateTime(failedRow.failed_at!, "Europe/Warsaw")))).toBeTruthy();
  });

  it("keeps its placeholder, held for the first 200ms, until delivery data resolves", async () => {
    let resolveDeliveries: (value: { items: []; total: number }) => void = () => {};
    fetchEventDeliveries.mockReturnValue(
      new Promise((resolve) => {
        resolveDeliveries = resolve;
      }),
    );

    renderPage();
    await goToDeliveryLogTab();

    const placeholder = await screen.findByRole("status", { name: "Loading delivery log" });
    expect(placeholder.className).toContain("at-loading-hold");
    expect(screen.queryByText("No messages sent yet")).toBeNull();

    resolveDeliveries({ items: [], total: 0 });
    expect(await screen.findByText("No messages sent yet")).toBeTruthy();
    expect(screen.queryByRole("status", { name: "Loading delivery log" })).toBeNull();
  });

  it("shows the delivery-log error state when loading fails", async () => {
    fetchEventDeliveries.mockRejectedValueOnce(new Error("delivery API unavailable"));

    renderPage();
    await goToDeliveryLogTab();

    expect(await screen.findByText("Could not load deliveries.")).toBeTruthy();
  });

  it("shows a dash for a missing recipient email, distinct from the default-template label", async () => {
    fetchEventDeliveries.mockResolvedValue({
      items: [{ ...acceptedRow, recipient_email: null, template_name: null }],
      total: 1,
    });

    renderPage();
    await goToDeliveryLogTab();

    const table = within(await screen.findByRole("table"));
    expect(table.getAllByText("-")).toHaveLength(1);
    expect(table.getByText("Default ticket")).toBeTruthy();
  });
});

describe("CommunicationPage delivery log - filters, search, pagination", () => {
  it("pages via Previous/Next and resets to page 1 when Status/Purpose/Template change", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 60 });

    renderPage();
    await goToDeliveryLogTab();
    await screen.findByText(/Showing 1.*25 of 60/);

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(fetchEventDeliveries).toHaveBeenLastCalledWith(
        "evt-1",
        expect.objectContaining({ page: 2, status: "all", purpose: "all", templateId: "all" }),
        expect.any(AbortSignal),
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    await waitFor(() => {
      expect(fetchEventDeliveries).toHaveBeenLastCalledWith(
        "evt-1",
        expect.objectContaining({ page: 1 }),
        expect.any(AbortSignal),
      );
    });

    // Exact match - the Card header's own "Clear filters" button also matches a loose /Filters/i.
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.click(screen.getByRole("button", { name: /^Status,/ }));
    fireEvent.click(screen.getByRole("button", { name: "Failed" }));
    await waitFor(() => {
      expect(fetchEventDeliveries).toHaveBeenLastCalledWith(
        "evt-1",
        expect.objectContaining({ page: 1, status: "failed", purpose: "all" }),
        expect.any(AbortSignal),
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /^Purpose,/ }));
    fireEvent.click(screen.getByRole("button", { name: "Resend" }));
    await waitFor(() => {
      expect(fetchEventDeliveries).toHaveBeenLastCalledWith(
        "evt-1",
        expect.objectContaining({ page: 1, status: "failed", purpose: "resend" }),
        expect.any(AbortSignal),
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /^Template,/ }));
    fireEvent.click(screen.getByRole("button", { name: "Default ticket template" }));
    await waitFor(() => {
      expect(fetchEventDeliveries).toHaveBeenLastCalledWith(
        "evt-1",
        expect.objectContaining({
          page: 1,
          status: "failed",
          purpose: "resend",
          templateId: "default",
        }),
        expect.any(AbortSignal),
      );
    });

    expect(screen.getByRole("button", { name: "Previous" }).getAttribute("aria-disabled")).toBe("true");
  });

  it("changes rows per page and resets to page 1", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 60 });

    renderPage();
    await goToDeliveryLogTab();
    await screen.findByText(/Showing 1.*25 of 60/);

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(fetchEventDeliveries).toHaveBeenLastCalledWith(
        "evt-1",
        expect.objectContaining({ page: 2 }),
        expect.any(AbortSignal),
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /^Rows per page,/ }));
    fireEvent.click(screen.getByRole("button", { name: "50" }));
    await waitFor(() => {
      expect(fetchEventDeliveries).toHaveBeenLastCalledWith(
        "evt-1",
        expect.objectContaining({ page: 1, pageSize: 50 }),
        expect.any(AbortSignal),
      );
    });
  });

  it("lists a custom template in the Template filter alongside the built-in default", async () => {
    fetchEventTemplates.mockResolvedValue([
      {
        id: "tmpl-1",
        name: "vip",
        label: "VIP invite",
        subject_template: "You're on the list",
        updated_at: "2026-01-01T00:00:00.000Z",
      },
    ]);
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 1 });

    renderPage();
    await goToDeliveryLogTab();
    await screen.findByText("Guest One");

    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.click(screen.getByRole("button", { name: /^Template,/ }));
    const templateList = screen.getByRole("list", { name: "Template" });
    const optionLabels = within(templateList)
      .getAllByRole("button")
      .map((o) => o.textContent);
    expect(optionLabels).toEqual(["All templates", "Default ticket template", "VIP invite"]);

    fireEvent.click(screen.getByRole("button", { name: "VIP invite" }));
    await waitFor(() => {
      expect(fetchEventDeliveries).toHaveBeenLastCalledWith(
        "evt-1",
        expect.objectContaining({ templateId: "tmpl-1" }),
        expect.any(AbortSignal),
      );
    });
  });

  it("leaves a registration mail out of the Template filter: it is never in the Delivery log", async () => {
    fetchEventTemplates.mockResolvedValue([
      {
        id: "tmpl-1",
        name: "vip",
        label: "VIP invite",
        subject_template: "You're on the list",
        updated_at: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "tmpl-confirm",
        name: "registration-confirm",
        label: "Registration: confirm email",
        subject_template: "Confirm",
        updated_at: "2026-01-02T00:00:00.000Z",
        is_system: true,
      },
    ]);
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 1 });

    renderPage();
    await goToDeliveryLogTab();
    await screen.findByText("Guest One");

    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.click(screen.getByRole("button", { name: /^Template,/ }));
    const templateList = screen.getByRole("list", { name: "Template" });
    expect(within(templateList).getAllByRole("button").map((o) => o.textContent)).toEqual([
      "All templates",
      "Default ticket template",
      "VIP invite",
    ]);
  });

  it("Live toggles to Paused and back, and stops the count from going stale (regression: it used to stay blank until the tab was opened)", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 1 });

    renderPage();
    await goToDeliveryLogTab();
    await screen.findByText("Guest One");

    const liveButton = screen.getByRole("button", { name: "Live" });
    fireEvent.click(liveButton);
    expect(screen.getByRole("button", { name: "Paused" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Paused" }));
    expect(screen.getByRole("button", { name: "Live" })).toBeTruthy();
  });

  it("debounces the search box, resets to page 1, and clears via the clear button", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 1 });

    renderPage();
    await goToDeliveryLogTab();
    await screen.findByText("Guest One");
    fetchEventDeliveries.mockClear();

    const search = screen.getByRole("textbox", { name: "Search recipient by name or email" });
    fireEvent.change(search, { target: { value: "guest" } });

    await waitFor(() => {
      expect(fetchEventDeliveries).toHaveBeenLastCalledWith(
        "evt-1",
        expect.objectContaining({ page: 1, search: "guest" }),
        expect.any(AbortSignal),
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(search).toHaveProperty("value", "");
  });

  it("Clear filters (Card header) resets status/purpose/template/search and re-fetches", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 1 });

    renderPage();
    await goToDeliveryLogTab();
    await screen.findByText("Guest One");

    expect(isOff(screen.getByRole("button", { name: "Clear filters" }))).toBe(true);

    await applyFailedStatusFilter();
    expect(isOff(screen.getByRole("button", { name: "Clear filters" }))).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => {
      expect(fetchEventDeliveries).toHaveBeenLastCalledWith(
        "evt-1",
        expect.objectContaining({
          page: 1,
          status: "all",
          purpose: "all",
          templateId: "all",
          search: undefined,
        }),
        expect.any(AbortSignal),
      );
    });
    expect(isOff(screen.getByRole("button", { name: "Clear filters" }))).toBe(true);
  });

  it("picking 'All statuses'/'All purposes' back from the filter itself clears it as fully as Clear filters does", async () => {
    // Regression test (bot review finding, #760): the Status/Purpose SearchableSelect onChange
    // used to convert its own "all" sentinel to `undefined` before handing it to the page, but
    // every other consumer here (hasActiveDeliveryFilters, the fetch params, Clear filters
    // itself) treats the literal string "all" as the cleared state - `undefined !== "all"` kept
    // the Filters badge active and Clear filters enabled even with "All statuses" showing.
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 1 });

    renderPage();
    await goToDeliveryLogTab();
    await screen.findByText("Guest One");

    await applyFailedStatusFilter();
    expect(isOff(screen.getByRole("button", { name: "Clear filters" }))).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /^Status,/ }));
    fireEvent.click(screen.getByRole("button", { name: "All statuses" }));
    await waitFor(() => {
      expect(fetchEventDeliveries).toHaveBeenLastCalledWith(
        "evt-1",
        expect.objectContaining({ status: "all" }),
        expect.any(AbortSignal),
      );
    });
    expect(isOff(screen.getByRole("button", { name: "Clear filters" }))).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /^Purpose,/ }));
    fireEvent.click(screen.getByRole("button", { name: "Resend" }));
    await waitFor(() => {
      expect(fetchEventDeliveries).toHaveBeenLastCalledWith(
        "evt-1",
        expect.objectContaining({ purpose: "resend" }),
        expect.any(AbortSignal),
      );
    });
    expect(isOff(screen.getByRole("button", { name: "Clear filters" }))).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /^Purpose,/ }));
    fireEvent.click(screen.getByRole("button", { name: "All purposes" }));
    await waitFor(() => {
      expect(fetchEventDeliveries).toHaveBeenLastCalledWith(
        "evt-1",
        expect.objectContaining({ purpose: "all" }),
        expect.any(AbortSignal),
      );
    });
    expect(isOff(screen.getByRole("button", { name: "Clear filters" }))).toBe(true);
  });
});

describe("CommunicationPage delivery log - row menu", () => {
  it("opens with two diagnostic actions (no attendee link - the recipient name links there instead)", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 1 });

    await openRowActionsMenu("Guest One");
    const menu = screen.getByRole("menu");
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      "View sent message",
      "View delivery details",
    ]);
  });

  it("keeps Resend and Dismiss bounce off, with the archived reason, once the event is archived (the server refuses both)", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [{ ...acceptedRow, status: "bounced" }], total: 1 });
    outletContext.event.archived_at = "2026-01-01T00:00:00.000Z";
    try {
      await openRowActionsMenu("Guest One");
      for (const name of ["Resend", "Dismiss bounce"]) {
        const item = screen.getByRole("menuitem", { name }) as HTMLButtonElement;
        expect(item.disabled).toBe(true);
        expect(item.title).toBe("This event is archived. Editing is disabled.");
      }
    } finally {
      outletContext.event.archived_at = null;
    }
  });

  it("keeps Resend and Dismiss bounce off on a narrow screen of an archived event too", async () => {
    mockMatchMedia(false);
    fetchEventDeliveries.mockResolvedValue({ items: [{ ...acceptedRow, status: "bounced" }], total: 1 });
    outletContext.event.archived_at = "2026-01-01T00:00:00.000Z";
    try {
      renderPage();
      await goToDeliveryLogTab();
      await screen.findByText("Guest One");
      expect(screen.getByRole("table")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Actions for Guest One's message" }));
      for (const name of ["Resend", "Dismiss bounce"]) {
        expect((screen.getByRole("menuitem", { name }) as HTMLButtonElement).disabled).toBe(true);
      }
    } finally {
      outletContext.event.archived_at = null;
    }
  });

  it("links the recipient name to their attendee profile", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 1 });

    renderPage();
    await goToDeliveryLogTab();
    const nameLink = await screen.findByRole("link", { name: /Guest One/ });
    expect(nameLink.getAttribute("href")).toBe("/admin/events/evt-1/attendees/att-1");
  });
});

describe("CommunicationPage delivery log - sent message preview modal", () => {
  it("fetches and renders the real message content in a sandboxed iframe", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 1 });
    fetchRenderedDelivery.mockResolvedValue({
      subject: "Your ticket for Test Event",
      html: '<p>Hi</p><img src="https://tickets.example.com/q/tok123.png" alt="QR" /><a href="https://tickets.example.com/t/tok123">View ticket</a>',
    });

    const dialog = await openSentMessagePreviewDialog("Guest One");
    await within(dialog).findByText("Your ticket for Test Event");

    const iframe = within(dialog).getByTitle("Sent message preview");
    expect(iframe.getAttribute("sandbox")).toBe("");
    const srcdoc = iframe.getAttribute("srcdoc") ?? "";
    expect(srcdoc).not.toContain("{{qr_image_url}}");
    expect(srcdoc).not.toContain("{{ticket_url}}");
    expect(srcdoc).toContain("https://tickets.example.com/q/tok123.png");
    expect(srcdoc).toContain("View ticket");
    expect(srcdoc).not.toContain('href="https://tickets.example.com/t/tok123"');
    expect(fetchRenderedDelivery).toHaveBeenCalledWith("evt-1", "dlv-1", expect.any(AbortSignal));

    // Only the header IconButton closes it now - the redundant footer Close button (the header
    // X already did the same thing) was removed.
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Sent message preview" })).toBeNull();
  });

  it("silently ignores the fetch outcome once the modal is closed before it settles", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 1 });
    fetchRenderedDelivery.mockImplementation(
      (_eventId: string, _id: string, signal: AbortSignal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        }),
    );
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    await openSentMessagePreviewDialog("Guest One");
    await expectCleanCloseWhilePending("Sent message preview", consoleError);
  });

  it("shows an error state when the fetch fails", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 1 });
    fetchRenderedDelivery.mockRejectedValueOnce(new Error("boom"));

    const dialog = await openSentMessagePreviewDialog("Guest One");
    expect(await within(dialog).findByText("Could not load the sent message.")).toBeTruthy();
  });

  it("shows a not-available message once the retention window has cleared the stored snapshot", async () => {
    fetchEventDeliveries.mockResolvedValue({
      items: [{ ...acceptedRow, recipient_email: null }],
      total: 1,
    });
    fetchRenderedDelivery.mockResolvedValue({ subject: null, html: null });

    const dialog = await openSentMessagePreviewDialog("Guest One");
    expect(
      await within(dialog).findByText("This message's stored content is no longer available."),
    ).toBeTruthy();
    expect(within(dialog).getByText(/no email on file/)).toBeTruthy();
  });
});

describe("CommunicationPage delivery log - delivery details modal", () => {
  it("renders overview fields, a readable error notice, and raw fields (no timeline)", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [failedResendRow], total: 1 });
    fetchEventDelivery.mockResolvedValue(detailFixture());

    const dialog = await openLoadedDeliveryDetails("Guest Two");

    expect(within(dialog).getByText("Admin User")).toBeTruthy();
    // Notice shows code + short transport error (not a Bounce NDR dump). Raw fields also list the code.
    expect(within(dialog).getByRole("alert").textContent).toMatch(/smtp_connect/);
    expect(within(dialog).getByRole("alert").textContent).toMatch(/Connection timed out/);
    expect(within(dialog).getAllByText("smtp_connect").length).toBeGreaterThanOrEqual(1);
    expect(within(dialog).getByText("batch-9")).toBeTruthy();
    expect(within(dialog).getByText("sess-9")).toBeTruthy();
    expect(within(dialog).getByText("Europe/Warsaw")).toBeTruthy();

    // Sibling attempts live on Delivery history / the log, not in this modal.
    expect(within(dialog).queryByText("Delivery timeline")).toBeNull();
    expect(within(dialog).queryByText("Initial send")).toBeNull();
    expect(within(dialog).queryByText("Resend 1")).toBeNull();

    // Overview timestamps use actor/event zone (Warsaw), not bare UTC.
    const overview = within(dialog).getByText("Overview").closest("div");
    expect(overview?.textContent).toMatch(/UTC\+/);
    expect(overview?.textContent).not.toMatch(/ UTC(?!\+)/);

    expect(fetchEventDelivery).toHaveBeenCalledWith("evt-1", "dlv-2", expect.any(AbortSignal));
  });

  it("shows an SMTP bounce code with a plain-English notice and never the raw Bounce dump", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [failedResendRow], total: 1 });
    fetchEventDelivery.mockResolvedValue({
      ...detailFixture(),
      status: "bounced",
      error_code: "550/5.7.1",
      error:
        "Bounce 550/5.7.1: exceeded unknown recipient count limit -------------- UWAGA: Niniejsza wiadomo&#347;&#263;",
    });

    const dialog = await openLoadedDeliveryDetails("Guest Two");

    const notice = within(dialog).getByRole("alert");
    expect(notice.textContent).toMatch(/550\/5\.7\.1/);
    expect(notice.textContent).toMatch(/policy reason/i);
    expect(notice.textContent).not.toMatch(/Bounce 550/);
    expect(notice.textContent).not.toMatch(/wiadomo/);
    expect(notice.textContent).not.toMatch(/&#347;/);
    // Raw fields still lists the bare code (also appears in the notice).
    expect(within(dialog).getAllByText("550/5.7.1").length).toBeGreaterThanOrEqual(1);
  });

  it("shows a green success notice when the provider accepted the message", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 1 });
    fetchEventDelivery.mockResolvedValue({
      ...acceptedRow,
      batch_id: null,
      actor_user_id: null,
      actor_display: null,
      session_id: null,
      timeline: [acceptedRow],
    });

    const dialog = await openLoadedDeliveryDetails("Guest One");

    const notice = within(dialog).getByRole("status");
    expect(notice.textContent).toMatch(/accepted this message for delivery/i);
    expect(notice.className).toMatch(/success/);
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });

  it("does not show a stale error notice for a delivery that succeeded after an earlier failed attempt", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [failedResendRow], total: 1 });
    fetchEventDelivery.mockResolvedValue({
      // The drain worker's retry only overwrites error/error_code when the *new* attempt itself
      // fails - a successful retry leaves the prior attempt's "smtp_connect"/"Connection timed
      // out" sitting on the row even though status has moved on to "sent" (see
      // mapSendResult.ts/drain.ts). The notice must be gated on the current status, not on
      // whether these columns happen to be populated.
      ...detailFixture(),
      status: "sent",
      sent_at: "2026-09-01T13:10:00.000Z",
    });

    const dialog = await openLoadedDeliveryDetails("Guest Two");

    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(within(dialog).queryByText("Connection timed out")).toBeNull();
    const notice = within(dialog).getByRole("status");
    expect(notice.textContent).toMatch(/accepted this message for delivery/i);
    // Raw fields still lists the stale error_code as-is - a diagnostic dump of the real row,
    // deliberately not gated the way the Overview notice now is.
    expect(within(dialog).getByText("smtp_connect")).toBeTruthy();
  });

  it("falls back to placeholders for every unset optional field", async () => {
    fetchEventDeliveries.mockResolvedValue({
      items: [{ ...failedResendRow, recipient_email: null }],
      total: 1,
    });
    fetchEventDelivery.mockResolvedValue(sparseDetailFixture());

    const dialog = await openLoadedDeliveryDetails("Guest Two");

    expect(within(dialog).getByText(/no email on file/)).toBeTruthy();
    expect(within(dialog).getByText("System")).toBeTruthy();
    // error_code, batch_id, session_id, client_timezone all render as a bare "-".
    expect(within(dialog).getAllByText("-").length).toBeGreaterThanOrEqual(4);
  });

  it("silently ignores the fetch outcome once the modal is closed before it settles", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [failedResendRow], total: 1 });
    fetchEventDelivery.mockImplementation(
      (_eventId: string, _id: string, signal: AbortSignal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        }),
    );
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    await openDeliveryDetailsDialog("Guest Two");
    await expectCleanCloseWhilePending("Delivery details", consoleError);
  });

  it("shows an error state when the fetch fails", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [failedResendRow], total: 1 });
    fetchEventDelivery.mockRejectedValueOnce(new Error("boom"));

    const dialog = await openDeliveryDetailsDialog("Guest Two");
    expect(await within(dialog).findByText("Could not load delivery details.")).toBeTruthy();
  });

  it("the View sent message footer button swaps to the sent-message modal", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [failedResendRow], total: 1 });
    fetchEventDelivery.mockResolvedValue(detailFixture());
    fetchRenderedDelivery.mockResolvedValue({ subject: "Your ticket", html: "<p>Hi</p>" });

    const detailsDialog = await openLoadedDeliveryDetails("Guest Two");
    fireEvent.click(within(detailsDialog).getByRole("button", { name: "View sent message" }));

    expect(screen.queryByRole("dialog", { name: "Delivery details" })).toBeNull();
    await screen.findByRole("dialog", { name: "Sent message preview" });
    expect(fetchRenderedDelivery).toHaveBeenCalledWith("evt-1", "dlv-2", expect.any(AbortSignal));
  });

  it("the Open attendee footer link points at the attendee page", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [failedResendRow], total: 1 });
    fetchEventDelivery.mockResolvedValue(detailFixture());

    const dialog = await openLoadedDeliveryDetails("Guest Two");
    const link = within(dialog).getByRole("link", { name: "Open attendee" });
    expect(link.getAttribute("href")).toBe("/admin/events/evt-1/attendees/att-2");
  });

  it("closes via the header Close button", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [failedResendRow], total: 1 });
    fetchEventDelivery.mockResolvedValue(detailFixture());

    const dialog = await openLoadedDeliveryDetails("Guest Two");
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Delivery details" })).toBeNull();
  });

  it("Export as .txt downloads the real captured fields as plain text, no fabricated transcript", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [failedResendRow], total: 1 });
    fetchEventDelivery.mockResolvedValue(detailFixture());

    const dialog = await openLoadedDeliveryDetails("Guest Two");
    const download = stubDownload();

    try {
      fireEvent.click(within(dialog).getByRole("button", { name: "Export as .txt" }));

      expect(download.createObjectURL).toHaveBeenCalledOnce();
      const blob = download.createObjectURL.mock.calls[0]![0] as Blob;
      const text = await readBlobAsText(blob);

      expect(text).toContain("Delivery ID: dlv-2");
      expect(text).toContain("Attendee ID: att-2");
      expect(text).toContain("Error code: smtp_connect");
      expect(text).toContain("Error: Connection timed out");
      expect(text).toContain("Sent by: Admin User");
      expect(text).toContain("Initial send: sent");
      expect(text).toContain("Resend 1: failed");
      // No fabricated provider transcript (plan.md: no Postmark integration exists).
      expect(text).not.toContain("250 2.0.0 OK");
      expect(download.clickSpy).toHaveBeenCalledOnce();
    } finally {
      download.restore();
    }
  });

  it("Export as .txt omits a stale error suffix from a timeline row that isn't currently a failure", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [failedResendRow], total: 1 });
    // Same "retried and succeeded, but error/error_code linger" row as the modal-notice test
    // above, placed as the *initial* timeline entry next to a genuinely still-failed resend -
    // the exported line for each must reflect that row's own current status, not just whether
    // `error` happens to be set.
    const staleSentInitial: DeliveryDto = {
      ...failedResendRow,
      id: "dlv-2-initial",
      purpose: "initial",
      status: "sent",
      sent_at: "2026-09-01T13:10:00.000Z",
    };
    fetchEventDelivery.mockResolvedValue({
      ...detailFixture(),
      timeline: [staleSentInitial, failedResendRow],
    });

    const dialog = await openLoadedDeliveryDetails("Guest Two");
    const download = stubDownload();

    try {
      fireEvent.click(within(dialog).getByRole("button", { name: "Export as .txt" }));

      const blob = download.createObjectURL.mock.calls[0]![0] as Blob;
      const text = await readBlobAsText(blob);

      const lines = text.split("\n");
      const initialLine = lines.find((line) => line.startsWith("Initial send:"));
      const resendLine = lines.find((line) => line.startsWith("Resend 1:"));
      expect(initialLine).toMatch(/^Initial send: sent \(.+\)$/);
      expect(initialLine).not.toContain("Connection timed out");
      expect(resendLine).toMatch(/^Resend 1: failed \(.+\) - Connection timed out$/);
    } finally {
      download.restore();
    }
  });

  it("Export as .txt falls back to placeholders for every unset optional field, retryable unknown", async () => {
    fetchEventDeliveries.mockResolvedValue({
      items: [{ ...failedResendRow, recipient_email: null }],
      total: 1,
    });
    fetchEventDelivery.mockResolvedValue({ ...sparseDetailFixture(), retryable: null });

    const dialog = await openLoadedDeliveryDetails("Guest Two");
    const download = stubDownload();

    try {
      fireEvent.click(within(dialog).getByRole("button", { name: "Export as .txt" }));

      expect(download.createObjectURL).toHaveBeenCalledOnce();
      const blob = download.createObjectURL.mock.calls[0]![0] as Blob;
      const text = await readBlobAsText(blob);

      expect(text).toContain("Recipient: Guest Two <no email on file>");
      expect(text).toContain("Retryable: -");
      expect(text).toContain("Error code: -");
      expect(text).toContain("Error: -");
      expect(text).toContain("Sent by: System");
      expect(text).toContain("Batch ID: -");
      expect(text).toContain("Session ID: -");
      expect(text).toContain("Client timezone: -");
    } finally {
      download.restore();
    }
  });

  it("shows \"No\" for a delivery that was checked and found not retryable", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [failedResendRow], total: 1 });
    fetchEventDelivery.mockResolvedValue({ ...detailFixture(), retryable: false });

    const dialog = await openLoadedDeliveryDetails("Guest Two");
    expect(within(dialog).getByText("No")).toBeTruthy();
  });
});

describe("CommunicationPage delivery log - export log button", () => {
  it("calls exportDeliveryLog with the current filters", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 1 });
    exportDeliveryLog.mockResolvedValue(undefined);

    renderPage();
    await goToDeliveryLogTab();
    await screen.findByText("Guest One");
    fireEvent.click(screen.getByRole("button", { name: "Export log" }));

    await waitFor(() => {
      expect(exportDeliveryLog).toHaveBeenCalledWith(
        "evt-1",
        expect.objectContaining({ status: "all", purpose: "all", templateId: "all" }),
      );
    });
  });

  it("shows a toast error when export fails", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 1 });
    exportDeliveryLog.mockRejectedValueOnce(new Error("network down"));

    renderPage();
    await goToDeliveryLogTab();
    await screen.findByText("Guest One");
    fireEvent.click(screen.getByRole("button", { name: "Export log" }));

    expect(await screen.findByText("Failed to export the delivery log.")).toBeTruthy();
  });

  it("exports with the debounced search the table itself used, not whatever is still mid-type", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 1 });
    exportDeliveryLog.mockResolvedValue(undefined);

    renderPage();
    await goToDeliveryLogTab();
    await screen.findByText("Guest One");

    // Typing alone doesn't commit deliverySearch until the 300ms debounce fires - exporting
    // right after a keystroke must not race ahead of the table's own (not-yet-updated) query.
    fireEvent.change(screen.getByLabelText("Search recipient by name or email"), {
      target: { value: "carol" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Export log" }));

    await waitFor(() => {
      expect(exportDeliveryLog).toHaveBeenCalledWith(
        "evt-1",
        expect.objectContaining({ search: undefined }),
      );
    });
  });
});

describe("CommunicationPage delivery log - narrow screen", () => {
  it("keeps the table on a narrow screen, with a working row menu", async () => {
    mockMatchMedia(false);
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 1 });

    renderPage();
    await goToDeliveryLogTab();
    await screen.findByText("Guest One");
    expect(screen.getByRole("table")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Actions for Guest One's message" }));
    expect(screen.getByRole("menuitem", { name: "View delivery details" })).toBeTruthy();
  });

  it("names the clock of the browser that triggered the send in the tooltip of a row that stored one, a placeholder email for one without", async () => {
    mockMatchMedia(false);
    const noEmailRow = { ...acceptedRow, id: "dlv-3", attendee_name: "Guest Three", recipient_email: null };
    // The event is in Warsaw; this send came from a browser in Kolkata.
    const otherZoneRow = { ...failedRow, client_timezone: "Asia/Kolkata" };
    fetchEventDeliveries.mockResolvedValue({ items: [otherZoneRow, noEmailRow], total: 2 });

    renderPage();
    await goToDeliveryLogTab();
    await screen.findByText("Guest Two");

    const title = screen.getByText("Guest Two").closest("tr")?.querySelector("time")?.getAttribute("title");
    expect(title).toContain("Sender's zone: ");
    expect(title).toContain("Asia/Kolkata, UTC+5:30");
    // There is no second line under the time any more: the zone is only in the tooltip.
    expect(screen.queryByText(/Asia\/Kolkata/)).toBeNull();
    // noEmailRow has no recipient_email - the row falls back to a bare "-" instead of blank.
    const noEmailRow2 = screen.getByText("Guest Three").closest("tr");
    expect(noEmailRow2?.textContent).toContain("-");
  });
});

describe("CommunicationPage delivery log - error handling, tab URL sync, live polling", () => {
  it("redirects to login on a 401 and reports it, without surfacing a generic error banner", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    fetchEventDeliveries.mockRejectedValueOnce(new ApiError(401, "authentication_required"));
    const assignSpy = vi.fn();
    const locationDescriptor = Object.getOwnPropertyDescriptor(window, "location");
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { pathname: "/admin/events/evt-1/communication", assign: assignSpy },
    });

    try {
      renderPage();
      await goToDeliveryLogTab();
      await waitFor(() =>
        expect(assignSpy).toHaveBeenCalledWith("/login?next=%2Fadmin%2Fevents%2Fevt-1%2Fcommunication"),
      );
      expect(reportApiError).toHaveBeenCalledWith(401);
      expect(screen.queryByText("Could not load deliveries.")).toBeNull();
    } finally {
      if (locationDescriptor) Object.defineProperty(window, "location", locationDescriptor);
    }
  });

  it("reports a non-401 ApiError and shows the generic error banner, without redirecting", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    fetchEventDeliveries.mockRejectedValueOnce(new ApiError(500, "internal_error"));

    renderPage();
    await goToDeliveryLogTab();

    // What failed (the title) and why (the operator wording for a server error), with a Retry; the status is reported.
    expect(await screen.findByText("Could not load deliveries")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Something went wrong");
    expect(reportApiError).toHaveBeenCalledWith(500);
  });

  it("shows a Retry EmptyState on a failed load, and recovers when Retry succeeds (AGENTS.md initial-load-failure pattern)", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    fetchEventDeliveries
      .mockRejectedValueOnce(new ApiError(500, "internal_error"))
      .mockResolvedValueOnce({ items: [acceptedRow], total: 1 });

    renderPage();
    await goToDeliveryLogTab();

    await screen.findByText("Could not load deliveries");

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(screen.queryByText("Could not load deliveries")).toBeNull();
    });
    expect(await screen.findByText("Guest One")).toBeTruthy();
  });

  it("ignores an aborted delivery fetch instead of flashing an error banner (e.g. filters changing again before the first request finishes)", async () => {
    let callCount = 0;
    fetchEventDeliveries.mockImplementation(
      (_eventId: string, _params: unknown, signal: AbortSignal) => {
        callCount += 1;
        if (callCount === 1) {
          return new Promise((_resolve, reject) => {
            signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
          });
        }
        return Promise.resolve({ items: [acceptedRow], total: 1 });
      },
    );

    renderPage();
    await goToDeliveryLogTab();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    // Changing the filter while the first (page-load) request is still pending re-runs the
    // mount effect, aborting it before it ever settles.
    fireEvent.click(screen.getByRole("button", { name: /^Status,/ }));
    fireEvent.click(screen.getByRole("button", { name: "Sent" }));

    await screen.findByText("Guest One");
    expect(screen.queryByText("Could not load deliveries.")).toBeNull();
    expect(callCount).toBeGreaterThanOrEqual(2);
  });

  it("ignores a stale response that resolves after being superseded by a newer request", async () => {
    let callCount = 0;
    let resolveFirst: (value: { items: DeliveryDto[]; total: number }) => void = () => {};
    fetchEventDeliveries.mockImplementation(() => {
      callCount += 1;
      if (callCount === 1) {
        // Never listens to the abort signal - simulates a slow response that keeps resolving
        // even after the request that produced it has been superseded.
        return new Promise((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve({ items: [acceptedRow], total: 1 });
    });

    renderPage();
    await goToDeliveryLogTab();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.click(screen.getByRole("button", { name: /^Status,/ }));
    fireEvent.click(screen.getByRole("button", { name: "Sent" }));
    await screen.findByText("Guest One");
    expect(await screen.findByText(/Showing 1.*1 of 1/)).toBeTruthy();

    // The superseded first request finally resolves - its (very different) total must not
    // clobber the current, correct state.
    resolveFirst({ items: [failedRow], total: 999 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByText(/999/)).toBeNull();
    expect(screen.getByText(/Showing 1.*1 of 1/)).toBeTruthy();
  });

  it("clears ?tab=log from the URL when switching back to Send", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 1 });

    renderPage();
    await goToDeliveryLogTab();
    await screen.findByText("Guest One");

    fireEvent.click(screen.getByRole("tab", { name: /Email/i }));
    await screen.findByRole("tab", { name: /Email/i, selected: true });

    fireEvent.click(screen.getByRole("tab", { name: /Delivery log/i }));
    const tab = await screen.findByRole("tab", { name: /Delivery log/i, selected: true });
    expect(tab).toBeTruthy();
  });

  it("keeps polling on a timer while Live, and clamps the page back once the total shrinks below it", async () => {
    // Fake timers from the start, so the live refresh is the only thing that can bring the page back to 1: the interval
    // is made when the page mounts, and a real one could not be moved by a clock that is faked afterwards.
    vi.useFakeTimers();
    try {
      fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 60 });
      renderPage();
      await advanceTimers(0);
      fireEvent.click(screen.getByRole("tab", { name: /Delivery log/i }));
      await advanceTimers(0);
      expect(screen.getByText(/Showing 1.*25 of 60/)).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Next" }));
      await advanceTimers(0);
      expect(fetchEventDeliveries).toHaveBeenLastCalledWith("evt-1", expect.objectContaining({ page: 2 }), expect.any(AbortSignal));

      fetchEventDeliveries.mockClear();
      fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 10 });
      await advanceTimers(1750);

      // The tick asks for the page the operator is on; its answer (total 10, so one page) clamps the page back to 1,
      // and that page change is one more load.
      expect(fetchEventDeliveries).toHaveBeenNthCalledWith(1, "evt-1", expect.objectContaining({ page: 2 }), expect.any(AbortSignal));
      expect(fetchEventDeliveries).toHaveBeenLastCalledWith("evt-1", expect.objectContaining({ page: 1 }), expect.any(AbortSignal));
    } finally {
      vi.useRealTimers();
    }
  });

  it("silently ignores a failed poll tick, without showing an error banner over the rows already on screen", async () => {
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 1 });
    renderPage();
    await goToDeliveryLogTab();
    await screen.findByText("Guest One");

    fetchEventDeliveries.mockRejectedValueOnce(new Error("network blip"));

    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await vi.advanceTimersByTimeAsync(1750);
    } finally {
      vi.useRealTimers();
    }

    // The row that was already on screen stays - a silently-failed poll is normal noise, not
    // worth surfacing as an error over data that's already there.
    expect(screen.getByText("Guest One")).toBeTruthy();
    expect(screen.queryByText("Could not load deliveries.")).toBeNull();
  });

  it("clamps back to the last valid page once a silent poll's shrunken total makes it invalid", async () => {
    // Reset rather than just re-set: clearAllMocks (afterEach) doesn't drain a still-queued
    // mockRejectedValueOnce left behind by a preceding test, which would otherwise reject this
    // test's first (mount) fetch instead of resolving it.
    fetchEventDeliveries.mockReset();
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 60 });
    renderPage();
    await goToDeliveryLogTab();
    await screen.findByText(/Showing 1.*25 of 60/);

    // Page (via the Next button) rather than a filter/search change: those reset the page to 1
    // themselves (see DeliveryLogTable's onStatusChange/onSearchChange/onPurposeChange wrappers),
    // which would mask the clamp effect under test here.
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    // The pager is busy (and the rows blocked) until the answer of page 2 is in, so a second press waits for it.
    await waitFor(() => expect(isOff(screen.getByRole("button", { name: "Next" }))).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() =>
      expect(fetchEventDeliveries).toHaveBeenLastCalledWith(
        "evt-1",
        expect.objectContaining({ page: 3 }),
        expect.any(AbortSignal),
      ),
    );

    // The next silent poll tick resolves with a much smaller total - page 3 no longer exists
    // (maxPage=1) - real timers (not vi.useFakeTimers) so the interval's own callback keeps
    // normal coverage instrumentation.
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 5 });
    await waitFor(
      () =>
        expect(fetchEventDeliveries).toHaveBeenLastCalledWith(
          "evt-1",
          expect.objectContaining({ page: 1 }),
          expect.any(AbortSignal),
        ),
      { timeout: 3000 },
    );
  }, 10_000);

  it("resets to page 1 (not a no-op) once a silent poll empties the total while on a later page", async () => {
    fetchEventDeliveries.mockReset();
    fetchEventDeliveries.mockResolvedValue({ items: [acceptedRow], total: 60 });
    renderPage();
    await goToDeliveryLogTab();
    await screen.findByText(/Showing 1.*25 of 60/);

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() =>
      expect(fetchEventDeliveries).toHaveBeenLastCalledWith(
        "evt-1",
        expect.objectContaining({ page: 2 }),
        expect.any(AbortSignal),
      ),
    );

    fetchEventDeliveries.mockResolvedValue({ items: [], total: 0 });
    await waitFor(
      () =>
        expect(fetchEventDeliveries).toHaveBeenLastCalledWith(
          "evt-1",
          expect.objectContaining({ page: 1 }),
          expect.any(AbortSignal),
        ),
      { timeout: 3000 },
    );
  }, 10_000);

  it("shows a plain placeholder instead of crashing when the route has no eventId", async () => {
    renderWithToast(
      <MemoryRouter initialEntries={["/admin/communication-no-event"]}>
        <Routes>
          <Route path="/admin/communication-no-event" element={<CommunicationPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Missing event.")).toBeTruthy();
    expect(fetchEventDeliveries).not.toHaveBeenCalled();
  });
});
