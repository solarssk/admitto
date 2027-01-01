// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router";
import { AttendeeDetailPage } from "../../src/pages/AttendeeDetailPage.js";
import { ARCHIVED_ACTION_TOOLTIP } from "../../src/components/ArchivedGuard.js";
import { getTooltipText, makeOrgAdminAssignment, mockMatchMedia, renderWithToast } from "../test-utils.js";
import { setPreferredLocale } from "../../src/utils/locale-store.js";

const loadAttendeeDetailData = vi.fn();
const voidWalletPass = vi.fn();
const restoreWalletPass = vi.fn();
const reissueWalletPass = vi.fn();
const refreshWalletPassStatus = vi.fn();
const deleteWalletPass = vi.fn();
const removeWalletPassFromProvider = vi.fn();

vi.mock("../../src/attendees/attendeeDetailForm.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/attendees/attendeeDetailForm.js")>();
  return {
    ...actual,
    loadAttendeeDetailData: (...args: unknown[]) => loadAttendeeDetailData(...args),
  };
});

vi.mock("../../src/auth/AuthProvider.js", () => ({
  useAuth: () => ({ assignments: [makeOrgAdminAssignment()] }),
}));

// The zone the viewer's browser reports. Nothing on the Wallet card may depend on it.
let mockViewerZone = "Europe/Warsaw";
vi.mock("../../src/utils/event-dates.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/utils/event-dates.js")>();
  return { ...actual, getBrowserTimeZone: () => mockViewerZone };
});

// Far ahead by default: Restore is not offered once the event is over.
let mockEventDate = "2099-06-01";
let mockArchivedAt: string | null = null;
let mockWalletEnabled = true;
let mockWalletAppleEnabled = true;
let mockWalletGoogleEnabled = true;
let mockWalletSamsungEnabled = true;
let mockWalletConfigured = true;

vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router")>();
  return {
    ...actual,
    useOutletContext: () => ({
      event: {
        id: "evt-1",
        title: "Demo",
        slug: "demo",
        get date() {
          return mockEventDate;
        },
        timezone: "Europe/Warsaw",
        location: null,
        attendee_count: 1,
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
        get wallet_configured() {
          return mockWalletConfigured;
        },
        get archived_at() {
          return mockArchivedAt;
        },
      },
    }),
  };
});

vi.mock("../../src/api/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/api/client.js")>();
  return {
    ...actual,
    resendTicket: vi.fn(),
    fetchAttendeeDetail: vi.fn(),
    revokeAttendeeCheckIn: vi.fn(),
    voidWalletPass: (...args: unknown[]) => voidWalletPass(...args),
    restoreWalletPass: (...args: unknown[]) => restoreWalletPass(...args),
    reissueWalletPass: (...args: unknown[]) => reissueWalletPass(...args),
    refreshWalletPassStatus: (...args: unknown[]) => refreshWalletPassStatus(...args),
    deleteWalletPass: (...args: unknown[]) => deleteWalletPass(...args),
    removeWalletPassFromProvider: (...args: unknown[]) => removeWalletPassFromProvider(...args),
  };
});

function walletPass(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    status: "active" as const,
    issued_at: "2026-01-01T00:00:00.000Z",
    voided_at: null,
    apple_url: "https://example.com/apple",
    android_url: "https://example.com/android",
    last_synced_at: null,
    last_error_code: null,
    apple_active_registrations: null,
    apple_inactive_registrations: null,
    google_active_registrations: null,
    google_inactive_registrations: null,
    samsung_active_registrations: null,
    samsung_inactive_registrations: null,
    first_downloaded_at: null,
    registration_checked_at: null,
    first_confirmed_at: null,
    user_agent: null,
    user_agent_captured_at: null,
    provider_removed_at: null,
    ...overrides,
  };
}

function baseDetail(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "att-1",
    name: "Anna",
    email: "anna@example.com",
    company: null,
    department: null,
    ticket_type: "vip",
    custom_data: {},
    status: "registered" as const,
    admitted_at: null,
    updated_at: "2026-01-01T00:00:00.000Z",
    check_in_status: "not_admitted" as const,
    last_mail_status: null,
    rsvp_status: "confirmed" as const,
    rsvp_updated_at: null,
    rsvp_source: null,
    deliveries: [],
    action_log: [],
    event_items: [],
    wallet_pass: null,
    ...overrides,
  };
}

function mockLoad(detail: ReturnType<typeof baseDetail>) {
  loadAttendeeDetailData.mockResolvedValueOnce({ detail, attributeFields: [], itemsWarning: null });
}

function RouteChangeControl() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate("/admin/events/evt-1/attendees/att-2")}>
      Switch attendee
    </button>
  );
}

function renderPage({ withRouteChangeControl = false } = {}) {
  renderWithToast(
    <MemoryRouter initialEntries={["/admin/events/evt-1/attendees/att-1"]}>
      <Routes>
        <Route
          path="/admin/events/:eventId/attendees/:attendeeId"
          element={
            <>
              {withRouteChangeControl && <RouteChangeControl />}
              <AttendeeDetailPage />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

function openMoreActionsMenu() {
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
}

beforeEach(() => {
  mockMatchMedia(true);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mockArchivedAt = null;
  mockEventDate = "2099-06-01";
  mockWalletEnabled = true;
  mockWalletAppleEnabled = true;
  mockWalletGoogleEnabled = true;
  mockWalletSamsungEnabled = true;
  mockWalletConfigured = true;
  vi.unstubAllGlobals();
});

describe("AttendeeDetailPage — Wallet pass actions (Void / Restore / Push updates / Delete)", () => {
  describe("More actions menu render gate", () => {
    it("shows no wallet actions when the attendee has no wallet pass", async () => {
      mockLoad(baseDetail({ wallet_pass: null }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      expect(screen.queryByRole("menuitem", { name: /Void wallet pass/ })).toBeNull();
      expect(screen.queryByRole("menuitem", { name: /Restore wallet pass/ })).toBeNull();
      expect(screen.queryByRole("menuitem", { name: /Push updates/ })).toBeNull();
      expect(screen.queryByRole("menuitem", { name: /Delete wallet pass/ })).toBeNull();
    });

    it("shows Void wallet pass and Push updates (not Restore) for an active pass", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      expect(screen.getByRole("menuitem", { name: /Void wallet pass/ })).toBeTruthy();
      expect(screen.getByRole("menuitem", { name: /Push updates/ })).toBeTruthy();
      expect(screen.getByRole("menuitem", { name: /Delete wallet pass/ })).toBeTruthy();
      expect(screen.queryByRole("menuitem", { name: /Restore wallet pass/ })).toBeNull();
    });

    it("shows Restore wallet pass and Push updates (not Void) for a voided pass", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "voided" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      expect(screen.getByRole("menuitem", { name: /Restore wallet pass/ })).toBeTruthy();
      expect(screen.getByRole("menuitem", { name: /Push updates/ })).toBeTruthy();
      expect(screen.getByRole("menuitem", { name: /Delete wallet pass/ })).toBeTruthy();
      expect(screen.queryByRole("menuitem", { name: /Void wallet pass/ })).toBeNull();
    });

    it("shows only Delete for an expired pass - it is irreversible, so there is no Restore, and Refresh has nothing left to read", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "expired" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      expect(screen.getByRole("menuitem", { name: /Delete wallet pass/ })).toBeTruthy();
      expect(screen.queryByRole("menuitem", { name: /Void wallet pass/ })).toBeNull();
      expect(screen.queryByRole("menuitem", { name: /Restore wallet pass/ })).toBeNull();
      expect(screen.queryByRole("menuitem", { name: /Push updates/ })).toBeNull();
      expect(screen.queryByRole("menuitem", { name: /Refresh status/ })).toBeNull();
    });

    it("keeps only the wind-down actions (Void, Refresh status, Delete) for an active pass once the event's Wallet feature is disabled", async () => {
      mockWalletEnabled = false;
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      // Restore and Push updates change what the attendee's wallet shows, so the switch hides them.
      expect(screen.queryByRole("menuitem", { name: /Restore wallet pass/ })).toBeNull();
      expect(screen.queryByRole("menuitem", { name: /Push updates/ })).toBeNull();
      // Voiding, reading and deleting only wind a pass down, so the switch does not hide them.
      expect(screen.getByRole("menuitem", { name: /Void wallet pass/ })).toBeTruthy();
      expect(screen.getByRole("menuitem", { name: /Refresh status/ })).toBeTruthy();
      expect(screen.getByRole("menuitem", { name: /Delete wallet pass/ })).toBeTruthy();
    });

    it("shows no wallet action at all with the Wallet feature disabled and no credentials configured", async () => {
      mockWalletEnabled = false;
      mockWalletConfigured = false;
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      expect(screen.queryByRole("menuitem", { name: /Refresh status/ })).toBeNull();
      expect(screen.queryByRole("menuitem", { name: /Void wallet pass/ })).toBeNull();
    });

    it("offers no provider-facing wind-down action when the platforms are on but the event has no credentials configured: every click would 409", async () => {
      mockWalletConfigured = false;
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      expect(screen.queryByRole("menuitem", { name: /Refresh status/ })).toBeNull();
      expect(screen.queryByRole("menuitem", { name: /Void wallet pass/ })).toBeNull();
      expect(screen.queryByRole("menuitem", { name: /Delete wallet pass/ })).toBeNull();
      // Push updates is gated on the platforms, not on credentials.
      expect(screen.getByRole("menuitem", { name: /Push updates/ })).toBeTruthy();
    });

    it("shows nothing for a voided pass once the Wallet feature is disabled, even with credentials: there is nothing left to read", async () => {
      mockWalletEnabled = false;
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "voided" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      expect(screen.queryByRole("menuitem", { name: /Refresh status/ })).toBeNull();
      expect(screen.queryByRole("menuitem", { name: /Restore wallet pass/ })).toBeNull();
    });
  });

  describe("Void wallet pass", () => {
    it("confirms, calls voidWalletPass, reloads detail, and closes the dialog", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "voided" }) }));
      voidWalletPass.mockResolvedValueOnce(walletPass({ status: "voided" }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: /Void wallet pass/ }));
      const dialog = screen.getByRole("dialog", { name: "Void wallet pass?" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Void" }));

      await waitFor(() => {
        expect(voidWalletPass).toHaveBeenCalledWith("evt-1", "att-1");
        expect(screen.queryByRole("dialog")).toBeNull();
      });

      openMoreActionsMenu();
      expect(screen.getByRole("menuitem", { name: /Restore wallet pass/ })).toBeTruthy();
    });

    it("shows an inline error and keeps the dialog open when voidWalletPass fails", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      const { ApiError } = await import("../../src/api/client.js");
      voidWalletPass.mockRejectedValueOnce(new ApiError(500, "server_error", "server_error"));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: /Void wallet pass/ }));
      const dialog = screen.getByRole("dialog", { name: "Void wallet pass?" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Void" }));

      expect(await within(dialog).findByText("Could not void the wallet pass.")).toBeTruthy();
      expect(screen.getByRole("dialog")).toBeTruthy();
    });

    it("Cancel closes the dialog without calling voidWalletPass", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: /Void wallet pass/ }));
      const dialog = screen.getByRole("dialog", { name: "Void wallet pass?" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

      expect(screen.queryByRole("dialog")).toBeNull();
      expect(voidWalletPass).not.toHaveBeenCalled();
    });

    it("still offers Void wallet pass on an archived event, while Push updates stays locked: voiding winds a pass down", async () => {
      mockArchivedAt = "2026-01-01T00:00:00.000Z";
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      const voidItem = screen.getByRole("menuitem", { name: /Void wallet pass/ });
      expect((voidItem as HTMLButtonElement).disabled).toBe(false);
      const push = screen.getByRole("menuitem", { name: /Push updates/ });
      expect((push as HTMLButtonElement).disabled).toBe(true);
      expect(getTooltipText(push)).toBe(ARCHIVED_ACTION_TOOLTIP);
    });
  });

  describe("Restore wallet pass once the event is over", () => {
    it("is not offered, while Push updates is: the server refuses Restore after the event", async () => {
      mockEventDate = "2020-06-01";
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "voided" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      expect(screen.queryByRole("menuitem", { name: /Restore wallet pass/ })).toBeNull();
      expect(screen.getByRole("menuitem", { name: /Push updates/ })).toBeTruthy();
    });

    it("is still offered on the event's own day until it ends", async () => {
      mockEventDate = "2099-06-01";
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "voided" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      expect(screen.getByRole("menuitem", { name: /Restore wallet pass/ })).toBeTruthy();
    });
  });

  describe("Restore wallet pass", () => {
    it("confirms, calls restoreWalletPass, and reloads detail", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "voided" }) }));
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      restoreWalletPass.mockResolvedValueOnce(walletPass({ status: "active" }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: /Restore wallet pass/ }));
      const dialog = screen.getByRole("dialog", { name: "Restore wallet pass?" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Restore" }));

      await waitFor(() => {
        expect(restoreWalletPass).toHaveBeenCalledWith("evt-1", "att-1");
        expect(screen.queryByRole("dialog")).toBeNull();
      });

      openMoreActionsMenu();
      expect(screen.getByRole("menuitem", { name: /Void wallet pass/ })).toBeTruthy();
    });

    it("shows an inline error and keeps the dialog open when restoreWalletPass fails", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "voided" }) }));
      const { ApiError } = await import("../../src/api/client.js");
      restoreWalletPass.mockRejectedValueOnce(new ApiError(500, "server_error", "server_error"));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: /Restore wallet pass/ }));
      const dialog = screen.getByRole("dialog", { name: "Restore wallet pass?" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Restore" }));

      expect(await within(dialog).findByText("Could not restore the wallet pass.")).toBeTruthy();
      expect(screen.getByRole("dialog")).toBeTruthy();
    });

    it("Cancel closes the dialog without calling restoreWalletPass", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "voided" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: /Restore wallet pass/ }));
      const dialog = screen.getByRole("dialog", { name: "Restore wallet pass?" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

      expect(screen.queryByRole("dialog")).toBeNull();
      expect(restoreWalletPass).not.toHaveBeenCalled();
    });
  });

  describe("Push updates (reissue)", () => {
    it("confirms, calls reissueWalletPass, toasts, and reloads detail", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      reissueWalletPass.mockResolvedValueOnce(walletPass({ status: "active" }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: /Push updates/ }));
      const dialog = screen.getByRole("dialog", { name: "Push updates to their wallet pass?" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Push updates" }));

      await waitFor(() => {
        expect(reissueWalletPass).toHaveBeenCalledWith("evt-1", "att-1");
        expect(screen.queryByRole("dialog")).toBeNull();
      });
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Wallet pass updated\./);
    });

    it("shows an inline error and keeps the dialog open when reissueWalletPass fails", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      const { ApiError } = await import("../../src/api/client.js");
      reissueWalletPass.mockRejectedValueOnce(new ApiError(500, "server_error", "server_error"));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: /Push updates/ }));
      const dialog = screen.getByRole("dialog", { name: "Push updates to their wallet pass?" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Push updates" }));

      expect(await within(dialog).findByText("Could not push updates to the wallet pass.")).toBeTruthy();
      expect(screen.getByRole("dialog")).toBeTruthy();
      expect(screen.queryByTestId("at-toast")).toBeNull();
    });

    it("Cancel closes the dialog without calling reissueWalletPass", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: /Push updates/ }));
      const dialog = screen.getByRole("dialog", { name: "Push updates to their wallet pass?" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

      expect(screen.queryByRole("dialog")).toBeNull();
      expect(reissueWalletPass).not.toHaveBeenCalled();
    });
  });

  describe("Refresh status", () => {
    it("calls refreshWalletPassStatus, toasts, and reloads detail - no confirm dialog, unlike the other wallet actions", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      refreshWalletPassStatus.mockResolvedValueOnce(walletPass({ status: "active" }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: /Refresh status/ }));

      await waitFor(() => {
        expect(refreshWalletPassStatus).toHaveBeenCalledWith("evt-1", "att-1");
      });
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Wallet status refreshed\./);
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it.each(["voided", "expired"] as const)(
      "is not offered for a %s pass: that state is Admitto's own record and is never read again",
      async (status) => {
        mockLoad(baseDetail({ wallet_pass: walletPass({ status }) }));
        renderPage();
        await screen.findByRole("heading", { name: "Anna" });

        openMoreActionsMenu();
        expect(screen.queryByRole("menuitem", { name: /Refresh status/ })).toBeNull();
      },
    );

    it("stays available on an archived event, where the other wallet actions are disabled: it only reads", async () => {
      mockArchivedAt = "2026-01-01T00:00:00.000Z";
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      const refresh = screen.getByRole("menuitem", { name: /Refresh status/ }) as HTMLButtonElement;
      expect(refresh.disabled).toBe(false);
      expect((screen.getByRole("menuitem", { name: /Push updates/ }) as HTMLButtonElement).disabled).toBe(true);
    });

    it("toasts an error (not an inline dialog message, since this action has no dialog) when refreshWalletPassStatus fails", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      const { ApiError } = await import("../../src/api/client.js");
      refreshWalletPassStatus.mockRejectedValueOnce(new ApiError(500, "server_error", "server_error"));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: /Refresh status/ }));

      await waitFor(() => {
        expect(screen.getByTestId("at-toast").textContent).toMatch(/Could not refresh the wallet status\./);
      });
    });

    it("does not toast or reload a stale success after navigating to another attendee mid-request", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      mockLoad(baseDetail({ id: "att-2", name: "Bea", wallet_pass: null }));
      let resolveRefresh!: (value: ReturnType<typeof walletPass>) => void;
      refreshWalletPassStatus.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveRefresh = resolve;
        }),
      );
      renderPage({ withRouteChangeControl: true });
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: /Refresh status/ }));
      await waitFor(() => expect(refreshWalletPassStatus).toHaveBeenCalledOnce());

      fireEvent.click(screen.getByRole("button", { name: "Switch attendee" }));
      await screen.findByRole("heading", { name: "Bea" });
      resolveRefresh(walletPass({ status: "active" }));

      await waitFor(() => expect(loadAttendeeDetailData).toHaveBeenCalledTimes(2));
      expect(screen.queryByTestId("at-toast")).toBeNull();
    });

    it("does not toast a stale failure after navigating to another attendee mid-request", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      mockLoad(baseDetail({ id: "att-2", name: "Bea", wallet_pass: null }));
      const { ApiError } = await import("../../src/api/client.js");
      let rejectRefresh!: (reason: Error) => void;
      refreshWalletPassStatus.mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          rejectRefresh = reject;
        }),
      );
      renderPage({ withRouteChangeControl: true });
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: /Refresh status/ }));
      await waitFor(() => expect(refreshWalletPassStatus).toHaveBeenCalledOnce());

      fireEvent.click(screen.getByRole("button", { name: "Switch attendee" }));
      await screen.findByRole("heading", { name: "Bea" });
      rejectRefresh(new ApiError(500, "server_error", "server_error"));

      await waitFor(() => expect(loadAttendeeDetailData).toHaveBeenCalledTimes(2));
      expect(screen.queryByTestId("at-toast")).toBeNull();
    });
  });

  describe("Delete wallet pass", () => {
    it("points to Remove from provider as the history-keeping alternative in the confirm dialog", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: /Delete wallet pass/ }));
      const dialog = screen.getByRole("dialog", { name: "Delete wallet pass?" });
      expect(within(dialog).getByText(/Deletes Anna's pass and its history from Reports/)).toBeTruthy();
      expect(within(dialog).getByText(/Use Remove from provider instead to keep that history/)).toBeTruthy();
    });

    it("confirms, calls deleteWalletPass, toasts, and reloads detail", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      mockLoad(baseDetail({ wallet_pass: null }));
      deleteWalletPass.mockResolvedValueOnce({ deleted: true });
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: /Delete wallet pass/ }));
      const dialog = screen.getByRole("dialog", { name: "Delete wallet pass?" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

      await waitFor(() => {
        expect(deleteWalletPass).toHaveBeenCalledWith("evt-1", "att-1");
        expect(screen.queryByRole("dialog")).toBeNull();
      });
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Wallet pass deleted\./);

      openMoreActionsMenu();
      expect(screen.queryByRole("menuitem", { name: /Void wallet pass/ })).toBeNull();
    });

    it("shows an inline error and keeps the dialog open when deleteWalletPass fails", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      const { ApiError } = await import("../../src/api/client.js");
      deleteWalletPass.mockRejectedValueOnce(new ApiError(500, "server_error", "server_error"));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: /Delete wallet pass/ }));
      const dialog = screen.getByRole("dialog", { name: "Delete wallet pass?" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

      expect(await within(dialog).findByText("Could not delete the wallet pass.")).toBeTruthy();
      expect(screen.getByRole("dialog")).toBeTruthy();
      expect(screen.queryByTestId("at-toast")).toBeNull();
    });

    it("Cancel closes the dialog without calling deleteWalletPass", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: /Delete wallet pass/ }));
      const dialog = screen.getByRole("dialog", { name: "Delete wallet pass?" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

      expect(screen.queryByRole("dialog")).toBeNull();
      expect(deleteWalletPass).not.toHaveBeenCalled();
    });
  });

  describe("Remove from provider", () => {
    const REMOVED_AT = "2026-09-20T10:00:00.000Z";

    it("is enabled for a voided and for an expired pass", async () => {
      for (const status of ["voided", "expired"] as const) {
        mockLoad(baseDetail({ wallet_pass: walletPass({ status }) }));
        renderPage();
        await screen.findByRole("heading", { name: "Anna" });
        openMoreActionsMenu();
        const item = screen.getByRole("menuitem", { name: /Remove from provider/ }) as HTMLButtonElement;
        expect(item.disabled).toBe(false);
        cleanup();
      }
    });

    it("is shown disabled for an active pass, with the reason: void the pass first", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "active" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      const item = screen.getByRole("menuitem", { name: /Remove from provider/ }) as HTMLButtonElement;
      expect(item.disabled).toBe(true);
      expect(getTooltipText(item)).toBe("Void this wallet pass first. Only a voided or expired pass can be removed.");
    });

    it("is not offered again once the pass has been removed", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "voided", provider_removed_at: REMOVED_AT }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      expect(screen.queryByRole("menuitem", { name: /Remove from provider/ })).toBeNull();
    });

    it("hides Restore and Push updates once the pass is removed: both would only end in a rejection", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "voided", provider_removed_at: REMOVED_AT }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      expect(screen.queryByRole("menuitem", { name: /Restore wallet pass/ })).toBeNull();
      expect(screen.queryByRole("menuitem", { name: /Push updates/ })).toBeNull();
      // Deleting the local record is still the way to start over.
      expect(screen.getByRole("menuitem", { name: /Delete wallet pass/ })).toBeTruthy();
    });

    it("needs the event's provider credentials: without them every click would 409", async () => {
      mockWalletConfigured = false;
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "voided" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      expect(screen.queryByRole("menuitem", { name: /Remove from provider/ })).toBeNull();
    });

    it("stays available on an archived event with the Wallet feature switched off: it is how a pass is wound down afterwards", async () => {
      mockArchivedAt = "2026-01-01T00:00:00.000Z";
      mockWalletEnabled = false;
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "voided" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      const item = screen.getByRole("menuitem", { name: /Remove from provider/ });
      expect((item as HTMLButtonElement).disabled).toBe(false);
      // Delete winds down too, but Restore and Push updates do not.
      expect(screen.getByRole("menuitem", { name: /Delete wallet pass/ })).toBeTruthy();
      expect(screen.queryByRole("menuitem", { name: /Restore wallet pass/ })).toBeNull();
    });

    it("explains in the confirm dialog how it differs from Delete", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "voided" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: /Remove from provider/ }));
      const dialog = screen.getByRole("dialog", { name: "Remove from provider?" });
      expect(within(dialog).getByText(/the pass record and history in Reports stay/)).toBeTruthy();
      expect(within(dialog).getByText(/This can't be undone there/)).toBeTruthy();
    });

    it("confirms, calls removeWalletPassFromProvider, toasts, and reloads detail", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "voided" }) }));
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "voided", provider_removed_at: REMOVED_AT }) }));
      removeWalletPassFromProvider.mockResolvedValueOnce(
        walletPass({ status: "voided", provider_removed_at: REMOVED_AT }),
      );
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: /Remove from provider/ }));
      const dialog = screen.getByRole("dialog", { name: "Remove from provider?" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

      await waitFor(() => {
        expect(removeWalletPassFromProvider).toHaveBeenCalledWith("evt-1", "att-1");
        expect(screen.queryByRole("dialog")).toBeNull();
      });
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Wallet pass removed from the provider\./);

      openMoreActionsMenu();
      expect(screen.queryByRole("menuitem", { name: /Remove from provider/ })).toBeNull();
    });

    it("shows an inline error and keeps the dialog open when the removal fails", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "voided" }) }));
      const { ApiError } = await import("../../src/api/client.js");
      removeWalletPassFromProvider.mockRejectedValueOnce(new ApiError(500, "server_error", "server_error"));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: /Remove from provider/ }));
      const dialog = screen.getByRole("dialog", { name: "Remove from provider?" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

      expect(await within(dialog).findByText("Could not remove the wallet pass from the provider.")).toBeTruthy();
      expect(screen.getByRole("dialog")).toBeTruthy();
      expect(screen.queryByTestId("at-toast")).toBeNull();
    });

    it("Cancel closes the dialog without calling the API", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "voided" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      openMoreActionsMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: /Remove from provider/ }));
      const dialog = screen.getByRole("dialog", { name: "Remove from provider?" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

      expect(screen.queryByRole("dialog")).toBeNull();
      expect(removeWalletPassFromProvider).not.toHaveBeenCalled();
    });

    it("shows when the pass was removed on the Wallet card, and labels its frozen counts 'Was registered'", async () => {
      mockLoad(
        baseDetail({
          wallet_pass: walletPass({
            status: "voided",
            provider_removed_at: REMOVED_AT,
            apple_active_registrations: 1,
            apple_inactive_registrations: 0,
          }),
        }),
      );
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      expect(screen.getByText("Removed from provider")).toBeTruthy();
      expect(screen.getByText("Was registered")).toBeTruthy();
      expect(screen.queryByText("Registered")).toBeNull();
    });
  });

  describe("Wallet status chip tone", () => {
    // rsvp_status is "confirmed" and pass status isn't "revoked" on baseDetail's own defaults, so
    // "warn"/wallet-specific tones can only come from the Wallet chip in these two fixtures -
    // avoids ambiguity with the Card titled "Wallet" elsewhere on the page, which also matches a
    // plain getByText("Wallet") query.
    it("shows a warn tone for an expired pass", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "expired" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      expect(document.querySelector(".attendee-status-chip__icon--warn")).toBeTruthy();
    });

    it("shows a neutral tone for a pass status with no dedicated mapping", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ status: "pending" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      const icons = document.querySelectorAll(".attendee-status-chip__icon--neutral");
      expect(icons.length).toBeGreaterThan(0);
    });

    it("shows Sent, not Added, when the only confirmed registration is on a platform that's since been disabled", async () => {
      mockWalletAppleEnabled = false;
      mockLoad(
        baseDetail({
          wallet_pass: walletPass({ status: "active", apple_active_registrations: 1, google_active_registrations: 0 }),
        }),
      );
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      expect(screen.getByText("Sent")).toBeTruthy();
      expect(screen.queryByText("Added")).toBeNull();
    });

    // Regression (CodeRabbit review): this chip was gated by walletPlatforms.any (Apple/Google
    // only), hiding it entirely for a Samsung-only event even once isWalletPassInstalled below
    // read a real confirmed registration.
    it("shows Added for a confirmed Samsung-only registration on a Samsung-only event", async () => {
      mockWalletAppleEnabled = false;
      mockWalletGoogleEnabled = false;
      mockWalletSamsungEnabled = true;
      mockLoad(
        baseDetail({
          wallet_pass: walletPass({ status: "active", samsung_active_registrations: 1 }),
        }),
      );
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      expect(screen.getByText("Added")).toBeTruthy();
    });
  });

  describe("First downloaded (formatFirstDownloadedAt)", () => {
    beforeEach(() => setPreferredLocale("en-GB"));
    afterEach(() => setPreferredLocale(null));

    it("formats a well-shaped provider timestamp on the event's clock, with UTC in the tooltip", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ first_downloaded_at: "2026-08-01 10:00:00" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      // The provider's value is UTC; the fixture event is in Warsaw, UTC+2 in August.
      const row = screen.getByText("First downloaded").closest(".attendee-detail-row");
      expect(row?.textContent).toContain("01 Aug 2026, 12:00 UTC+2");
      expect(row?.querySelector("time")?.getAttribute("title")).toBe("01 Aug 2026, 10:00 UTC");
    });

    it("falls back to the raw provider string when it doesn't match the expected shape", async () => {
      mockLoad(baseDetail({ wallet_pass: walletPass({ first_downloaded_at: "not-a-timestamp" }) }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      const row = screen.getByText("First downloaded").closest(".attendee-detail-row");
      expect(row?.textContent).toContain("not-a-timestamp");
    });
  });

  describe("times on the Wallet card", () => {
    beforeEach(() => setPreferredLocale("en-GB"));
    afterEach(() => {
      setPreferredLocale(null);
      mockViewerZone = "Europe/Warsaw";
    });

    // A label such as "Voided" can also be a status badge, so take the one that sits in a card row.
    const rowValue = (label: string) =>
      screen
        .getAllByText(label)
        .map((el) => el.closest(".attendee-detail-row"))
        .find(Boolean)
        ?.querySelector(".time-text")?.textContent;

    // Pass created is the first tap on Add to Wallet (a mail scanner can make it), the rest are admin or
    // worker actions with no stored zone, so each row reads on the event's clock (Warsaw: UTC+2 in August, UTC+1 in winter) and names UTC
    // in its tooltip: the same text wherever the viewer is.
    it.each(["Pacific/Honolulu", "Asia/Kolkata", "Europe/Warsaw"])("shows every time on the event's clock with the viewer's browser in %s", async (viewerZone) => {
      mockViewerZone = viewerZone;
      mockLoad(
        baseDetail({
          wallet_pass: walletPass({
            status: "voided",
            first_downloaded_at: "2026-08-01 10:00:00",
            issued_at: "2026-01-01T00:00:00.000Z",
            voided_at: "2026-02-01T00:00:00.000Z",
            provider_removed_at: "2026-02-04T23:30:00.000Z",
            last_synced_at: "2026-02-02T12:42:00.000Z",
            registration_checked_at: "2026-02-03T08:15:00.000Z",
          }),
        }),
      );
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      expect(rowValue("First downloaded")).toBe("01 Aug 2026, 12:00 UTC+2");
      expect(rowValue("Pass created")).toBe("01 Jan 2026, 01:00 UTC+1");
      expect(rowValue("Voided")).toBe("01 Feb 2026, 01:00 UTC+1");
      // 23:30 UTC on the 4th is half past midnight on the 5th in Warsaw: the day moves with the clock.
      expect(rowValue("Removed from provider")).toBe("05 Feb 2026, 00:30 UTC+1");
      expect(rowValue("Last updated")).toBe("02 Feb 2026, 13:42 UTC+1");
      expect(rowValue("Last system status update")).toBe("03 Feb 2026, 09:15 UTC+1");
    });
  });

  describe("Wallet pass links menu", () => {
    it("renders nothing when neither an Apple nor a Google Wallet link exists yet, and Samsung Wallet is off", async () => {
      mockWalletSamsungEnabled = false;
      mockLoad(baseDetail({ wallet_apple_link: null, wallet_google_link: null }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      expect(screen.queryByRole("button", { name: "Wallet pass links" })).toBeNull();
    });

    it("offers no install link once the pass was removed at the provider: the public route does nothing for it", async () => {
      mockWalletSamsungEnabled = true;
      mockLoad(
        baseDetail({
          wallet_apple_link: "https://example.com/apple",
          wallet_google_link: "https://example.com/android",
          wallet_pass: walletPass({ status: "voided", provider_removed_at: "2026-09-20T10:00:00.000Z" }),
        }),
      );
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      expect(screen.queryByRole("button", { name: "Wallet pass links" })).toBeNull();
    });

    it("shows the menu with only a disabled Copy Samsung Wallet link entry when Samsung Wallet is on but Apple/Google links don't exist yet", async () => {
      mockWalletSamsungEnabled = true;
      mockLoad(baseDetail({ wallet_apple_link: null, wallet_google_link: null }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      fireEvent.click(screen.getByRole("button", { name: "Wallet pass links" }));
      expect(screen.queryByRole("menuitem", { name: /Copy Apple Wallet link/ })).toBeNull();
      expect(screen.queryByRole("menuitem", { name: /Copy Google Wallet link/ })).toBeNull();
      const samsungItem = screen.getByRole("menuitem", { name: /Copy Samsung Wallet link/ });
      expect((samsungItem as HTMLButtonElement).disabled).toBe(true);
      // No "not supported"/"coming soon" copy baked into the row itself - only a hover tooltip.
      expect(samsungItem.textContent).not.toMatch(/not supported|coming soon/i);
      expect(getTooltipText(samsungItem)).toBe("Unavailable");
    });

    it("adds a disabled Copy Samsung Wallet link entry alongside working Apple/Google entries when all three are enabled", async () => {
      mockWalletSamsungEnabled = true;
      mockLoad(
        baseDetail({
          wallet_apple_link: "https://example.com/apple",
          wallet_google_link: "https://example.com/android",
        }),
      );
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      fireEvent.click(screen.getByRole("button", { name: "Wallet pass links" }));
      expect(screen.getByRole("menuitem", { name: /Copy Apple Wallet link/ })).toBeTruthy();
      expect(screen.getByRole("menuitem", { name: /Copy Google Wallet link/ })).toBeTruthy();
      const samsungItem = screen.getByRole("menuitem", { name: /Copy Samsung Wallet link/ });
      expect((samsungItem as HTMLButtonElement).disabled).toBe(true);
    });

    it("copies the Apple Wallet link to the clipboard", async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
      mockLoad(
        baseDetail({
          wallet_apple_link: "https://example.com/apple",
          wallet_google_link: "https://example.com/android",
        }),
      );
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      fireEvent.click(screen.getByRole("button", { name: "Wallet pass links" }));
      fireEvent.click(screen.getByRole("menuitem", { name: /Copy Apple Wallet link/ }));

      await waitFor(() => {
        expect(writeText).toHaveBeenCalledWith("https://example.com/apple");
        expect(screen.getByTestId("at-toast").textContent).toMatch(/Apple Wallet link copied to clipboard/);
      });
    });

    it("copies the Google Wallet link to the clipboard", async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
      mockLoad(
        baseDetail({
          wallet_apple_link: "https://example.com/apple",
          wallet_google_link: "https://example.com/android",
        }),
      );
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      fireEvent.click(screen.getByRole("button", { name: "Wallet pass links" }));
      fireEvent.click(screen.getByRole("menuitem", { name: /Copy Google Wallet link/ }));

      await waitFor(() => {
        expect(writeText).toHaveBeenCalledWith("https://example.com/android");
        expect(screen.getByTestId("at-toast").textContent).toMatch(/Google Wallet link copied to clipboard/);
      });
    });

    it("toasts an error when the clipboard write is blocked", async () => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
      });
      mockLoad(baseDetail({ wallet_apple_link: "https://example.com/apple", wallet_google_link: null }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      fireEvent.click(screen.getByRole("button", { name: "Wallet pass links" }));
      fireEvent.click(screen.getByRole("menuitem", { name: /Copy Apple Wallet link/ }));

      await waitFor(() => {
        expect(screen.getByTestId("at-toast").textContent).toMatch(/Could not copy\. Clipboard access was blocked\./);
      });
      // Only the Apple link menu item renders once wallet_google_link is null.
      expect(screen.queryByRole("menuitem", { name: /Copy Google Wallet link/ })).toBeNull();
    });
  });

  it("shows Voided, Last updated, Last system status update, and Last error rows once the pass has that data", async () => {
    mockLoad(
      baseDetail({
        wallet_pass: walletPass({
          voided_at: "2026-02-01T00:00:00.000Z",
          last_synced_at: "2026-02-02T00:00:00.000Z",
          registration_checked_at: "2026-02-03T00:00:00.000Z",
          last_error_code: "wallet_provider_unauthorized",
        }),
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    expect(screen.getByText("Voided")).toBeTruthy();
    expect(screen.getByText("Last updated")).toBeTruthy();
    expect(screen.getByText("Last system status update")).toBeTruthy();
    expect(screen.getByText("Last error")).toBeTruthy();
    expect(screen.getByText("wallet_provider_unauthorized")).toBeTruthy();
  });

  it("shows an Added from row parsed from the captured User-Agent once the registration is confirmed", async () => {
    mockLoad(
      baseDetail({
        wallet_pass: walletPass({
          user_agent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7 Mobile/15E148 Safari/604.1",
          first_confirmed_at: "2026-02-01T00:00:00.000Z",
        }),
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    expect(screen.getByText("Added from")).toBeTruthy();
    expect(screen.getByText("Safari 18.7 / iOS 18.7")).toBeTruthy();
  });

  it("omits the Added from row when no User-Agent has been captured yet", async () => {
    mockLoad(baseDetail({ wallet_pass: walletPass() }));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    expect(screen.queryByText("Added from")).toBeNull();
  });

  it("omits the Added from row when a User-Agent was captured but the registration isn't confirmed yet (e.g. a mail security scanner pre-fetched the wallet link)", async () => {
    mockLoad(
      baseDetail({
        wallet_pass: walletPass({
          user_agent: "curl/8.0 (compatible; MailScannerBot/1.0)",
          first_confirmed_at: null,
        }),
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    expect(screen.queryByText("Added from")).toBeNull();
  });
});

describe("AttendeeDetailPage — Wallet card gated by the event's platform toggles", () => {
  it("hides the Wallet card entirely when the event's master wallet switch is off", async () => {
    mockWalletEnabled = false;
    mockLoad(baseDetail({ wallet_pass: walletPass() }));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    // Selector disambiguates from the Wallet status chip elsewhere on the page (see the identical
    // comment on "Wallet status chip tone" above) - a plain getByText("Wallet") matches both.
    expect(screen.queryByText("Wallet", { selector: ".at-card__title" })).toBeNull();
    expect(screen.queryByLabelText("Apple Wallet: Registered")).toBeNull();
  });

  // Regression (CodeRabbit review): pushWalletUpdateOnAttendeeChangeBestEffort
  // (attendees-api-routes.ts) pushes to any *active* pass regardless of which platform toggles
  // are currently on - it doesn't call enabledWalletPlatforms at all, unlike the status badge
  // above. A registration on a platform since disabled still gets pushed, so the profile-edit
  // notice must not hide just because that platform's own card row is now hidden.
  it("still shows the wallet-push notice while editing, for a registration on a platform that's since been disabled", async () => {
    mockWalletAppleEnabled = false;
    mockLoad(
      baseDetail({
        wallet_pass: walletPass({ apple_active_registrations: 1, google_active_registrations: 0 }),
        wallet_field_mapping: { org: "company" },
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.queryByText("This will also update their installed wallet pass.")).toBeNull();

    fireEvent.change(screen.getByLabelText("Company"), { target: { value: "Acme Corp" } });
    expect(screen.getByText("This will also update their installed wallet pass.")).toBeTruthy();
  });

  // Regression (CodeRabbit review): computeWalletPushNoticeVisible only checked apple/google
  // registration counts, so a Samsung-only confirmed registration would under-warn even though
  // pushWalletUpdateOnAttendeeChangeBestEffort pushes to it the same as any other active pass.
  it("shows the wallet-push notice while editing, for a Samsung-only confirmed registration", async () => {
    mockWalletAppleEnabled = false;
    mockWalletGoogleEnabled = false;
    mockWalletSamsungEnabled = true;
    mockLoad(
      baseDetail({
        wallet_pass: walletPass({ status: "active", samsung_active_registrations: 1 }),
        wallet_field_mapping: { org: "company" },
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.queryByText("This will also update their installed wallet pass.")).toBeNull();

    fireEvent.change(screen.getByLabelText("Company"), { target: { value: "Acme Corp" } });
    expect(screen.getByText("This will also update their installed wallet pass.")).toBeTruthy();
  });

  it("hides the Wallet card when the master switch is on but every individual platform is off", async () => {
    mockWalletAppleEnabled = false;
    mockWalletGoogleEnabled = false;
    mockWalletSamsungEnabled = false;
    mockLoad(baseDetail({ wallet_pass: walletPass() }));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    expect(screen.queryByText("Wallet", { selector: ".at-card__title" })).toBeNull();
  });

  it.each([
    [() => { mockWalletGoogleEnabled = false; }, "Apple Wallet", "Google Wallet"],
    [() => { mockWalletAppleEnabled = false; }, "Google Wallet", "Apple Wallet"],
  ] as const)("shows only the enabled platform's row when just one toggle is on", async (disableOne, shownLabel, hiddenLabel) => {
    disableOne();
    mockLoad(
      baseDetail({
        wallet_pass: walletPass({ apple_active_registrations: 1, google_active_registrations: 1 }),
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    expect(screen.getByText("Wallet", { selector: ".at-card__title" })).toBeTruthy();
    expect(screen.getByText(shownLabel)).toBeTruthy();
    expect(screen.queryByText(hiddenLabel)).toBeNull();
  });

  it("omits Copy Apple Wallet link from the wallet links menu when Apple Wallet is disabled, even with a stored apple link", async () => {
    mockWalletAppleEnabled = false;
    mockLoad(
      baseDetail({
        wallet_pass: walletPass(),
        wallet_apple_link: "https://example.com/apple",
        wallet_google_link: "https://example.com/android",
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Wallet pass links" }));
    expect(screen.queryByRole("menuitem", { name: /Copy Apple Wallet link/ })).toBeNull();
    expect(screen.getByRole("menuitem", { name: /Copy Google Wallet link/ })).toBeTruthy();
  });

  it("shows a real Samsung Wallet row (same registration-status mechanism as Apple/Google), alongside them", async () => {
    mockWalletSamsungEnabled = true;
    mockLoad(
      baseDetail({
        wallet_pass: walletPass({
          apple_active_registrations: 1,
          google_active_registrations: 1,
          samsung_active_registrations: 0,
          samsung_inactive_registrations: 0,
        }),
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    expect(screen.getByText("Samsung Wallet")).toBeTruthy();
    // 0/0 today (PassCreator hasn't finished activating Samsung Wallet on any template yet), but
    // read through the same walletRegistrationLabel() as Apple/Google - "Not added", not a
    // hardcoded apology, and it'll start reflecting real installs the moment that activation lands.
    const samsungRow = screen.getByText("Samsung Wallet").closest(".attendee-detail-row");
    expect(samsungRow?.textContent).toContain("Not added");
  });

  it("shows Registered on the Samsung Wallet row once it has a real active registration", async () => {
    mockWalletSamsungEnabled = true;
    mockLoad(
      baseDetail({
        wallet_pass: walletPass({ samsung_active_registrations: 1, samsung_inactive_registrations: 0 }),
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    const samsungRow = screen.getByText("Samsung Wallet").closest(".attendee-detail-row");
    expect(samsungRow?.textContent).toContain("Registered");
  });

  it("omits the Samsung Wallet row when Samsung Wallet is disabled, even with Apple/Google both on", async () => {
    mockWalletSamsungEnabled = false;
    mockLoad(baseDetail({ wallet_pass: walletPass() }));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    expect(screen.getByText("Wallet", { selector: ".at-card__title" })).toBeTruthy();
    expect(screen.queryByText("Samsung Wallet")).toBeNull();
  });

  it("still shows the Wallet card with just the Samsung row when Apple/Google are both disabled", async () => {
    mockWalletAppleEnabled = false;
    mockWalletGoogleEnabled = false;
    mockWalletSamsungEnabled = true;
    mockLoad(baseDetail({ wallet_pass: null }));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    expect(screen.getByText("Wallet", { selector: ".at-card__title" })).toBeTruthy();
    expect(screen.getByText("Not added to a wallet")).toBeTruthy();
  });
});
