// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { ToastProvider } from "@admitto/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EventBounceIngestPanel,
  type EventBounceIngestPanelHandle,
} from "../../src/settings/EventBounceIngestPanel.js";
import { deferred, hangUntilAborted, isOff, renderWithToast } from "../test-utils.js";
import { setPreferredLocale } from "../../src/utils/locale-store.js";

// The zone the viewer's browser reports. The times of the checks must not depend on it.
vi.mock("../../src/utils/event-dates.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/utils/event-dates.js")>();
  return { ...actual, getBrowserTimeZone: () => "Pacific/Honolulu" };
});
import { describePanelLoading } from "./panel-loading.js";
import type { EventBounceIngestSettingsResponse } from "../../src/api/types.js";

vi.mock("../../src/api/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/api/client.js")>();
  return {
    ...actual,
    fetchEventBounceIngestSettings: vi.fn(),
    saveEventBounceIngestSettings: vi.fn(),
    testEventBounceIngestConnection: vi.fn(),
    runEventBounceIngestCheck: vi.fn(),
  };
});

import {
  ApiError,
  fetchEventBounceIngestSettings,
  runEventBounceIngestCheck,
  saveEventBounceIngestSettings,
  testEventBounceIngestConnection,
} from "../../src/api/client.js";

const mockFetch = vi.mocked(fetchEventBounceIngestSettings);
const mockSave = vi.mocked(saveEventBounceIngestSettings);
const mockTest = vi.mocked(testEventBounceIngestConnection);
const mockRun = vi.mocked(runEventBounceIngestCheck);

function isDisabled(el: HTMLElement): boolean {
  return (el as HTMLInputElement | HTMLButtonElement).disabled;
}

function bounceResponse(
  overrides: Partial<EventBounceIngestSettingsResponse> = {},
): EventBounceIngestSettingsResponse {
  return {
    eventId: "evt-1",
    organizationId: "org-1",
    configured: true,
    enabled: true,
    imap_host: "imap.example.com",
    imap_port: 993,
    imap_username: "bounce@example.com",
    imap_password: { set: true, masked: "••••" },
    reuse_smtp_credentials: false,
    smtp_reuse_available: false,
    folders: ["INBOX", "Junk Email"],
    poll_interval_minutes: 5,
    lastRun: null,
    recentRuns: [],
    ...overrides,
  };
}

function renderPanel(isArchived = false) {
  const ref = createRef<EventBounceIngestPanelHandle>();
  const result = renderWithToast(
    <EventBounceIngestPanel ref={ref} eventId="evt-1" timezone="Europe/Warsaw" isArchived={isArchived} />,
  );
  return { ...result, ref };
}

beforeEach(() => {
  mockFetch.mockReset();
  mockSave.mockReset();
  mockTest.mockReset();
  mockRun.mockReset();
  mockFetch.mockResolvedValue(bounceResponse());
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
});

describe("EventBounceIngestPanel", () => {
  it("shows the loaded IMAP host after a successful fetch", async () => {
    renderPanel();
    const hostInput = (await screen.findByLabelText("IMAP host")) as HTMLInputElement;
    expect(hostInput.value).toBe("imap.example.com");
  });

  it("shows a load error with Retry when the fetch fails", async () => {
    mockFetch.mockRejectedValueOnce(new Error("network"));
    mockFetch.mockResolvedValueOnce(bounceResponse());
    renderPanel();

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(
      /Could not load bounce detection settings/,
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByLabelText("IMAP host")).toBeTruthy();
  });

  it("toasts a port validation error and does not save", async () => {
    const { ref } = renderPanel();
    await screen.findByLabelText("IMAP host");

    fireEvent.change(screen.getByLabelText("Port"), { target: { value: "99999" } });
    await act(async () => {
      await ref.current?.save();
    });

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(
        /IMAP port must be a number between 1 and 65535/,
      );
    });
    expect(mockSave).not.toHaveBeenCalled();
  });

  it("saves a new password via saveEventBounceIngestSettings", async () => {
    mockSave.mockResolvedValueOnce(bounceResponse());
    const { ref } = renderPanel();
    await screen.findByLabelText("IMAP host");

    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.change(screen.getByPlaceholderText("New value"), {
      target: { value: "imap-secret" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await act(async () => {
      await ref.current?.save();
    });

    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
    expect(mockSave.mock.calls[0][1]).toMatchObject({
      imap_password: "imap-secret",
    });
  });

  it("hides username and password fields when SMTP reuse is on and available", async () => {
    mockFetch.mockResolvedValueOnce(
      bounceResponse({
        reuse_smtp_credentials: true,
        smtp_reuse_available: true,
        imap_username: null,
        imap_password: { set: true, masked: "••••", from_smtp: true },
      }),
    );
    renderPanel();

    await screen.findByLabelText("IMAP host");
    expect(screen.queryByLabelText("Username")).toBeNull();
    expect(screen.queryByText("Password")).toBeNull();
    expect(
      screen.getByRole("switch", { name: "Use SMTP username and password" }),
    ).toBeTruthy();
  });

  it("blocks Test connection while the form has unsaved changes", async () => {
    renderPanel();
    await screen.findByLabelText("IMAP host");

    fireEvent.change(screen.getByLabelText("IMAP host"), {
      target: { value: "imap.dirty.example.com" },
    });

    await waitFor(() => {
      expect(isDisabled(screen.getByRole("button", { name: "Test connection" }))).toBe(true);
    });
    expect(screen.getByText("Save your changes first.")).toBeTruthy();
    expect(mockTest).not.toHaveBeenCalled();
  });

  it("shows a success notice after Test connection succeeds", async () => {
    mockTest.mockResolvedValueOnce({
      ok: true,
      message: "Connected. Checked 1 folder.",
    });
    renderPanel();
    await screen.findByLabelText("IMAP host");

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    await waitFor(() => {
      expect(screen.getByText(/Connected\. Checked 1 folder\./)).toBeTruthy();
    });
    expect(mockTest).toHaveBeenCalledWith("evt-1");
  });

  it("disables controls when the event is archived", async () => {
    renderPanel(true);
    await screen.findByLabelText("IMAP host");

    expect(isDisabled(screen.getByLabelText("IMAP host"))).toBe(true);
    expect(isDisabled(screen.getByLabelText("Port"))).toBe(true);
    expect(isDisabled(screen.getByRole("switch", { name: "Bounce detection" }))).toBe(true);
    expect(isDisabled(screen.getByRole("button", { name: "Test connection" }))).toBe(true);
    expect(screen.getByText("This event is archived.")).toBeTruthy();
  });

  it("toasts save failure without leaking server detail", async () => {
    mockSave.mockRejectedValueOnce(new ApiError(500, "secret_internal"));
    const { ref } = renderPanel();
    await screen.findByLabelText("IMAP host");

    await act(async () => {
      await ref.current?.save();
    });

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(
        /Failed to save bounce detection settings/,
      );
    });
    expect(screen.queryByText("secret_internal")).toBeNull();
  });

  it("saves clear_imap_password when the password is cleared", async () => {
    mockSave.mockResolvedValueOnce(
      bounceResponse({ imap_password: { set: false, masked: null } }),
    );
    const { ref } = renderPanel();
    await screen.findByLabelText("IMAP host");

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await act(async () => {
      await ref.current?.save();
    });

    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
    expect(mockSave.mock.calls[0][1]).toMatchObject({ clear_imap_password: true });
  });

  it("reset via ref reverts unsaved edits", async () => {
    const { ref } = renderPanel();
    const hostInput = (await screen.findByLabelText("IMAP host")) as HTMLInputElement;

    fireEvent.change(hostInput, { target: { value: "imap.dirty.example.com" } });
    expect(hostInput.value).toBe("imap.dirty.example.com");

    act(() => {
      ref.current?.reset();
    });

    await waitFor(() => {
      expect((screen.getByLabelText("IMAP host") as HTMLInputElement).value).toBe(
        "imap.example.com",
      );
    });
  });

  it("shows an error notice when Test connection fails", async () => {
    mockTest.mockResolvedValueOnce({
      ok: false,
      error: "Authentication failed.",
    });
    renderPanel();
    await screen.findByLabelText("IMAP host");

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    await waitFor(() => {
      expect(screen.getByText(/Authentication failed/)).toBeTruthy();
    });
  });

  it("blocks Test connection when poll interval is dirty", async () => {
    renderPanel();
    await screen.findByLabelText("IMAP host");

    fireEvent.click(screen.getByRole("button", { name: /^Check every,/ }));
    fireEvent.click(screen.getByRole("button", { name: "15 minutes" }));

    await waitFor(() => {
      expect(isDisabled(screen.getByRole("button", { name: "Test connection" }))).toBe(true);
    });
    expect(mockTest).not.toHaveBeenCalled();
  });

  it("toasts success after save", async () => {
    mockSave.mockResolvedValueOnce(bounceResponse());
    const { ref } = renderPanel();
    await screen.findByLabelText("IMAP host");

    fireEvent.change(screen.getByLabelText("Folders to check"), {
      target: { value: "INBOX, Spam" },
    });
    await act(async () => {
      await ref.current?.save();
    });

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Bounce detection settings saved/);
    });
  });

  it("blocks Test connection when bounce detection is not configured", async () => {
    mockFetch.mockResolvedValueOnce(bounceResponse({ configured: false, enabled: false }));
    renderPanel();
    await screen.findByLabelText("IMAP host");

    expect(isDisabled(screen.getByRole("button", { name: "Test connection" }))).toBe(true);
    expect(screen.getByText("Save your bounce detection settings first.")).toBeTruthy();
  });

  it("shows unavailable SMTP reuse hint when smtp_reuse_available is false", async () => {
    mockFetch.mockResolvedValueOnce(
      bounceResponse({ smtp_reuse_available: false, reuse_smtp_credentials: false }),
    );
    renderPanel();
    await screen.findByLabelText("IMAP host");

    expect(screen.getByText(/Available when this event's mail transport is SMTP/)).toBeTruthy();
    expect(isDisabled(screen.getByRole("switch", { name: "Use SMTP username and password" }))).toBe(
      true,
    );
  });

  it("shows an error notice when Test connection throws", async () => {
    mockTest.mockRejectedValueOnce(new Error("network down"));
    renderPanel();
    await screen.findByLabelText("IMAP host");

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    expect(await screen.findByText(/Could not test the IMAP connection/)).toBeTruthy();
  });

  it("saves with SMTP reuse when the switch is on and SMTP reuse is available", async () => {
    mockFetch.mockResolvedValueOnce(
      bounceResponse({
        smtp_reuse_available: true,
        reuse_smtp_credentials: false,
      }),
    );
    mockSave.mockResolvedValueOnce(
      bounceResponse({
        smtp_reuse_available: true,
        reuse_smtp_credentials: true,
        imap_username: null,
        imap_password: { set: true, masked: "••••", from_smtp: true },
      }),
    );
    const { ref } = renderPanel();
    await screen.findByLabelText("IMAP host");

    fireEvent.click(screen.getByRole("switch", { name: "Use SMTP username and password" }));
    await act(async () => {
      await ref.current?.save();
    });

    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
    expect(mockSave.mock.calls[0][1]).toMatchObject({ reuse_smtp_credentials: true });
    expect(mockSave.mock.calls[0][1]).not.toHaveProperty("imap_password");
  });

  it("refresh() re-fetches settings so smtp_reuse_available updates", async () => {
    mockFetch
      .mockResolvedValueOnce(bounceResponse({ smtp_reuse_available: false }))
      .mockResolvedValueOnce(bounceResponse({ smtp_reuse_available: true }));
    const { ref } = renderPanel();
    await screen.findByLabelText("IMAP host");
    expect(isDisabled(screen.getByRole("switch", { name: "Use SMTP username and password" }))).toBe(
      true,
    );

    await act(async () => {
      ref.current?.refresh();
    });

    await waitFor(() =>
      expect(isDisabled(screen.getByRole("switch", { name: "Use SMTP username and password" }))).toBe(
        false,
      ),
    );
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("shows Waiting for first automatic check when enabled and lastRun is null", async () => {
    mockFetch.mockResolvedValueOnce(bounceResponse({ enabled: true, lastRun: null }));
    renderPanel();
    expect(await screen.findByText("Waiting for first automatic check")).toBeTruthy();
  });

  it("shows Off when bounce detection is disabled and lastRun is null", async () => {
    mockFetch.mockResolvedValueOnce(bounceResponse({ enabled: false, lastRun: null }));
    renderPanel();
    expect(
      await screen.findByText(
        /Turn bounce detection on and save\. Automatic checks will appear here/,
      ),
    ).toBeTruthy();
  });

  it("shows Off when saved enabled is false even if the draft toggle is on", async () => {
    mockFetch.mockResolvedValueOnce(bounceResponse({ enabled: false, lastRun: null }));
    renderPanel();
    const toggle = await screen.findByRole("switch", { name: "Bounce detection" });
    expect((toggle as HTMLInputElement).checked).toBe(false);
    fireEvent.click(toggle);
    expect(
      screen.getByText(/Turn bounce detection on and save\. Automatic checks will appear here/),
    ).toBeTruthy();
    expect(screen.queryByText("Waiting for first automatic check")).toBeNull();
  });

  it("shows last automatic check OK status and counts", async () => {
    mockFetch.mockResolvedValueOnce(
      bounceResponse({
        lastRun: {
          at: "2026-08-06T10:00:00.000Z",
          ok: true,
          messagesSeen: 3,
          bouncesApplied: 1,
          softBouncesLogged: 0,
          unparsed: 0,
          noMatchingDelivery: 0,
          errors: 0,
          connectFailed: false,
        },
      }),
    );
    renderPanel();
    expect(await screen.findByText(/^OK ·/)).toBeTruthy();
    expect(screen.getByText(/3 seen/)).toBeTruthy();
    expect(screen.getByText(/1 bounced/)).toBeTruthy();
  });

  it("shows the time of the last check and of each recent check on the event's clock", async () => {
    setPreferredLocale("en-GB");
    try {
      const run = (at: string, messagesSeen: number) => ({
        at,
        ok: true,
        messagesSeen,
        bouncesApplied: 0,
        softBouncesLogged: 0,
        unparsed: 0,
        noMatchingDelivery: 0,
        errors: 0,
        connectFailed: false,
      });
      const newer = run("2026-08-06T11:30:00.000Z", 2);
      const older = run("2026-08-06T10:00:00.000Z", 1);
      mockFetch.mockResolvedValueOnce(bounceResponse({ enabled: true, lastRun: newer, recentRuns: [newer, older] }));
      renderPanel();

      // The event is in Warsaw: 11:30 UTC is 13:30 there in August.
      expect(await screen.findByText("OK · 06 Aug 2026, 13:30 UTC+2")).toBeTruthy();
      expect(document.querySelector(".event-bounce-ingest__recent-run-meta")?.textContent).toBe(
        "06 Aug 2026, 12:00 UTC+2 · 1 seen · 0 bounced · 0 errors",
      );
    } finally {
      setPreferredLocale(null);
    }
  });

  it("shows Failed when lastRun.ok is false", async () => {
    mockFetch.mockResolvedValueOnce(
      bounceResponse({
        lastRun: {
          at: "2026-08-06T10:00:00.000Z",
          ok: false,
          messagesSeen: 0,
          bouncesApplied: 0,
          softBouncesLogged: 0,
          unparsed: 0,
          noMatchingDelivery: 0,
          errors: 1,
          connectFailed: true,
        },
      }),
    );
    renderPanel();
    expect(await screen.findByText(/^Failed ·/)).toBeTruthy();
    expect(screen.getByText(/connect failed/)).toBeTruthy();
    expect(document.querySelector(".org-mail-summary--failed")).toBeTruthy();
    expect(document.querySelector(".ti-alert-circle")).toBeTruthy();
  });

  it("renders lastRun when recentRuns is omitted from the API payload", async () => {
    mockFetch.mockResolvedValueOnce(
      bounceResponse({
        lastRun: {
          at: "2026-08-06T10:00:00.000Z",
          ok: true,
          messagesSeen: 4,
          bouncesApplied: 0,
          softBouncesLogged: 0,
          unparsed: 0,
          noMatchingDelivery: 0,
          errors: 0,
          connectFailed: false,
        },
        recentRuns: undefined,
      }),
    );
    renderPanel();
    expect(await screen.findByText(/^OK ·/)).toBeTruthy();
    expect(document.querySelector(".org-mail-summary--configured")).toBeTruthy();
    expect(document.querySelector(".ti-circle-check")).toBeTruthy();
    expect(screen.queryByText("Recent checks")).toBeNull();
  });

  it("shows Run check now and updates lastRun after a manual run", async () => {
    mockFetch.mockResolvedValueOnce(bounceResponse({ enabled: true, lastRun: null }));
    mockRun.mockResolvedValueOnce({
      ok: true,
      message: "Check finished. 2 seen, 1 bounced.",
      lastRun: {
        at: "2026-08-06T11:00:00.000Z",
        ok: true,
        messagesSeen: 2,
        bouncesApplied: 1,
        softBouncesLogged: 0,
        unparsed: 0,
        noMatchingDelivery: 0,
        errors: 0,
        connectFailed: false,
      },
    });
    renderPanel();
    const runButton = await screen.findByRole("button", { name: "Run check now" });
    expect(isDisabled(runButton)).toBe(false);
    fireEvent.click(runButton);
    await waitFor(() => {
      expect(mockRun).toHaveBeenCalledWith("evt-1");
    });
    expect(await screen.findByText(/^OK ·/)).toBeTruthy();
    expect(document.querySelector(".org-mail-summary")?.textContent).toMatch(/2 seen/);
  });

  it("disables Run check now when bounce detection is off", async () => {
    mockFetch.mockResolvedValueOnce(bounceResponse({ enabled: false, lastRun: null }));
    renderPanel();
    const runButton = await screen.findByRole("button", { name: "Run check now" });
    expect(isDisabled(runButton)).toBe(true);
  });

  it("toggles bounce detection On/Off and edits the IMAP username", async () => {
    renderPanel();
    await screen.findByLabelText("IMAP host");

    const toggle = screen.getByRole("switch", { name: "Bounce detection" }) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    fireEvent.click(toggle);
    expect(toggle.checked).toBe(false);

    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "bounce-edited@example.com" },
    });
    expect((screen.getByLabelText("Username") as HTMLInputElement).value).toBe(
      "bounce-edited@example.com",
    );
  });

  it("cancels an in-progress password replace without saving", async () => {
    renderPanel();
    await screen.findByLabelText("IMAP host");

    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(screen.getByPlaceholderText("New value")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByPlaceholderText("New value")).toBeNull();
    expect(mockSave).not.toHaveBeenCalled();
  });

  it("toasts an error when Run check now returns ok:false", async () => {
    mockFetch.mockResolvedValueOnce(bounceResponse({ enabled: true, lastRun: null }));
    mockRun.mockResolvedValueOnce({
      ok: false,
      message: "Could not connect to the mailbox.",
      lastRun: {
        at: "2026-08-06T11:00:00.000Z",
        ok: false,
        messagesSeen: 0,
        bouncesApplied: 0,
        softBouncesLogged: 0,
        unparsed: 0,
        noMatchingDelivery: 0,
        errors: 1,
        connectFailed: true,
      },
      recentRuns: [],
    });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Run check now" }));
    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Could not connect/);
    });
    expect(await screen.findByText(/^Failed ·/)).toBeTruthy();
  });

  it("toasts an error when Run check now throws", async () => {
    mockFetch.mockResolvedValueOnce(bounceResponse({ enabled: true, lastRun: null }));
    mockRun.mockRejectedValueOnce(new ApiError(500, "secret_internal"));
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Run check now" }));
    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Could not run bounce check/);
    });
    expect(screen.queryByText("secret_internal")).toBeNull();
  });

  it("updates recentRuns from a successful Run check now response", async () => {
    const older = {
      at: "2026-08-06T10:00:00.000Z",
      ok: true,
      messagesSeen: 1,
      bouncesApplied: 0,
      softBouncesLogged: 0,
      unparsed: 0,
      noMatchingDelivery: 0,
      errors: 0,
      connectFailed: false,
    };
    mockFetch.mockResolvedValueOnce(
      bounceResponse({ enabled: true, lastRun: older, recentRuns: [older] }),
    );
    const newer = {
      at: "2026-08-06T11:00:00.000Z",
      ok: true,
      messagesSeen: 2,
      bouncesApplied: 1,
      softBouncesLogged: 0,
      unparsed: 0,
      noMatchingDelivery: 0,
      errors: 0,
      connectFailed: false,
    };
    mockRun.mockResolvedValueOnce({
      ok: true,
      message: "Check finished. 2 seen, 1 bounced.",
      lastRun: newer,
      recentRuns: [newer, older],
    });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Run check now" }));
    expect(await screen.findByText("Recent checks")).toBeTruthy();
    expect(document.querySelector(".event-bounce-ingest__recent-runs")?.textContent).toMatch(
      /1 seen/,
    );
    expect(document.querySelector(".event-bounce-ingest__recent-runs")?.textContent).not.toMatch(
      /2 seen/,
    );
  });

  it("applies null IMAP defaults from the API and falls back Check every", async () => {
    mockFetch.mockResolvedValueOnce(
      bounceResponse({
        imap_host: null,
        imap_port: null,
        imap_username: null,
        folders: [],
        poll_interval_minutes: 0,
        configured: false,
        enabled: false,
      }),
    );
    renderPanel();
    expect((await screen.findByLabelText("IMAP host") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Port") as HTMLInputElement).value).toBe("993");
    expect(screen.getByRole("button", { name: "Check every, 5 minutes" })).toBeTruthy();
  });

  it("shows Recent checks when more than one run is returned", async () => {
    const runs = [
      {
        at: "2026-08-06T11:00:00.000Z",
        ok: true,
        messagesSeen: 1,
        bouncesApplied: 0,
        softBouncesLogged: 0,
        unparsed: 0,
        noMatchingDelivery: 0,
        errors: 0,
        connectFailed: false,
      },
      {
        at: "2026-08-06T10:00:00.000Z",
        ok: false,
        messagesSeen: 0,
        bouncesApplied: 0,
        softBouncesLogged: 0,
        unparsed: 0,
        noMatchingDelivery: 0,
        errors: 1,
        connectFailed: true,
      },
    ];
    mockFetch.mockResolvedValueOnce(
      bounceResponse({
        lastRun: runs[0],
        recentRuns: runs,
      }),
    );
    renderPanel();
    expect(await screen.findByText("Recent checks")).toBeTruthy();
    expect(screen.getAllByText("Failed").length).toBeGreaterThanOrEqual(1);
    expect(document.querySelector(".event-bounce-ingest__recent-runs-scroll")).toBeTruthy();
    expect(
      document.querySelector(
        ".event-bounce-ingest__recent-runs .event-bounce-ingest__recent-run-icon--failed .ti-alert-circle",
      ),
    ).toBeTruthy();
    // Latest run is only in the summary card, not duplicated in the history list.
    expect(document.querySelector(".event-bounce-ingest__recent-runs")?.textContent).not.toMatch(
      /1 seen/,
    );
  });

  it("hides Recent checks when only one run is returned", async () => {
    const run = {
      at: "2026-08-06T11:00:00.000Z",
      ok: true,
      messagesSeen: 1,
      bouncesApplied: 0,
      softBouncesLogged: 0,
      unparsed: 0,
      noMatchingDelivery: 0,
      errors: 0,
      connectFailed: false,
    };
    mockFetch.mockResolvedValueOnce(
      bounceResponse({
        lastRun: run,
        recentRuns: [run],
      }),
    );
    renderPanel();
    expect(await screen.findByText(/1 seen/)).toBeTruthy();
    expect(screen.queryByText("Recent checks")).toBeNull();
  });
});

describe("EventBounceIngestPanel load Retry", () => {
  const FAILED = /Could not load bounce detection settings/;

  it("keeps the error and a busy Retry on screen, with the focus on it, until the retry has answered", async () => {
    let answer: (value: EventBounceIngestSettingsResponse) => void = () => {};
    mockFetch.mockRejectedValueOnce(new Error("network"));
    mockFetch.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    renderPanel();
    await screen.findByText(FAILED);
    const retry = screen.getByRole("button", { name: "Retry" }) as HTMLButtonElement;
    retry.focus();

    fireEvent.click(retry);
    await act(async () => {});

    // The same button, still there and focused: not switched off, and the error is not replaced by "Loading…".
    expect(screen.getByRole("button", { name: "Retry" })).toBe(retry);
    expect(retry.disabled).toBe(false);
    expect(retry.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(retry);
    expect(screen.getByText(FAILED)).toBeTruthy();
    fireEvent.click(retry);
    expect(mockFetch).toHaveBeenCalledTimes(2);

    await act(async () => answer(bounceResponse()));
    expect(await screen.findByLabelText("IMAP host")).toBeTruthy();
    expect(screen.queryByText(FAILED)).toBeNull();
  });

  it("says the failure again, in the same alert and without replacing the button, when the retry fails too", async () => {
    mockFetch.mockRejectedValueOnce(new Error("network"));
    mockFetch.mockRejectedValueOnce(new Error("still down"));
    renderPanel();
    await screen.findByText(FAILED);
    const retry = screen.getByRole("button", { name: "Retry" });
    const alert = screen.getByRole("alert");
    const before = screen.getByText(FAILED);

    fireEvent.click(retry);
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(retry.getAttribute("aria-busy")).toBeNull(), { timeout: 2000 });

    expect(screen.getByText(FAILED)).not.toBe(before);
    expect(screen.getByRole("alert")).toBe(alert);
    expect(screen.getByRole("button", { name: "Retry" })).toBe(retry);
  });

  it("does not show the Retry as busy for the first load that produced the error", async () => {
    mockFetch.mockRejectedValueOnce(new Error("network"));
    renderPanel();
    await screen.findByText(FAILED);
    expect(screen.getByRole("button", { name: "Retry" }).hasAttribute("aria-busy")).toBe(false);
  });
});

describePanelLoading({
  label: "Loading bounce detection",
  errorTitle: "Could not load bounce detection",
  render: () => renderPanel(),
  hang: () => {
    mockFetch.mockImplementation(hangUntilAborted as never);
  },
});

describe("EventBounceIngestPanel on the loading standard", () => {
  it("keeps the form on screen, with what was typed, while a refresh after the mail transport was saved runs", async () => {
    const { ref } = renderPanel();
    const host = (await screen.findByLabelText("IMAP host")) as HTMLInputElement;
    fireEvent.change(host, { target: { value: "imap.other.example.com" } });

    const refresh = deferred<EventBounceIngestSettingsResponse>();
    mockFetch.mockReturnValueOnce(refresh.promise);
    act(() => ref.current?.refresh());

    expect(screen.queryByLabelText("Loading bounce detection")).toBeNull();
    expect(screen.getByLabelText("IMAP host")).toBe(host);
    expect(host.value).toBe("imap.other.example.com");
    await act(async () => refresh.resolve(bounceResponse({ smtp_reuse_available: true })));
  });

  it("keeps what is being edited when the refresh answers, and takes the server's facts (SMTP reuse) from it", async () => {
    const { ref } = renderPanel();
    const host = (await screen.findByLabelText("IMAP host")) as HTMLInputElement;
    fireEvent.change(host, { target: { value: "imap.other.example.com" } });
    expect(screen.getByRole("switch", { name: "Use SMTP username and password" }).hasAttribute("disabled")).toBe(true);

    mockFetch.mockResolvedValueOnce(bounceResponse({ imap_host: "imap.server.example.com", smtp_reuse_available: true }));
    await act(async () => {
      ref.current?.refresh();
    });

    expect((screen.getByLabelText("IMAP host") as HTMLInputElement).value).toBe("imap.other.example.com");
    expect(screen.getByRole("switch", { name: "Use SMTP username and password" }).hasAttribute("disabled")).toBe(false);
  });

  it("takes the server's values from a refresh when nothing was edited", async () => {
    const { ref } = renderPanel();
    await screen.findByLabelText("IMAP host");

    mockFetch.mockResolvedValueOnce(bounceResponse({ imap_host: "imap.server.example.com" }));
    await act(async () => {
      ref.current?.refresh();
    });
    expect((screen.getByLabelText("IMAP host") as HTMLInputElement).value).toBe("imap.server.example.com");
  });

  it("keeps the loaded form, with a warning toast, when a refresh fails, instead of replacing it with the error", async () => {
    const { ref } = renderPanel();
    const host = (await screen.findByLabelText("IMAP host")) as HTMLInputElement;
    fireEvent.change(host, { target: { value: "imap.other.example.com" } });

    mockFetch.mockRejectedValueOnce(new Error("network down"));
    await act(async () => {
      ref.current?.refresh();
    });

    expect(screen.getByLabelText("IMAP host")).toBe(host);
    expect(host.value).toBe("imap.other.example.com");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.getByTestId("at-toast").textContent).toMatch(/Could not refresh the bounce detection settings/);
  });

  it("drops the first read when a refresh starts before it has answered: the form takes the refresh's snapshot, and the older answer never replaces it", async () => {
    const first = deferred<EventBounceIngestSettingsResponse>();
    const second = deferred<EventBounceIngestSettingsResponse>();
    mockFetch.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { ref } = renderPanel();
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));

    act(() => ref.current?.refresh());
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls[0]![1]?.aborted).toBe(true);
    expect(mockFetch.mock.calls[1]![1]?.aborted).toBe(false);

    await act(async () => second.resolve(bounceResponse({ imap_host: "imap.new.example.com" })));
    expect(((await screen.findByLabelText("IMAP host")) as HTMLInputElement).value).toBe("imap.new.example.com");
    await act(async () => first.resolve(bounceResponse({ imap_host: "imap.old.example.com" })));
    expect((screen.getByLabelText("IMAP host") as HTMLInputElement).value).toBe("imap.new.example.com");
  });

  it("keeps waiting for the refresh when the first read it superseded answers before it, instead of showing the older snapshot", async () => {
    const first = deferred<EventBounceIngestSettingsResponse>();
    const second = deferred<EventBounceIngestSettingsResponse>();
    mockFetch.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { ref } = renderPanel();
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    act(() => ref.current?.refresh());

    await act(async () => first.resolve(bounceResponse({ imap_host: "imap.old.example.com" })));
    expect(screen.queryByLabelText("IMAP host")).toBeNull();

    await act(async () => second.resolve(bounceResponse({ imap_host: "imap.new.example.com" })));
    expect(((await screen.findByLabelText("IMAP host")) as HTMLInputElement).value).toBe("imap.new.example.com");
  });

  it("does not replace a refreshed form with the error of the first read, which would have timed out after it", async () => {
    mockFetch.mockImplementationOnce(hangUntilAborted as never).mockResolvedValueOnce(bounceResponse({ imap_host: "imap.new.example.com" }));
    vi.useFakeTimers();
    try {
      const { ref } = renderPanel();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      act(() => ref.current?.refresh());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect((screen.getByLabelText("IMAP host") as HTMLInputElement).value).toBe("imap.new.example.com");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(31_000);
      });
      expect((screen.getByLabelText("IMAP host") as HTMLInputElement).value).toBe("imap.new.example.com");
      expect(screen.queryByText("Could not load bounce detection")).toBeNull();
      expect(screen.queryByTestId("at-toast")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not replace a refreshed form with the error of a first read that fails after it", async () => {
    const first = deferred<EventBounceIngestSettingsResponse>();
    mockFetch.mockReturnValueOnce(first.promise).mockResolvedValueOnce(bounceResponse({ imap_host: "imap.new.example.com" }));
    const { ref } = renderPanel();
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    await act(async () => {
      ref.current?.refresh();
    });
    expect(((await screen.findByLabelText("IMAP host")) as HTMLInputElement).value).toBe("imap.new.example.com");

    await act(async () => first.reject(new ApiError(500, "secret_internal")));
    expect((screen.getByLabelText("IMAP host") as HTMLInputElement).value).toBe("imap.new.example.com");
    expect(screen.queryByText("Could not load bounce detection")).toBeNull();
    expect(screen.queryByTestId("at-toast")).toBeNull();
  });

  it("keeps the newest of two refreshes that overlap, whichever answers last", async () => {
    const { ref } = renderPanel();
    await screen.findByLabelText("IMAP host");
    const older = deferred<EventBounceIngestSettingsResponse>();
    const newer = deferred<EventBounceIngestSettingsResponse>();
    mockFetch.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    act(() => ref.current?.refresh());
    act(() => ref.current?.refresh());

    await act(async () => newer.resolve(bounceResponse({ imap_host: "imap.newer.example.com" })));
    expect((screen.getByLabelText("IMAP host") as HTMLInputElement).value).toBe("imap.newer.example.com");
    await act(async () => older.resolve(bounceResponse({ imap_host: "imap.older.example.com" })));
    expect((screen.getByLabelText("IMAP host") as HTMLInputElement).value).toBe("imap.newer.example.com");
  });

  it("does not let a refresh that started before a save returned replace what the save returned", async () => {
    const { ref } = renderPanel();
    const host = (await screen.findByLabelText("IMAP host")) as HTMLInputElement;
    fireEvent.change(host, { target: { value: "imap.saved.example.com" } });
    const refresh = deferred<EventBounceIngestSettingsResponse>();
    mockFetch.mockReturnValueOnce(refresh.promise);
    act(() => ref.current?.refresh());
    mockSave.mockResolvedValueOnce(bounceResponse({ imap_host: "imap.saved.example.com" }));
    await act(async () => {
      await ref.current?.save();
    });
    expect(host.value).toBe("imap.saved.example.com");

    await act(async () => refresh.resolve(bounceResponse({ imap_host: "imap.example.com", smtp_reuse_available: true })));
    expect(host.value).toBe("imap.saved.example.com");
    expect(screen.getByRole("switch", { name: "Use SMTP username and password" }).hasAttribute("disabled")).toBe(true);
  });

  it("stops a refresh that is on its way when the panel is left, so it can neither toast nor change anything afterwards", async () => {
    const ref = createRef<EventBounceIngestPanelHandle>();
    const panel = (show: boolean) => (show ? <EventBounceIngestPanel ref={ref} eventId="evt-1" isArchived={false} /> : null);
    const { rerender } = render(panel(true), { wrapper: ToastProvider });
    await screen.findByLabelText("IMAP host");
    const refresh = deferred<EventBounceIngestSettingsResponse>();
    mockFetch.mockReturnValueOnce(refresh.promise);
    act(() => ref.current?.refresh());
    const signal = mockFetch.mock.calls[1]![1]!;
    expect(signal.aborted).toBe(false);

    rerender(panel(false));
    expect(signal.aborted).toBe(true);
    await act(async () => refresh.reject(new Error("network down")));
    expect(screen.queryByTestId("at-toast")).toBeNull();
  });

  it("shows Test connection busy as 'Testing…' while it probes, keeps its focus and ignores a second click", async () => {
    const probe = deferred<{ ok: boolean; message: string }>();
    mockTest.mockReturnValue(probe.promise);
    renderPanel();
    await screen.findByLabelText("IMAP host");
    const test = screen.getByRole("button", { name: "Test connection" });
    test.focus();

    fireEvent.click(test);
    const busy = await waitFor(() => { const b = screen.getAllByRole("button", { name: "Test connection" }).find((x) => x.getAttribute("aria-busy") === "true"); if (!b) throw new Error("not busy"); return b; });
    expect(busy).toBe(test);
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect(busy.hasAttribute("disabled")).toBe(false);
    expect(document.activeElement).toBe(busy);
    fireEvent.click(busy);
    expect(mockTest).toHaveBeenCalledTimes(1);

    await act(async () => probe.resolve({ ok: true, message: "Connected." }));
    expect(screen.getByRole("button", { name: "Test connection" }).getAttribute("aria-busy")).toBeNull();
  });

  it("shows Run check now busy, with its label unchanged and no hand-made spin class, and ignores a second click", async () => {
    const run = deferred<Awaited<ReturnType<typeof runEventBounceIngestCheck>>>();
    mockRun.mockReturnValue(run.promise);
    renderPanel();
    const button = await screen.findByRole("button", { name: "Run check now" });
    button.focus();

    fireEvent.click(button);
    await waitFor(() => expect(button.getAttribute("aria-busy")).toBe("true"));
    expect(isOff(button)).toBe(true);
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(document.activeElement).toBe(button);
    expect(document.querySelector(".at-spin")).toBeNull();
    fireEvent.click(button);
    expect(mockRun).toHaveBeenCalledTimes(1);

    await act(async () =>
      run.resolve({ ok: true, message: "Check finished.", lastRun: null, recentRuns: [] } as never),
    );
    expect(screen.getByRole("button", { name: "Run check now" }).getAttribute("aria-busy")).toBeNull();
  });
});
