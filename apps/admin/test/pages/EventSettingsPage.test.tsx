// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RouterProvider } from "react-router/dom";
import { createMemoryRouter, MemoryRouter, Outlet, Route, Routes } from "react-router";
import { resolveAppleMapsUrl, resolveGoogleMapsUrl } from "@admitto/location";
import { EventSettingsPage } from "../../src/pages/EventSettingsPage.js";
import {
  advanceTimers,
  deferred,
  hangUntilAborted,
  isOff,
  makeOrgAdminAssignment,
  makeSuperadminAssignment,
  mockMatchMedia,
  renderWithToast,
} from "../test-utils.js";
import type { RoleAssignment, TicketTypeDto } from "../../src/api/types.js";
import { legalAnswer, settings as registrationSettingsFixture } from "../registration/accessData.js";

const superadminAssignments: RoleAssignment[] = [
  makeSuperadminAssignment(),
];
const orgAdminAssignments: RoleAssignment[] = [
  makeOrgAdminAssignment(),
];
let mockAssignments: RoleAssignment[] = superadminAssignments;
let mockBlocker: {
  state: "unblocked" | "blocked";
  proceed: () => void;
  reset: () => void;
} = { state: "unblocked", proceed: vi.fn(), reset: vi.fn() };

vi.mock("../../src/auth/AuthProvider.js", () => ({
  useAuth: () => ({ assignments: mockAssignments }),
}));

vi.mock("../../src/connection/ConnectionStateProvider.js", () => ({
  useConnectionState: () => ({ reportApiError: vi.fn() }),
}));

vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router")>();
  return {
    ...actual,
    useBlocker: () => mockBlocker,
  };
});

vi.mock("../../src/api/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/api/client.js")>();
  return {
    ...actual,
    fetchEventSettings: vi.fn(),
    patchEvent: vi.fn(),
    archiveEvent: vi.fn(),
    unarchiveEvent: vi.fn(),
    exportEventPii: vi.fn(),
    uploadEventBrandingFile: vi.fn(),
    deleteEvent: vi.fn(),
    revokeAllCheckIns: vi.fn(),
    revokeAllItemsIssued: vi.fn(),
    fetchEventImageAssets: vi.fn(),
    createEventImageAsset: vi.fn(),
    deleteEventImageAsset: vi.fn(),
    fetchTicketTypes: vi.fn().mockResolvedValue([]),
    updateTicketType: vi.fn(),
    fetchEventMailSettings: vi.fn(),
    fetchEventBounceIngestSettings: vi.fn(),
    saveEventBounceIngestSettings: vi.fn(),
    fetchEventLocation: vi.fn(),
    fetchMapTileConfig: vi.fn(),
    saveEventLocation: vi.fn(),
    searchGeocoding: vi.fn(),
    reverseGeocoding: vi.fn(),
    fetchTimezoneForCoordinates: vi.fn(),
    testWalletConnection: vi.fn(),
    fetchWalletPushHistory: vi.fn(),
    fetchOpsConfig: vi.fn(),
    updateOpsConfig: vi.fn(),
    fetchEventItems: vi.fn(),
    fetchRegistrationSettings: vi.fn(),
    fetchRegistrationReturnAddresses: vi.fn(),
    fetchLegalDocuments: vi.fn(),
    saveCustomDomain: vi.fn(),
  };
});

vi.mock("../../src/settings/MapPicker.js", () => ({
  MapPicker: () => <div data-testid="map-picker" />,
}));

vi.mock("../../src/components/crop/CropImageModal.js", () => ({
  CropImageModal: ({
    open,
    onApply,
    onCancel,
  }: {
    open: boolean;
    onApply: (
      blob: Blob,
      meta: { crop: { unit: "%"; x: number; y: number; width: number; height: number }; zoom: number },
    ) => void | Promise<void>;
    onCancel: () => void;
  }) =>
    open ? (
      <div role="dialog" aria-label="Adjust image">
        <button
          type="button"
          onClick={() =>
            void onApply(new Blob(["x"], { type: "image/png" }), {
              crop: { unit: "%", x: 4, y: 4, width: 92, height: 92 },
              zoom: 1.25,
            })
          }
        >
          Apply changes
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    ) : null,
}));

import {
  archiveEvent,
  deleteEvent,
  exportEventPii,
  fetchEventImageAssets,
  fetchEventMailSettings,
  fetchEventBounceIngestSettings,
  saveEventBounceIngestSettings,
  fetchEventLocation,
  fetchEventSettings,
  fetchRegistrationSettings,
  fetchRegistrationReturnAddresses,
  fetchLegalDocuments,
  saveCustomDomain,
  fetchTicketTypes,
  fetchMapTileConfig,
  fetchTimezoneForCoordinates,
  patchEvent,
  revokeAllCheckIns,
  revokeAllItemsIssued,
  reverseGeocoding,
  saveEventLocation,
  searchGeocoding,
  testWalletConnection,
  unarchiveEvent,
  updateTicketType,
  uploadEventBrandingFile,
  fetchWalletPushHistory,
  fetchOpsConfig,
  updateOpsConfig,
  fetchEventItems,
} from "../../src/api/client.js";
import type {
  EventBounceIngestSettingsResponse,
  EventLocationDto,
  EventMailSettingsResponse,
  MailSettingsFieldsDto,
  MapTileConfigDto,
  OpsConfigDto,
} from "../../src/api/types.js";
import { ARCHIVED_ACTION_TOOLTIP } from "../../src/components/ArchivedGuard.js";
import { formatEventDateTime, formatUtcDateTime } from "../../src/utils/event-dates.js";

const activeEvent = {
  id: "evt-1",
  title: "Summit",
  slug: "summit",
  date: "2026-06-01",
  timezone: "Europe/Warsaw",
  capacity: 100,
  status: "active" as const,
  archived_at: null as string | null,
  created_at: "2026-01-15T00:00:00.000Z",
  is_deletable: false,
  deletion_blockers: ["attendees"] as string[],
  admitted_count: 0,
  issued_items_count: 0,
  exportable_attendee_count: 3,
  installed_wallet_pass_count: 0,
  issued_wallet_pass_count: 0,
  installed_wallet_pass_count_by_platform: { apple: 0, google: 0, samsung: 0 },
  wallet_passes_managed_at_provider_count: 0,
  organization_name: "Org",
  active_items: [] as Array<{ id: string; name: string; enabled: boolean }>,
  logo_url: null,
  logo_original_url: null,
  logo_crop: null,
  header_image_url: null,
  resolved_logo_url: null,
  resolved_header_image_url: null,
  wallet_enabled: false,
  wallet_template_id: null as string | null,
  wallet_api_key: { configured: false },
  wallet_apple_enabled: false,
  wallet_google_enabled: false,
  wallet_samsung_enabled: false,
  wallet_field_mapping: null as Record<string, string> | null,
  wallet_expiration_mode: "none",
};

const archivedEvent = {
  ...activeEvent,
  id: "evt-2",
  status: "archived" as const,
  archived_at: "2026-01-01T00:00:00.000Z",
  capacity: null,
};

const emptyLocation: EventLocationDto = {
  venue_name: null,
  formatted_address: null,
  latitude: null,
  longitude: null,
  map_zoom: 15,
  directions_text: null,
  accessibility_text: null,
  geocoding_provider: null,
  geocoded_at: null,
  address_components: null,
  google_maps_url_override: null,
  apple_maps_url_override: null,
};

const mapTileConfig: MapTileConfigDto = {
  enabled: true,
  tile_url: "https://tile.example/{z}/{x}/{y}.png",
  attribution: "© OpenStreetMap contributors",
  max_zoom: 19,
  contact_configured: true,
};

const emptyOpsConfig: OpsConfigDto = {
  require_confirm_on_scan: false,
  badge_at_entry: false,
  allow_manual_lookup: true,
  auto_advance_on_valid: true,
};

function plainField<T>(value: T) {
  return { value, source: "db" as const, locked: false };
}

function inheritedMailSettingsResponse(): EventMailSettingsResponse {
  const secret = { set: false, masked: null, source: "db" as const, locked: false };
  const fields: MailSettingsFieldsDto = {
    provider: plainField(null),
    fromAddress: plainField(null),
    fromName: plainField(null),
    replyTo: plainField(null),
    envelopeFrom: plainField(null),
    allowedFromDomain: plainField(null),
    host: plainField(null),
    port: plainField(null),
    secure: plainField(null),
    user: plainField(null),
    requireTls: plainField(null),
    tlsRejectUnauthorized: plainField(null),
    heloName: plainField(null),
    pool: plainField(null),
    maxConnections: plainField(null),
    maxMessages: plainField(null),
    rateLimitPerMinute: plainField(null),
    connectionTimeout: plainField(null),
    greetingTimeout: plainField(null),
    socketTimeout: plainField(null),
    smtpPassword: secret,
    mailbox: plainField(null),
    tenantId: plainField(null),
    clientId: plainField(null),
    saveToSentItems: plainField(null),
    graphClientSecret: secret,
    powerAutomateUrl: secret,
    powerAutomateKey: secret,
  };
  return {
    eventId: "evt-1",
    organizationId: "org-1",
    isProduction: true,
    hasEventOverride: false,
    fields,
  };
}

/** Same fixture but already saved as this event's own dedicated override, so the Mailing
 * tab's toggle opens on "Dedicated" — used to dirty the draft by switching
 * back to "Organization" without having to fill out a full SMTP/Graph form. */
function dedicatedMailSettingsResponse(): EventMailSettingsResponse {
  return { ...inheritedMailSettingsResponse(), hasEventOverride: true };
}

function emptyBounceIngestSettingsResponse(): EventBounceIngestSettingsResponse {
  return {
    eventId: "evt-1",
    organizationId: "org-1",
    configured: false,
    enabled: false,
    imap_host: null,
    imap_port: null,
    imap_username: null,
    imap_password: { set: false, masked: null },
    reuse_smtp_credentials: false,
    smtp_reuse_available: false,
    folders: ["INBOX", "Junk Email"],
    poll_interval_minutes: 5,
    lastRun: null,
    recentRuns: [],
  };
}

beforeEach(() => {
  // The ticket-type staleness tests queue one-off mock implementations. Resetting them before
  // every test prevents an unconsumed async response in a failed test from affecting the next one.
  vi.resetAllMocks();
  // ScrollFadeTabs (wrapping this page's own tab strip) scrolls its active tab into view on
  // mount/change - jsdom does not implement scrollIntoView.
  Element.prototype.scrollIntoView = vi.fn();
  // The Images tab also mounts EventImageAssetLibrary, which fetches its own list on mount.
  // Default to an empty library so tests that don't care about it never hit a real network
  // call (jsdom's `fetch` is real, not auto-mocked) or leak an unresolved promise into the
  // next test.
  vi.mocked(fetchEventImageAssets).mockResolvedValue([]);
  vi.mocked(fetchTicketTypes).mockResolvedValue([]);
  // The General tab holds the card "Address for guests", which reads the registration settings of the event.
  vi.mocked(fetchRegistrationSettings).mockResolvedValue(registrationSettingsFixture());
  vi.mocked(fetchLegalDocuments).mockResolvedValue(legalAnswer([]));
  vi.mocked(fetchEventMailSettings).mockResolvedValue(inheritedMailSettingsResponse());
  vi.mocked(fetchEventBounceIngestSettings).mockResolvedValue(emptyBounceIngestSettingsResponse());
  vi.mocked(saveEventBounceIngestSettings).mockImplementation(async (_eventId, body) => ({
    ...emptyBounceIngestSettingsResponse(),
    ...body,
    configured: Boolean(body.imap_host),
    imap_password: { set: Boolean(body.imap_password), masked: body.imap_password ? "••••" : null },
    folders: body.folders ?? ["INBOX", "Junk Email"],
    poll_interval_minutes: body.poll_interval_minutes ?? 5,
    enabled: body.enabled ?? false,
    imap_host: body.imap_host ?? null,
    imap_port: body.imap_port ?? 993,
    imap_username: body.imap_username ?? null,
    reuse_smtp_credentials: body.reuse_smtp_credentials ?? false,
  }));
  vi.mocked(fetchEventLocation).mockResolvedValue(emptyLocation);
  vi.mocked(fetchMapTileConfig).mockResolvedValue(mapTileConfig);
  vi.mocked(saveEventLocation).mockResolvedValue(emptyLocation);
  vi.mocked(searchGeocoding).mockResolvedValue({ results: [], contact_configured: true });
  vi.mocked(reverseGeocoding).mockResolvedValue({ result: null, contact_configured: true });
  vi.mocked(fetchTimezoneForCoordinates).mockResolvedValue({ timezone: null });
  vi.mocked(fetchWalletPushHistory).mockResolvedValue({ items: [], total: 0 });
  vi.mocked(fetchOpsConfig).mockResolvedValue(emptyOpsConfig);
  vi.mocked(fetchEventItems).mockResolvedValue([]);
  mockBlocker = { state: "unblocked", proceed: vi.fn(), reset: vi.fn() };
  // window.matchMedia isn't implemented by jsdom; default to desktop so any component on
  // this page relying on useIsDesktop() (elsewhere in the app, not this page's Save button)
  // gets a stable result instead of throwing.
  mockMatchMedia(true);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  mockAssignments = superadminAssignments;
});

function renderSettings(
  entry = "/admin/events/evt-1/settings",
  outletContext?: { refreshEvent?: () => Promise<void> },
) {
  function SettingsWithOutlet() {
    return (
      <Outlet context={outletContext} />
    );
  }
  renderWithToast(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/admin" element={<div>events picker</div>} />
        <Route path="/admin/events/:eventId/overview" element={<div>event overview</div>} />
        {outletContext ? (
          <Route path="/admin/events/:eventId" element={<SettingsWithOutlet />}>
            <Route path="settings" element={<EventSettingsPage />} />
          </Route>
        ) : (
          <Route path="/admin/events/:eventId/settings" element={<EventSettingsPage />} />
        )}
      </Routes>
    </MemoryRouter>,
  );
}

describe("EventSettingsPage save label", () => {
  it("uses the same Save label regardless of viewport", async () => {
    mockMatchMedia(false);
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();

    expect(await screen.findByRole("button", { name: "Save" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reset" })).toBeTruthy();
  });

  it("shows Missing event when the route has no eventId param", () => {
    renderWithToast(
      <MemoryRouter initialEntries={["/admin/events/settings"]}>
        <Routes>
          <Route path="/admin/events/settings" element={<EventSettingsPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText("Missing event.")).toBeTruthy();
  });
});

describe("EventSettingsPage subtitle", () => {
  const SUBTITLE = "Manage event details, images, and access.";

  it("shows the stable purpose subtitle while loading, before the event title is known", () => {
    vi.mocked(fetchEventSettings).mockImplementation(() => new Promise(() => {}));
    // The placeholder is drawn only once the fetch has stayed pending past its 200ms grace window
    // (avoids flashing it for a near-instant response) — fake timers must be installed before
    // render so the loading gate's setTimeout is one of ours.
    vi.useFakeTimers();
    renderSettings();
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.getByText(SUBTITLE)).toBeTruthy();
    expect(screen.getByRole("status", { name: "Loading event settings" })).toBeTruthy();
    vi.useRealTimers();
  });

  it("shows the same stable subtitle once loaded, not the event's title", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await waitFor(() => {
      expect(screen.getByLabelText("Event title")).toBeTruthy();
    });
    expect(screen.getByText(SUBTITLE)).toBeTruthy();
    expect(SUBTITLE).not.toContain(activeEvent.title);
    expect(screen.queryByText(activeEvent.title, { selector: "p" })).toBeNull();
  });
});

describe("EventSettingsPage unavailable event", () => {
  it("shows the safe unavailable state for a missing event and returns to its overview", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    vi.mocked(fetchEventSettings).mockRejectedValueOnce(new ApiError(404, "event_not_found"));

    renderSettings();

    expect(await screen.findByText("Event not found")).toBeTruthy();
    expect(
      screen.getByText("The event could not be found or you do not have access."),
    ).toBeTruthy();
    // A page that cannot be shown is announced at once, like a failed load.
    expect(screen.getByText("Event not found").closest("[role='alert']")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByText("event overview")).toBeTruthy();
  });
});

describe("EventSettingsPage navigation guard", () => {
  it("delegates both confirmation choices to the router blocker", async () => {
    const proceed = vi.fn();
    const reset = vi.fn();
    mockBlocker = { state: "blocked" as const, proceed, reset };
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();

    const dialog = await screen.findByRole("dialog", { name: "Discard unsaved changes?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    expect(reset).toHaveBeenCalledTimes(1);

    fireEvent.click(within(dialog).getByRole("button", { name: "Discard" }));
    expect(proceed).toHaveBeenCalledTimes(1);
  });
});

describe("EventSettingsPage tabs", () => {
  it("shows the General tab by default with Basic information", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await waitFor(() => {
      expect(screen.getByLabelText("Event title")).toBeTruthy();
    });
    expect(screen.getByRole("tab", { name: "General" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(screen.getByText("Basic information")).toBeTruthy();
    expect(screen.getByText("Status")).toBeTruthy();
    // The link name is internal: no field, no value, no sentence about it.
    expect(screen.queryByLabelText("Event link ID")).toBeNull();
    expect(screen.queryByDisplayValue("summit")).toBeNull();
    expect(
      screen.getByText("When the event takes place."),
    ).toBeTruthy();
    const schedule = screen.getByText("Event hours (start)").closest(".settings-event-schedule");
    expect(schedule).not.toBeNull();
    expect(screen.getByText("Event timezone").closest(".settings-event-schedule")).toBe(schedule);
    const titleInput = screen.getByLabelText("Event title") as HTMLInputElement;
    expect(titleInput.getAttribute("data-bwignore")).toBe("true");
    expect(titleInput.getAttribute("data-1p-ignore")).toBe("true");
    expect(titleInput.getAttribute("autocomplete")).toBe("off");
  });

  it("saves the event hours range through the event patch", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(patchEvent).mockResolvedValueOnce({
      event: { ...activeEvent, event_hours_start: "18:00", event_hours_end: "22:00" },
    });
    renderSettings();
    await screen.findByLabelText("Event title");

    fireEvent.change(screen.getByLabelText("Event hours (start)"), {
      target: { value: "18:00" },
    });
    fireEvent.blur(screen.getByLabelText("Event hours (start)"));
    fireEvent.change(screen.getByLabelText("Event hours (end)"), {
      target: { value: "22:00" },
    });
    fireEvent.blur(screen.getByLabelText("Event hours (end)"));
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", {
        event_hours_start: "18:00",
        event_hours_end: "22:00",
      });
    });
  });

  it("clears a previously-set event hours range to null", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      event_hours_start: "18:00",
      event_hours_end: "22:00",
    });
    vi.mocked(patchEvent).mockResolvedValueOnce({
      event: { ...activeEvent, event_hours_start: null, event_hours_end: null },
    });
    renderSettings();
    await screen.findByLabelText("Event title");

    fireEvent.change(screen.getByLabelText("Event hours (start)"), { target: { value: "" } });
    fireEvent.blur(screen.getByLabelText("Event hours (start)"));
    fireEvent.change(screen.getByLabelText("Event hours (end)"), { target: { value: "" } });
    fireEvent.blur(screen.getByLabelText("Event hours (end)"));
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", {
        event_hours_start: null,
        event_hours_end: null,
      });
    });
  });

  it("saves the Event type through the event patch", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(patchEvent).mockResolvedValueOnce({
      event: { ...activeEvent, event_type: "conference" },
    });
    renderSettings();
    await screen.findByLabelText("Event title");

    fireEvent.click(screen.getByRole("button", { name: "Event type, none selected" }));
    fireEvent.click(screen.getByRole("button", { name: "Conference" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { event_type: "conference" });
    });
  });

  it("clears the Event type back to Not set through the event patch", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, event_type: "conference" });
    vi.mocked(patchEvent).mockResolvedValueOnce({
      event: { ...activeEvent, event_type: null },
    });
    renderSettings();
    await screen.findByLabelText("Event title");

    fireEvent.click(screen.getByRole("button", { name: "Event type, Conference" }));
    fireEvent.click(screen.getByRole("button", { name: "Not set" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { event_type: null });
    });
  });

  it("deep links to Location and keeps venue guidance out of Basic information", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings("/admin/events/evt-1/settings?tab=location");

    expect(await screen.findByLabelText("Address details")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Location" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(screen.queryByRole("button", { name: "Find on map" })).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "General" }));
    await screen.findByText("Basic information");
    const basicInformationHint = screen.getByText("Basic information").closest(".at-tooltip-trigger");
    fireEvent.mouseEnter(basicInformationHint!);
    expect(screen.getByRole("tooltip").textContent).toBe(
      "Title, date, capacity, and timezone.",
    );
  });

  it("applies the suggested location timezone through the event patch", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(fetchEventLocation).mockResolvedValueOnce({
      ...emptyLocation,
      latitude: 40.7128,
      longitude: -74.006,
      venue_name: "New York Hall",
    });
    vi.mocked(fetchTimezoneForCoordinates).mockResolvedValueOnce({ timezone: "America/New_York" });
    vi.mocked(patchEvent).mockResolvedValueOnce({
      event: { ...activeEvent, timezone: "America/New_York" },
    });
    const refreshEvent = vi.fn().mockResolvedValue(undefined);
    renderSettings("/admin/events/evt-1/settings?tab=location", { refreshEvent });

    fireEvent.click(await screen.findByRole("button", { name: "Use" }));

    await waitFor(() =>
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { timezone: "America/New_York" }),
    );
    expect(await screen.findByText("Event timezone set to America/New_York.")).toBeTruthy();
    await waitFor(() => expect(refreshEvent).toHaveBeenCalled());
  });

  // Regression (CodeRabbit review): the suggested-timezone "Use" shortcut patches the event
  // directly, bypassing handleSave's own wallet-push confirm entirely - timezone is itself a
  // wallet-relevant field, so this used to silently push to every installed pass the same way a
  // regular General-tab save would, with no warning at all.
  it("confirms the suggested location timezone before applying it, when installed passes exist", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      installed_wallet_pass_count: 2,
      wallet_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
      wallet_field_mapping: { hours: "event_hours" },
    });
    vi.mocked(fetchEventLocation).mockResolvedValueOnce({
      ...emptyLocation,
      latitude: 40.7128,
      longitude: -74.006,
      venue_name: "New York Hall",
    });
    vi.mocked(fetchTimezoneForCoordinates).mockResolvedValueOnce({ timezone: "America/New_York" });
    vi.mocked(patchEvent).mockResolvedValueOnce({
      event: { ...activeEvent, timezone: "America/New_York" },
    });
    renderSettings("/admin/events/evt-1/settings?tab=location");

    fireEvent.click(await screen.findByRole("button", { name: "Use" }));
    expect(patchEvent).not.toHaveBeenCalled();

    const dialog = await screen.findByRole("dialog", {
      name: "Push this update to installed wallet passes?",
    });
    // Regression (CodeRabbit review): the callback promise EventSettingsPage hands back to
    // LocationSettingsPanel.handleApplyTimezone must stay pending while this dialog is up - it
    // used to resolve the instant the dialog opened, showing this success toast before the
    // operator had chosen anything.
    expect(screen.queryByText(/Event timezone set to/)).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "Save and push" }));

    await waitFor(() =>
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { timezone: "America/New_York" }),
    );
    expect(await screen.findByText("Event timezone set to America/New_York.")).toBeTruthy();
  });

  // Regression (CodeRabbit review): same premature-resolve bug as the test above, from the other
  // side - cancelling used to still resolve the callback promise, so
  // LocationSettingsPanel.handleApplyTimezone showed its success toast anyway even though nothing
  // was actually applied.
  it("cancelling the suggested-timezone confirm shows neither a success nor an error toast", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      installed_wallet_pass_count: 2,
      wallet_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
      wallet_field_mapping: { hours: "event_hours" },
    });
    vi.mocked(fetchEventLocation).mockResolvedValueOnce({
      ...emptyLocation,
      latitude: 40.7128,
      longitude: -74.006,
      venue_name: "New York Hall",
    });
    vi.mocked(fetchTimezoneForCoordinates).mockResolvedValueOnce({ timezone: "America/New_York" });
    renderSettings("/admin/events/evt-1/settings?tab=location");

    fireEvent.click(await screen.findByRole("button", { name: "Use" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Push this update to installed wallet passes?",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(patchEvent).not.toHaveBeenCalled();
    // The button isn't stuck in its busy state - the pending promise settled (rejected, silently
    // swallowed by handleApplyTimezone's own sentinel check) instead of hanging forever.
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Use" }).hasAttribute("disabled")).toBe(false);
    });
    expect(screen.queryByText(/Event timezone set to/)).toBeNull();
    expect(screen.queryByText(/Failed to update timezone/)).toBeNull();
  });

  // Regression (CodeRabbit review): this standalone { timezone } patch never includes any Wallet
  // tab draft, so the confirm decision must read the event's currently *persisted* wallet
  // configuration - not `form`, which was wrong on both sides (a disabled-in-the-draft-only
  // Wallet would wrongly skip confirming a push the server still sends; an enabled-in-the-draft
  // Wallet, when the persisted config is actually off, would wrongly confirm one the server
  // suppresses).
  it("confirms the suggested timezone against the event's saved wallet config, ignoring an unsaved Wallet-tab draft", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      installed_wallet_pass_count: 2,
      wallet_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
      wallet_field_mapping: { hours: "event_hours" },
    });
    vi.mocked(fetchEventLocation).mockResolvedValueOnce({
      ...emptyLocation,
      latitude: 40.7128,
      longitude: -74.006,
      venue_name: "New York Hall",
    });
    vi.mocked(fetchTimezoneForCoordinates).mockResolvedValueOnce({ timezone: "America/New_York" });
    renderSettings("/admin/events/evt-1/settings?tab=location");
    await screen.findByRole("button", { name: "Use" });

    // Draft (unsaved) disable of the master Wallet switch - not reflected in `event`, and this
    // timezone patch never sends wallet_enabled, so it has no bearing on whether the server's own
    // push actually fires. LocationSettingsPanel isn't remounted by this tab round-trip (no
    // locationCardResetKey bump), so its already-fetched suggestedTimezone/"Use" button survives.
    fireEvent.click(screen.getByRole("tab", { name: "Wallet" }));
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });
    fireEvent.click(document.getElementById("event-wallet-enabled") as HTMLInputElement);
    fireEvent.click(screen.getByRole("tab", { name: "Location" }));

    fireEvent.click(await screen.findByRole("button", { name: "Use" }));

    // Still confirms - the persisted event.wallet_enabled is still true, only the unsaved draft
    // says otherwise.
    await screen.findByRole("dialog", { name: "Push this update to installed wallet passes?" });
  });

  it("refetches the Wallet tab's location preview after a Location tab save", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, wallet_template_id: "tmpl-1" });
    vi.mocked(fetchEventLocation).mockResolvedValue(emptyLocation);
    vi.mocked(saveEventLocation).mockResolvedValueOnce({ ...emptyLocation, venue_room: "Hall B" });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");

    await waitFor(() => expect(document.getElementById("event-wallet-template-id")).toBeTruthy());
    await waitFor(() => expect(fetchEventLocation).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("tab", { name: "Location" }));
    await waitFor(() => expect(fetchEventLocation).toHaveBeenCalledTimes(2));

    fireEvent.change(await screen.findByLabelText("Venue room"), { target: { value: "Hall B" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(saveEventLocation).toHaveBeenCalledWith("evt-1", { venue_room: "Hall B" }));
    await waitFor(() => expect(fetchEventLocation).toHaveBeenCalledTimes(3));
  });

  it("shows the created date and an active hint in the Status card", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    expect(
      await screen.findByText(formatUtcDateTime(activeEvent.created_at)),
    ).toBeTruthy();
    expect(
      screen.getByText("Active events accept check-ins and allow attendee edits."),
    ).toBeTruthy();
  });

  it("shows the created date in the acting admin's timezone when known", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      created_by_timezone: "Europe/Warsaw",
    });
    renderSettings();
    expect(
      await screen.findByText(formatEventDateTime(activeEvent.created_at, "Europe/Warsaw")),
    ).toBeTruthy();
  });

  it("updates date, capacity, and timezone on the General tab", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await screen.findByLabelText("Event title");

    fireEvent.change(screen.getByLabelText(/^Date/), { target: { value: "2026-07-04" } });
    fireEvent.blur(screen.getByLabelText(/^Date/));
    await waitFor(() =>
      expect((screen.getByLabelText(/^Date/) as HTMLInputElement).value).not.toBe(""),
    );

    fireEvent.change(screen.getByLabelText("Capacity"), { target: { value: "250" } });
    expect((screen.getByLabelText("Capacity") as HTMLInputElement).value).toBe("250");

    fireEvent.click(screen.getByLabelText("Event timezone"));
    fireEvent.change(screen.getByLabelText("Search timezones"), { target: { value: "tokyo" } });
    const tokyoOption = await waitFor(() => {
      const option = screen.getAllByRole("option").find((o) => o.textContent?.includes("Asia/Tokyo"));
      if (!option) throw new Error("Tokyo option not found yet");
      return option;
    });
    fireEvent.click(tokyoOption);
    await waitFor(() => expect(screen.queryByLabelText("Search timezones")).toBeNull());
    expect(screen.getByLabelText("Event timezone").textContent).toContain("Tokyo");
  });

  it("shows an 'Archived on <date>' hint in the Status card for archived events", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(archivedEvent);
    renderSettings("/admin/events/evt-2/settings");
    expect(
      await screen.findByText(`Archived on ${formatUtcDateTime(archivedEvent.archived_at)}.`),
    ).toBeTruthy();
  });

  it("clears a set logo from the Images tab", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      logo_url: "/uploads/default/logo.png",
      logo_original_url: "/uploads/default/logo-orig.png",
      logo_crop: { unit: "%", x: 0, y: 0, width: 100, height: 100, zoom: 1 },
    });
    renderSettings();
    fireEvent.click(await screen.findByRole("tab", { name: "Images" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove event logo" }));
    expect(screen.queryByRole("button", { name: "Remove event logo" })).toBeNull();
  });

  it("switches to the Check-in behaviour tab and shows its toggles, wired to ops-config", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(fetchOpsConfig).mockResolvedValueOnce({ ...emptyOpsConfig, require_confirm_on_scan: true });
    vi.mocked(updateOpsConfig).mockResolvedValueOnce({ ...emptyOpsConfig, allow_manual_lookup: false });
    renderSettings();
    fireEvent.click(await screen.findByRole("tab", { name: "Check-in" }));

    const requireConfirm = await screen.findByRole("switch", { name: "Require confirmation on scan" });
    expect(requireConfirm).toHaveProperty("checked", true);

    fireEvent.click(screen.getByRole("switch", { name: "Allow manual lookup" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(vi.mocked(updateOpsConfig)).toHaveBeenCalledWith("evt-1", { allow_manual_lookup: false });
    });
    expect(await screen.findByText("Check-in behaviour saved.")).toBeTruthy();
  });

  it("switches to the Images tab and shows event logo + image library", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Images" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("tab", { name: "Images" }));
    expect(await screen.findByText("Event logo")).toBeTruthy();
    expect(screen.getByText("Drop logo here or click to browse")).toBeTruthy();
    expect(screen.getByText("Upload images")).toBeTruthy();
    expect(screen.getByText("Your images")).toBeTruthy();
    expect(await screen.findByText("No images yet")).toBeTruthy();
    expect(
      screen.getByText(/leave blank to use the organization's logo/),
    ).toBeTruthy();
  });

  it("shows an inline error with Retry on the Ticket types tab when the catalog fails to load, and Retry recovers (CodeRabbit review)", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(fetchTicketTypes).mockRejectedValueOnce(new Error("network down"));
    renderSettings();
    await screen.findByRole("tab", { name: "Ticket types" });
    fireEvent.click(screen.getByRole("tab", { name: "Ticket types" }));

    expect(await screen.findByText("Could not load ticket types")).toBeTruthy();

    vi.mocked(fetchTicketTypes).mockResolvedValueOnce([
      {
        id: "tt-1",
        key: "vip",
        label: "VIP",
        color: "purple",
        sort_order: 0,
        attendee_count: 0,
        created_at: "2026-01-01T00:00:00.000Z",
      },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("VIP")).toBeTruthy();
    expect(screen.queryByText("Could not load ticket types")).toBeNull();
  });

  it("never claims 'No ticket types yet' during the no-flash grace window of the very first load (Sonar/PO review)", async () => {
    // Regression test: TicketTypesCard must be gated on the raw ticketTypesLoading flag, not the
    // delayed showTicketTypesLoading flag alone — otherwise the pre-delay window (real fetch still
    // in flight, ticketTypes still its initial []) falls straight through to the confirmed-empty
    // message below. Deliberately no fake timers / advancing here: the assertion only needs the
    // real elapsed time since mount to stay under the 200ms grace window, same as production.
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(fetchTicketTypes).mockImplementationOnce(() => new Promise(() => {}));
    renderSettings();
    await screen.findByRole("tab", { name: "Ticket types" });
    fireEvent.click(screen.getByRole("tab", { name: "Ticket types" }));

    expect(
      screen.queryByText("No ticket types yet. Add at least one before sending tickets."),
    ).toBeNull();
  });

  it("shows the image asset library for a non-superadmin org admin", async () => {
    mockAssignments = orgAdminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Images" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("tab", { name: "Images" }));
    expect(await screen.findByText("Event logo")).toBeTruthy();
    expect(screen.getByText("Drop logo here or click to browse")).toBeTruthy();
    expect(screen.getByText("Upload images")).toBeTruthy();
    expect(screen.queryByText("Superadmin only")).toBeNull();
    await waitFor(() => {
      expect(fetchEventImageAssets).toHaveBeenCalledWith("evt-1", expect.any(AbortSignal));
    });
  });

  it("uploads a branding file through the event-scoped upload endpoint", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(uploadEventBrandingFile)
      .mockResolvedValueOnce({ url: "/uploads/default/logo-original.png" })
      .mockResolvedValueOnce({ url: "/uploads/default/logo.png" });
    renderSettings();
    await screen.findByRole("tab", { name: "Images" });
    fireEvent.click(screen.getByRole("tab", { name: "Images" }));
    await screen.findByText("Event logo");

    const fileInputs = document.querySelectorAll('.logo-upload input[type="file"]');
    expect(fileInputs).toHaveLength(1);
    const file = new File(["x"], "logo.png", { type: "image/png" });
    fireEvent.change(fileInputs[0]!, { target: { files: [file] } });
    fireEvent.click(await screen.findByRole("button", { name: "Apply changes" }));

    await waitFor(() => {
      expect(uploadEventBrandingFile).toHaveBeenCalledTimes(2);
      expect(uploadEventBrandingFile).toHaveBeenCalledWith("evt-1", expect.any(FormData));
    });
  });

  it("disables Save while a branding upload is in flight, even if another field is already dirty", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    let resolveOriginal!: (result: { url: string }) => void;
    vi.mocked(uploadEventBrandingFile)
      .mockReturnValueOnce(new Promise((resolve) => (resolveOriginal = resolve)))
      .mockResolvedValueOnce({ url: "/uploads/default/logo.png" });
    renderSettings();
    await screen.findByLabelText("Event title");

    // Dirty the page via an unrelated field first — this is what makes the button
    // enabled-except-for-upload-state observable (it isn't just `!dirty` gating it).
    fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "Summit 2027" } });
    expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(
      false,
    );

    fireEvent.click(screen.getByRole("tab", { name: "Images" }));
    await screen.findByText("Event logo");
    const [logoInput] = document.querySelectorAll('.logo-upload input[type="file"]');
    fireEvent.change(logoInput!, {
      target: { files: [new File(["x"], "logo.png", { type: "image/png" })] },
    });

    // Pre-crop original upload is in flight before the modal opens.
    // Save is busy, not savable, and keeps its label (the upload shows its own state).
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save" }).getAttribute("aria-busy")).toBe("true");
    });
    expect(screen.getByRole("button", { name: "Save" }).getAttribute("aria-disabled")).toBe("true");

    resolveOriginal({ url: "/uploads/default/logo-original.png" });
    fireEvent.click(await screen.findByRole("button", { name: "Apply changes" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save" }).getAttribute("aria-busy")).toBeNull();
    });
    expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(false);
  });

  it("saves the logo field after uploading, sending the patch payload", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(uploadEventBrandingFile)
      .mockResolvedValueOnce({ url: "/uploads/default/logo-original.png" })
      .mockResolvedValueOnce({ url: "/uploads/default/logo.png" });
    vi.mocked(patchEvent).mockResolvedValueOnce({
      event: {
        ...activeEvent,
        logo_url: "/uploads/default/logo.png",
        logo_original_url: "/uploads/default/logo-original.png",
        logo_crop: { unit: "%", x: 4, y: 4, width: 92, height: 92, zoom: 1.25 },
      },
    });
    renderSettings();
    await screen.findByRole("tab", { name: "Images" });
    fireEvent.click(screen.getByRole("tab", { name: "Images" }));
    await screen.findByText("Event logo");

    const [logoInput] = document.querySelectorAll('.logo-upload input[type="file"]');
    fireEvent.change(logoInput!, {
      target: { files: [new File(["x"], "logo.png", { type: "image/png" })] },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Apply changes" }));
    await screen.findByAltText("Event logo preview");

    // The preview is drawn when the zone's upload ends, but the page hears of that one commit later (the zone's
    // onUploadingChange effect), and a busy Save swallows the click. Save keeps its label while busy, so finding it by
    // name waits for nothing: wait until it is no longer off.
    await waitFor(() => expect(isOff(screen.getByRole("button", { name: "Save" }))).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", {
        logo_url: "/uploads/default/logo.png",
        logo_original_url: "/uploads/default/logo-original.png",
        logo_crop: { unit: "%", x: 4, y: 4, width: 92, height: 92, zoom: 1.25 },
      });
    });
  });

  it("disables branding upload zones when the event is archived", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(archivedEvent);
    renderSettings("/admin/events/evt-2/settings");
    await screen.findByRole("tab", { name: "Images" });
    fireEvent.click(screen.getByRole("tab", { name: "Images" }));
    await screen.findByText("Event logo");

    const fileInputs = document.querySelectorAll('.logo-upload input[type="file"]');
    expect(fileInputs).toHaveLength(1);
    for (const input of fileInputs) {
      expect((input as HTMLInputElement).disabled).toBe(true);
    }
    // The reason of a guarded button of another tab (the address for guests) is not this tab's to say.
    expect(within(screen.getByRole("tabpanel", { name: "Images" })).queryByText(/This event is archived/)).toBeNull();

    await screen.findByText("No images yet");
    const assetFileInput = document.querySelector(
      ".image-asset-library__file-input",
    ) as HTMLInputElement;
    expect(assetFileInput.disabled).toBe(true);
  });

  it("switches to the Wallet tab and shows the Template ID field", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await screen.findByRole("tab", { name: "Wallet" });
    fireEvent.click(screen.getByRole("tab", { name: "Wallet" }));
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });
  });

  // Regression: a pass PassCreator has already issued is permanently bound to its own template
  // (event-settings-routes.ts's guardWalletCredentialChange) - the field must be locked on the
  // broader issued_wallet_pass_count, not the narrower installed_wallet_pass_count (a pass nobody
  // has installed yet is still unmanageable if the template changes underneath it).
  it("disables the Template ID field once any wallet pass has been issued, even if none is installed yet", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      installed_wallet_pass_count: 0,
      issued_wallet_pass_count: 1,
      wallet_template_id: "tmpl-1",
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");

    const input = await screen.findByLabelText("Template ID");
    expect((input as HTMLInputElement).disabled).toBe(true);
    expect(
      screen.getByText(/can't be changed once passes have been issued/i),
    ).toBeTruthy();
  });

  it("keeps the Template ID field editable when no wallet pass has been issued yet", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      issued_wallet_pass_count: 0,
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");

    const input = await screen.findByLabelText("Template ID");
    expect((input as HTMLInputElement).disabled).toBe(false);
    expect(screen.getByText("Which pass design this event's attendees get.")).toBeTruthy();
  });

  it("shows wallet push history rows once fetched, with scope and status", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(fetchWalletPushHistory).mockResolvedValueOnce({
      items: [
        {
          id: "job-1",
          created_at: "2026-06-07T10:00:00.000Z",
          reissued: 3,
          skipped: 1,
          errored: 0,
          status: "succeeded",
          error: null,
          scope: { kind: "attendee_ids", count: 3 },
        },
        {
          id: "job-2",
          created_at: "2026-06-06T10:00:00.000Z",
          reissued: 0,
          skipped: 0,
          errored: 2,
          status: "failed",
          error: "provider outage",
          scope: { kind: "event_wide", reason: "location" },
        },
      ],
      total: 2,
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");

    expect(await screen.findByText("Succeeded")).toBeTruthy();
    expect(screen.getByText("Failed")).toBeTruthy();
    expect(screen.getByText("provider outage")).toBeTruthy();
    expect(screen.getByText("3 attendees")).toBeTruthy();
    expect(screen.getByText("Whole event · location update")).toBeTruthy();
    expect(fetchWalletPushHistory).toHaveBeenCalledWith("evt-1", 1, 10, expect.anything());
  });

  it("shows the push time in UTC, with the triggering admin's own local time underneath when known", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(fetchWalletPushHistory).mockResolvedValueOnce({
      items: [
        {
          id: "job-1",
          created_at: "2026-06-07T10:00:00.000Z",
          client_timezone: "Asia/Kolkata",
          reissued: 1,
          skipped: 0,
          errored: 0,
          status: "succeeded",
          error: null,
          scope: null,
        },
        {
          id: "job-2",
          created_at: "2026-06-06T10:00:00.000Z",
          client_timezone: null,
          reissued: 1,
          skipped: 0,
          errored: 0,
          status: "succeeded",
          error: null,
          scope: null,
        },
      ],
      total: 2,
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await screen.findAllByText("Succeeded");

    // Always UTC first, regardless of the event's own timezone - this is when the job actually
    // ran on the server, not an event-schedule fact (Event settings for this fixture is IST).
    // Locale-independent: check for "UTC" and the digits, not a full formatted string (see
    // event-dates.test.ts for why - Intl output shape varies by locale). Taken from the primary
    // line of a time (`time-stack__utc`), as the column header's own HintLabel hint text also
    // contains the word "UTC"; each one has the zone (`time-stack__zone`) at its end.
    const utcCells = [...document.querySelectorAll(".time-stack__utc")];
    expect(utcCells).toHaveLength(2);
    for (const cell of utcCells) {
      expect(cell.textContent).toMatch(/10:00.* UTC$/);
      expect(cell.querySelector(".time-stack__zone")?.textContent).toBe(" UTC");
    }

    // job-1 has a stored client_timezone - gets a second, subdued local-time line; job-2 (no
    // client_timezone) doesn't, and nothing throws for its absence.
    const localTimeLines = document.querySelectorAll(".time-stack__local");
    expect(localTimeLines).toHaveLength(1);
    expect(localTimeLines[0]!.textContent).toMatch(/\d{1,2}:\d{2}/);
  });

  it("draws the push history in the shared box from 1024px and as cards below it", async () => {
    const queries: string[] = [];
    vi.stubGlobal("matchMedia", (query: string) => {
      queries.push(query);
      return { matches: query === "(min-width: 1024px)", media: query, addEventListener: () => undefined, removeEventListener: () => undefined };
    });
    const item = { id: "job-1", created_at: "2026-06-07T10:00:00.000Z", client_timezone: null, reissued: 3, skipped: 1, errored: 0, status: "succeeded" as const, error: null, scope: null };
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(fetchWalletPushHistory).mockResolvedValueOnce({ items: [item], total: 1 });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");

    await screen.findByText("Succeeded");
    expect(document.querySelector(".item-table.wallet-push-history-box table")).toBeTruthy();
    expect(document.querySelector(".wallet-push-history__cards")).toBeNull();
    expect(queries).toContain("(min-width: 1024px)");

    cleanup();
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(fetchWalletPushHistory).mockResolvedValueOnce({ items: [item], total: 1 });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");

    await screen.findByText("Succeeded");
    expect(document.querySelector(".wallet-push-history__cards")).toBeTruthy();
    expect(document.querySelector(".wallet-push-history-box")).toBeNull();
  });

  it("shows an em-dash scope for a job that predates the scope field", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(fetchWalletPushHistory).mockResolvedValueOnce({
      items: [
        {
          id: "job-1",
          created_at: "2026-06-07T10:00:00.000Z",
          reissued: 1,
          skipped: 0,
          errored: 0,
          status: "succeeded",
          error: null,
          scope: null,
        },
      ],
      total: 1,
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");

    expect(await screen.findByText("—")).toBeTruthy();
  });

  it("describes every other scope shape: singular attendee count, settings reason, manual reason, and no reason at all", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(fetchWalletPushHistory).mockResolvedValueOnce({
      items: [
        {
          id: "job-1",
          created_at: "2026-06-07T10:00:00.000Z",
          reissued: 1,
          skipped: 0,
          errored: 0,
          status: "succeeded",
          error: null,
          scope: { kind: "attendee_ids", count: 1 },
        },
        {
          id: "job-2",
          created_at: "2026-06-07T09:00:00.000Z",
          reissued: 4,
          skipped: 0,
          errored: 0,
          status: "succeeded",
          error: null,
          scope: { kind: "event_wide", reason: "settings" },
        },
        {
          id: "job-3",
          created_at: "2026-06-07T08:00:00.000Z",
          reissued: 2,
          skipped: 0,
          errored: 0,
          status: "succeeded",
          error: null,
          scope: { kind: "event_wide", reason: null },
        },
        {
          id: "job-4",
          created_at: "2026-06-07T07:00:00.000Z",
          reissued: 3,
          skipped: 0,
          errored: 0,
          status: "succeeded",
          error: null,
          scope: { kind: "event_wide", reason: "manual" },
        },
      ],
      total: 4,
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");

    expect(await screen.findByText("1 attendee")).toBeTruthy();
    expect(screen.getByText("Whole event · settings update")).toBeTruthy();
    expect(screen.getByText("Whole event")).toBeTruthy();
    expect(screen.getByText("Whole event · manual push")).toBeTruthy();
  });

  it("shows an error and retries wallet push history on demand", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(fetchWalletPushHistory).mockRejectedValueOnce(new Error("network down"));
    renderSettings("/admin/events/evt-1/settings?tab=wallet");

    expect(await screen.findByText("Could not load wallet push history")).toBeTruthy();

    vi.mocked(fetchWalletPushHistory).mockResolvedValueOnce({ items: [], total: 0 });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(screen.queryByText("Could not load wallet push history")).toBeNull();
    });
    expect(await screen.findByText("No wallet pushes yet")).toBeTruthy();
  });

  it("re-fetches wallet push history every time the admin returns to the Wallet tab (bot review)", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(fetchWalletPushHistory)
      .mockResolvedValueOnce({
        items: [
          {
            id: "job-1",
            created_at: "2026-06-07T10:00:00.000Z",
            reissued: 1,
            skipped: 0,
            errored: 0,
            status: "succeeded",
            error: null,
            scope: null,
          },
        ],
        total: 1,
      })
      .mockResolvedValueOnce({
        items: [
          {
            id: "job-2",
            created_at: "2026-06-08T10:00:00.000Z",
            reissued: 2,
            skipped: 0,
            errored: 0,
            status: "succeeded",
            error: null,
            scope: null,
          },
        ],
        total: 1,
      });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => expect(fetchWalletPushHistory).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("tab", { name: "General" }));
    fireEvent.click(screen.getByRole("tab", { name: "Wallet" }));

    // Proves the effect is keyed on the active tab (re-fetches on every visit), not on mount
    // alone - a future simplification that drops that dependency would leave the list stale
    // after a background push runs elsewhere, and this is the only test that would catch it.
    await waitFor(() => expect(fetchWalletPushHistory).toHaveBeenCalledTimes(2));
  });

  it("shows the history's placeholder while wallet push history is in flight, then clears it", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    let resolveHistory!: (page: { items: never[]; total: number }) => void;
    vi.mocked(fetchWalletPushHistory).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveHistory = resolve;
      }),
    );
    renderSettings("/admin/events/evt-1/settings?tab=wallet");

    expect(await screen.findByLabelText("Loading wallet push history")).toBeTruthy();

    resolveHistory({ items: [], total: 0 });

    await waitFor(() => expect(screen.queryByLabelText("Loading wallet push history")).toBeNull());
    expect(await screen.findByText("No wallet pushes yet")).toBeTruthy();
  });

  it("counts the history placeholder's 200ms and 8 seconds from the request that returning to the Wallet tab starts, not from the first one that was left", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(fetchWalletPushHistory).mockImplementation(hangUntilAborted as never);
    vi.useFakeTimers();
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await advanceTimers(0);
    expect(fetchWalletPushHistory).toHaveBeenCalledTimes(1);
    await advanceTimers(500);
    expect(screen.getByRole("status", { name: "Loading wallet push history" })).toBeTruthy();

    // The tab is left before the history has answered, and stays left for longer than the 8 seconds of a wait.
    fireEvent.click(screen.getByRole("tab", { name: "General" }));
    await advanceTimers(12_000);
    // Nothing was answered, so the hidden card does not claim that the history is empty.
    expect(screen.queryByText("No wallet pushes yet")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Wallet" }));
    await advanceTimers(0);

    expect(fetchWalletPushHistory).toHaveBeenCalledTimes(2);
    const placeholder = () => screen.getByRole("status", { name: "Loading wallet push history" });
    expect(placeholder().className).toContain("at-loading-hold");
    expect(placeholder().textContent).not.toContain("Taking longer than usual");
    await advanceTimers(200);
    expect(placeholder().className).not.toContain("at-loading-hold");
    expect(placeholder().textContent).not.toContain("Taking longer than usual");
    await advanceTimers(7_800);
    expect(placeholder().textContent).toContain("Taking longer than usual");
  });

  it("paginates wallet push history via the shared PaginationFooter", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    const row = {
      id: "job-1",
      created_at: "2026-06-07T10:00:00.000Z",
      reissued: 1,
      skipped: 0,
      errored: 0,
      status: "succeeded" as const,
      error: null,
      scope: null,
    };
    vi.mocked(fetchWalletPushHistory).mockResolvedValueOnce({ items: [row], total: 15 });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");

    expect(await screen.findByText("Showing 1–10 of 15")).toBeTruthy();
    expect(fetchWalletPushHistory).toHaveBeenCalledWith("evt-1", 1, 10, expect.anything());

    vi.mocked(fetchWalletPushHistory).mockResolvedValueOnce({ items: [row], total: 15 });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    await waitFor(() => expect(fetchWalletPushHistory).toHaveBeenCalledWith("evt-1", 2, 10, expect.anything()));

    vi.mocked(fetchWalletPushHistory).mockResolvedValueOnce({ items: [row], total: 15 });
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    await waitFor(() => expect(fetchWalletPushHistory).toHaveBeenCalledWith("evt-1", 1, 10, expect.anything()));

    vi.mocked(fetchWalletPushHistory).mockResolvedValueOnce({ items: [row], total: 15 });
    fireEvent.click(screen.getByRole("button", { name: "Rows per page, 10" }));
    fireEvent.click(await screen.findByRole("button", { name: "25" }));
    await waitFor(() => expect(fetchWalletPushHistory).toHaveBeenCalledWith("evt-1", 1, 25, expect.anything()));
  });

  it("saves the wallet Template ID through the event patch", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(patchEvent).mockResolvedValueOnce({
      event: { ...activeEvent, wallet_template_id: "tmpl-1" },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    fireEvent.change(document.getElementById("event-wallet-template-id") as HTMLInputElement, {
      target: { value: "tmpl-1" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { wallet_template_id: "tmpl-1" });
    });
  });

  it("clears the wallet Template ID through the event patch", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-existing",
    });
    vi.mocked(patchEvent).mockResolvedValueOnce({
      event: { ...activeEvent, wallet_template_id: null },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    fireEvent.change(document.getElementById("event-wallet-template-id") as HTMLInputElement, {
      target: { value: "" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { wallet_template_id: null });
    });
  });

  it("shows the provider selector and Apple/Google/Samsung toggles on the Wallet tab", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    expect(screen.getByText("PassCreator")).toBeTruthy();
    expect(screen.getByLabelText("Apple Wallet")).toBeTruthy();
    expect(screen.getByLabelText("Google Wallet")).toBeTruthy();
    // The toggle is real and saveable, same as Apple/Google's own rows - PassCreator just hasn't
    // finished activating Samsung Wallet on any template yet, so no attendee gets a real pass today.
    expect((screen.getByLabelText("Samsung Wallet") as HTMLInputElement).disabled).toBe(false);
  });

  it("shows a Notice explaining that field mapping alone does not deliver Semantic Tags, once a field is mapped", async () => {
    // Only shown once there is at least one mapped field - see "shows only one Field mapping
    // notice at a time" below for why this and the "No fields mapped yet" notice are mutually
    // exclusive.
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_field_mapping: { attendeeFullName: "full_name" },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    expect(screen.getByText(/bound in PassCreator's own Semantic Tags panel/i)).toBeTruthy();
  });

  it("saves the wallet API key and platform toggles through the event patch", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_apple_enabled: true,
      wallet_google_enabled: true,
    });
    vi.mocked(patchEvent).mockResolvedValueOnce({
      event: { ...activeEvent, wallet_api_key: { configured: true }, wallet_apple_enabled: false },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    fireEvent.change(screen.getByLabelText("API key"), { target: { value: "pc-secret" } });
    fireEvent.click(screen.getByLabelText("Apple Wallet"));
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", {
        wallet_api_key: "pc-secret",
        wallet_apple_enabled: false,
      });
    });
  });

  it("saves the master Wallet toggle, Google Wallet toggle, and a cleared API key", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_enabled: true,
      wallet_google_enabled: true,
      wallet_api_key: { configured: true },
    });
    vi.mocked(patchEvent).mockResolvedValueOnce({
      event: { ...activeEvent, wallet_enabled: false, wallet_google_enabled: false },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    fireEvent.click(document.getElementById("event-wallet-enabled") as HTMLInputElement);
    fireEvent.click(screen.getByLabelText("Google Wallet"));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", {
        wallet_enabled: false,
        wallet_google_enabled: false,
        wallet_api_key: null,
      });
    });
  });

  it("saves the Samsung Wallet toggle through the event patch, same as Apple/Google", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_samsung_enabled: false,
    });
    vi.mocked(patchEvent).mockResolvedValueOnce({
      event: { ...activeEvent, wallet_samsung_enabled: true },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    fireEvent.click(screen.getByLabelText("Samsung Wallet"));
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { wallet_samsung_enabled: true });
    });
  });

  it("adds, edits, and removes a field mapping row, saving the resulting mapping", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(patchEvent).mockResolvedValueOnce({
      event: { ...activeEvent, wallet_field_mapping: { attendeeFullName: "full_name" } },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    const twoKeyInputs = screen.getAllByLabelText("PassCreator field key");
    expect(twoKeyInputs).toHaveLength(2);

    // Editing the first row's key and value while a second row exists confirms the second row
    // stays untouched (the update targets its own index, not every row in the mapping array).
    fireEvent.click(screen.getAllByRole("button", { name: "Value, none selected" })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Attendee full name" }));
    expect(screen.getAllByRole("button", { name: "Value, none selected" })).toHaveLength(1);

    fireEvent.change(twoKeyInputs[0]!, { target: { value: "attendeeFullName" } });
    expect((twoKeyInputs[1] as HTMLInputElement).value).toBe("");

    fireEvent.click(screen.getAllByRole("button", { name: "Remove field" })[1]!);
    const keyInputs = screen.getAllByLabelText("PassCreator field key");
    expect(keyInputs).toHaveLength(1);
    expect((keyInputs[0] as HTMLInputElement).value).toBe("attendeeFullName");

    fireEvent.click(await screen.findByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", {
        wallet_field_mapping: { attendeeFullName: "full_name" },
      });
    });
  });

  it("shows the returned message on a successful Test connection", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
    });
    vi.mocked(testWalletConnection).mockResolvedValueOnce({
      ok: true,
      message: 'Connected - template "Gala Pass".',
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    await waitFor(() => {
      expect(testWalletConnection).toHaveBeenCalledWith("evt-1", { templateId: "tmpl-1" });
    });
    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Gala Pass/);
    });
  });

  it("saves a newly added field mapping row last, regardless of where it displays", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
      wallet_field_mapping: {
        name: "full_name",
        company: "company",
        ticketQR: "ticket_url",
        eventDate: "event_date",
        eventHours: "event_hours",
        ticketType: "ticket_type",
        eventLocation: "event_location",
      },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    const valueButtons = screen.getAllByRole("button", { name: "Value, none selected" });
    expect(valueButtons).toHaveLength(1);
    fireEvent.click(valueButtons[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Event name" }));

    // Rows display grouped by category (event_name sorts among the other event fields, not at
    // the DOM's tail), so the new row's own key input is found by proximity to its now-selected
    // "Event name" trigger, not by raw position.
    const eventNameTrigger = screen.getByRole("button", { name: "Value, Event name" });
    const newRow = eventNameTrigger.closest(".wallet-field-mapping__row") as HTMLElement;
    const newRowKeyInput = within(newRow).getByLabelText("PassCreator field key");
    fireEvent.change(newRowKeyInput, { target: { value: "test" } });

    fireEvent.click(await screen.findByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalled();
    });
    const call = vi.mocked(patchEvent).mock.calls[0]![1] as { wallet_field_mapping?: Record<string, string> };
    expect(Object.keys(call.wallet_field_mapping ?? {})).toEqual([
      "name",
      "company",
      "ticketQR",
      "eventDate",
      "eventHours",
      "ticketType",
      "eventLocation",
      "test",
    ]);
  });

  it("displays field mapping rows grouped by category, not insertion order", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
      // Inserted ticket type, then attendee name, then event date - category order puts
      // attendee first, then event, then ticket, regardless of this insertion order.
      wallet_field_mapping: { ticketType: "ticket_type", name: "full_name", eventDate: "event_date" },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    const triggers = screen.getAllByRole("button", { name: /^Value, / });
    expect(triggers.map((el) => el.getAttribute("aria-label"))).toEqual([
      "Value, Attendee full name",
      "Value, Event date",
      "Value, Ticket type",
    ]);
  });

  it("excludes a value already picked by another field mapping row from the Value dropdown", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
      wallet_field_mapping: { name: "full_name", company: "company" },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    const valueButtons = screen.getAllByRole("button", { name: "Value, none selected" });
    fireEvent.click(valueButtons[0]!);

    expect(screen.queryByRole("button", { name: "Attendee full name" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Attendee company" })).toBeNull();
    expect(screen.getByRole("button", { name: "Event name" })).toBeTruthy();
  });

  it("still shows a row's own already-selected value in its own dropdown", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
      wallet_field_mapping: { name: "full_name", company: "company" },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Value, Attendee full name" }));
    const options = within(screen.getByRole("list", { name: "Value" })).getAllByRole("button", {
      name: "Attendee full name",
    });
    expect(options).toHaveLength(1);
  });

  it("shows a hover tooltip explaining what a field mapping row's selected value sends", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
      wallet_field_mapping: { name: "full_name" },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    const trigger = screen.getByRole("button", { name: "Value, Attendee full name" });
    const row = trigger.closest(".wallet-field-mapping__row") as HTMLElement;
    const hintTrigger = row.querySelector(".wallet-field-mapping__hint") as HTMLElement;
    fireEvent.mouseEnter(hintTrigger);

    expect(screen.getByRole("tooltip").textContent).toBe("e.g. Jan Kowalski");
  });

  it("shows the event's own real value in a field mapping row's hover tooltip", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
      wallet_field_mapping: { name: "event_name" },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    const trigger = screen.getByRole("button", { name: "Value, Event name" });
    const row = trigger.closest(".wallet-field-mapping__row") as HTMLElement;
    const hintTrigger = row.querySelector(".wallet-field-mapping__hint") as HTMLElement;
    fireEvent.mouseEnter(hintTrigger);

    expect(screen.getByRole("tooltip").textContent).toBe(activeEvent.title);
  });

  it("shows the event's real Location-tab values in field mapping row tooltips", async () => {
    vi.mocked(fetchEventLocation).mockResolvedValueOnce({
      ...emptyLocation,
      venue_name: "Congress Hall",
      directions_text: "Enter via the north gate.",
      accessibility_text: "Step-free access from the car park.",
      address_components: {
        object_name: "Congress Hall",
        street: "Main Street 1",
        postcode: "00-001",
        city: "Warsaw",
        region: "Mazowieckie",
        country: "Poland",
      },
    });
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
      wallet_field_mapping: {
        directions: "directions_text",
        access: "accessibility_text",
        city: "city",
        eventLocation: "event_location",
        objectName: "object_name",
        streetAddr: "street",
        postal: "postcode",
        regionField: "region",
        countryField: "country",
        hours: "event_hours",
      },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    const hoverTooltipOf = (label: string): HTMLElement => {
      // Leave every other row's hint first - a previous hover in this same waitFor loop (or an
      // earlier hoverTooltipOf call) never got a matching mouseLeave, so without this two
      // tooltips can be open at once and getByRole("tooltip") finds more than one match.
      document
        .querySelectorAll(".wallet-field-mapping__hint")
        .forEach((el) => fireEvent.mouseLeave(el));
      const trigger = screen.getByRole("button", { name: `Value, ${label}` });
      const row = trigger.closest(".wallet-field-mapping__row") as HTMLElement;
      const hintTrigger = row.querySelector(".wallet-field-mapping__hint") as HTMLElement;
      fireEvent.mouseEnter(hintTrigger);
      return screen.getByRole("tooltip");
    };

    await waitFor(() => {
      expect(hoverTooltipOf("Directions").textContent).toBe("Enter via the north gate.");
    });
    await waitFor(() => {
      expect(hoverTooltipOf("Accessibility notes").textContent).toBe(
        "Step-free access from the car park.",
      );
    });
    await waitFor(() => {
      expect(hoverTooltipOf("City").textContent).toBe("Warsaw");
    });
    await waitFor(() => {
      expect(hoverTooltipOf("Event location").textContent).toBe("Congress Hall");
    });
    await waitFor(() => {
      expect(hoverTooltipOf("Venue name").textContent).toBe("Congress Hall");
    });
    await waitFor(() => {
      expect(hoverTooltipOf("Street address").textContent).toBe("Main Street 1");
    });
    await waitFor(() => {
      expect(hoverTooltipOf("Postal code").textContent).toBe("00-001");
    });
    await waitFor(() => {
      expect(hoverTooltipOf("Region").textContent).toBe("Mazowieckie");
    });
    await waitFor(() => {
      expect(hoverTooltipOf("Country").textContent).toBe("Poland");
    });
    await waitFor(() => {
      expect(hoverTooltipOf("Event hours").textContent).toBe(
        "Not set for this event - this field won't be sent.",
      );
    });
  });

  it("shows the event's real venue access-point values in field mapping row tooltips", async () => {
    vi.mocked(fetchEventLocation).mockResolvedValueOnce({
      ...emptyLocation,
      venue_room: "Hall B",
      venue_entrance: "Main entrance",
      venue_entrance_door: "Door 3",
      venue_entrance_gate: "Gate B",
      venue_entrance_portal: "North Portal",
      venue_phone_number: "+91 80 4252 1000",
      venue_place_id: "I4CCAB9B9CD77B6BA",
      venue_open_time: "08:00",
      venue_close_time: "23:00",
      doors_open_time: "08:30",
      gates_open_time: "08:45",
      box_office_open_time: "08:15",
      parking_lots_open_time: "07:00",
      fan_zone_open_time: "09:00",
    });
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
      wallet_field_mapping: {
        room: "venue_room",
        entrance: "venue_entrance",
        door: "venue_entrance_door",
        gate: "venue_entrance_gate",
        portal: "venue_entrance_portal",
        phone: "venue_phone_number",
        placeId: "venue_place_id",
        venueOpen: "venue_open_time",
        venueClose: "venue_close_time",
        doorsOpen: "doors_open_time",
        gatesOpen: "gates_open_time",
        boxOffice: "box_office_open_time",
        parking: "parking_lots_open_time",
        fanZone: "fan_zone_open_time",
      },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    const hoverTooltipOf = (label: string): HTMLElement => {
      document
        .querySelectorAll(".wallet-field-mapping__hint")
        .forEach((el) => fireEvent.mouseLeave(el));
      const trigger = screen.getByRole("button", { name: `Value, ${label}` });
      const row = trigger.closest(".wallet-field-mapping__row") as HTMLElement;
      const hintTrigger = row.querySelector(".wallet-field-mapping__hint") as HTMLElement;
      fireEvent.mouseEnter(hintTrigger);
      return screen.getByRole("tooltip");
    };

    await waitFor(() => expect(hoverTooltipOf("Venue room").textContent).toBe("Hall B"));
    await waitFor(() => expect(hoverTooltipOf("Venue entrance").textContent).toBe("Main entrance"));
    await waitFor(() => expect(hoverTooltipOf("Entrance door").textContent).toBe("Door 3"));
    await waitFor(() => expect(hoverTooltipOf("Entrance gate").textContent).toBe("Gate B"));
    await waitFor(() => expect(hoverTooltipOf("Entrance portal").textContent).toBe("North Portal"));
    await waitFor(() =>
      expect(hoverTooltipOf("Venue phone number").textContent).toBe("+91 80 4252 1000"),
    );
    await waitFor(() =>
      expect(hoverTooltipOf("Venue place ID").textContent).toBe("I4CCAB9B9CD77B6BA"),
    );
    await waitFor(() => expect(hoverTooltipOf("Venue open time").textContent).toBe("08:00"));
    await waitFor(() => expect(hoverTooltipOf("Venue close time").textContent).toBe("23:00"));
    await waitFor(() => expect(hoverTooltipOf("Doors open time").textContent).toBe("08:30"));
    await waitFor(() => expect(hoverTooltipOf("Gates open time").textContent).toBe("08:45"));
    await waitFor(() =>
      expect(hoverTooltipOf("Box office open time").textContent).toBe("08:15"),
    );
    await waitFor(() =>
      expect(hoverTooltipOf("Parking lots open time").textContent).toBe("07:00"),
    );
    await waitFor(() => expect(hoverTooltipOf("Fan zone open time").textContent).toBe("09:00"));
  });

  it("shows a not-set fallback for each venue access-point tooltip when the location field is empty", async () => {
    vi.mocked(fetchEventLocation).mockResolvedValueOnce(emptyLocation);
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
      wallet_field_mapping: {
        room: "venue_room",
        entrance: "venue_entrance",
        door: "venue_entrance_door",
        gate: "venue_entrance_gate",
        portal: "venue_entrance_portal",
        phone: "venue_phone_number",
        placeId: "venue_place_id",
        venueOpen: "venue_open_time",
        venueClose: "venue_close_time",
        doorsOpen: "doors_open_time",
        gatesOpen: "gates_open_time",
        boxOffice: "box_office_open_time",
        parking: "parking_lots_open_time",
        fanZone: "fan_zone_open_time",
      },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    const hoverTooltipOf = (label: string): HTMLElement => {
      document
        .querySelectorAll(".wallet-field-mapping__hint")
        .forEach((el) => fireEvent.mouseLeave(el));
      const trigger = screen.getByRole("button", { name: `Value, ${label}` });
      const row = trigger.closest(".wallet-field-mapping__row") as HTMLElement;
      const hintTrigger = row.querySelector(".wallet-field-mapping__hint") as HTMLElement;
      fireEvent.mouseEnter(hintTrigger);
      return screen.getByRole("tooltip");
    };

    for (const label of [
      "Venue room",
      "Venue entrance",
      "Entrance door",
      "Entrance gate",
      "Entrance portal",
      "Venue phone number",
      "Venue place ID",
      "Venue open time",
      "Venue close time",
      "Doors open time",
      "Gates open time",
      "Box office open time",
      "Parking lots open time",
      "Fan zone open time",
    ]) {
      await waitFor(() =>
        expect(hoverTooltipOf(label).textContent).toBe(
          "Not set for this event - this field won't be sent.",
        ),
      );
    }
  });

  it("shows a not-set fallback for location tooltips before the Location tab has anything saved", async () => {
    vi.mocked(fetchEventLocation).mockResolvedValueOnce(emptyLocation);
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
      wallet_field_mapping: { directions: "directions_text" },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    const trigger = screen.getByRole("button", { name: "Value, Directions" });
    const row = trigger.closest(".wallet-field-mapping__row") as HTMLElement;
    const hintTrigger = row.querySelector(".wallet-field-mapping__hint") as HTMLElement;
    fireEvent.mouseEnter(hintTrigger);

    await waitFor(() => {
      expect(screen.getByRole("tooltip").textContent).toBe(
        "Not set for this event - this field won't be sent.",
      );
    });
  });

  it("previews an open-ended event_hours range with the event's own zone abbreviation, matching the real pass", async () => {
    vi.mocked(fetchEventLocation).mockResolvedValueOnce(emptyLocation);
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
      event_hours_start: "18:00",
      event_hours_end: null,
      wallet_field_mapping: { hours: "event_hours" },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    const trigger = screen.getByRole("button", { name: "Value, Event hours" });
    const row = trigger.closest(".wallet-field-mapping__row") as HTMLElement;
    const hintTrigger = row.querySelector(".wallet-field-mapping__hint") as HTMLElement;
    fireEvent.mouseEnter(hintTrigger);

    // activeEvent's timezone is Europe/Warsaw, CEST in June - a one-sided range no longer claims
    // the field "won't be sent" (that was a real bug: the wallet pass already sent an open-ended
    // "from"/"until" range for this case), and the abbreviation matches what the real pass sends.
    await waitFor(() => {
      expect(screen.getByRole("tooltip").textContent).toBe("from 18:00 UTC+2");
    });
  });

  it("previews the Event type placeholder using its own label, not the raw DB value", async () => {
    vi.mocked(fetchEventLocation).mockResolvedValueOnce(emptyLocation);
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
      event_type: "social_gathering",
      wallet_field_mapping: { category: "event_type" },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    const trigger = screen.getByRole("button", { name: "Value, Event type" });
    const row = trigger.closest(".wallet-field-mapping__row") as HTMLElement;
    const hintTrigger = row.querySelector(".wallet-field-mapping__hint") as HTMLElement;
    fireEvent.mouseEnter(hintTrigger);

    await waitFor(() => {
      expect(screen.getByRole("tooltip").textContent).toBe("Social gathering");
    });
  });

  it("previews the Event type placeholder as not set when the event has no category", async () => {
    vi.mocked(fetchEventLocation).mockResolvedValueOnce(emptyLocation);
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
      wallet_field_mapping: { category: "event_type" },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    const trigger = screen.getByRole("button", { name: "Value, Event type" });
    const row = trigger.closest(".wallet-field-mapping__row") as HTMLElement;
    const hintTrigger = row.querySelector(".wallet-field-mapping__hint") as HTMLElement;
    fireEvent.mouseEnter(hintTrigger);

    await waitFor(() => {
      expect(screen.getByRole("tooltip").textContent).toBe(
        "Not set for this event - this field won't be sent.",
      );
    });
  });

  it("shows the real Google/Apple Maps links in field mapping row tooltips", async () => {
    vi.mocked(fetchEventLocation).mockResolvedValueOnce({
      ...emptyLocation,
      venue_name: "Congress Hall",
      latitude: 52.2297,
      longitude: 21.0122,
    });
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
      wallet_field_mapping: { gmaps: "google_maps_url", amaps: "apple_maps_url" },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    const hoverTooltipOf = (label: string): HTMLElement => {
      // Leave every other row's hint first - a previous hover in this same waitFor loop (or an
      // earlier hoverTooltipOf call) never got a matching mouseLeave, so without this two
      // tooltips can be open at once and getByRole("tooltip") finds more than one match.
      document
        .querySelectorAll(".wallet-field-mapping__hint")
        .forEach((el) => fireEvent.mouseLeave(el));
      const trigger = screen.getByRole("button", { name: `Value, ${label}` });
      const row = trigger.closest(".wallet-field-mapping__row") as HTMLElement;
      const hintTrigger = row.querySelector(".wallet-field-mapping__hint") as HTMLElement;
      fireEvent.mouseEnter(hintTrigger);
      return screen.getByRole("tooltip");
    };

    await waitFor(() => {
      expect(hoverTooltipOf("Google Maps URL").textContent).toBe(
        resolveGoogleMapsUrl(52.2297, 21.0122, "Congress Hall", null),
      );
    });
    await waitFor(() => {
      expect(hoverTooltipOf("Apple Maps URL").textContent).toBe(
        resolveAppleMapsUrl(52.2297, 21.0122, "Congress Hall", null),
      );
    });
  });

  it("falls back to the raw mapping value in the incomplete-row warning when it matches no known placeholder", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
      // "stale_placeholder" doesn't exist in WALLET_MAPPING_PLACEHOLDERS (e.g. left over from an
      // older vocabulary) - the key is blank, so this row triggers the incomplete-row warning.
      wallet_field_mapping: { "": "stale_placeholder" } as unknown as Record<string, string>,
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    expect(
      screen.getByText('"stale_placeholder" has no PassCreator field key - this row won\'t be saved.'),
    ).toBeTruthy();
  });

  it("warns when two field mapping rows share the same PassCreator field key", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
      wallet_field_mapping: { company: "company", " company ": "department" },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    expect(
      screen.getByText('The key "company" is used by more than one row - only the last one will be saved.'),
    ).toBeTruthy();
  });

  it("keeps a field mapping row's hint icon decorative until a value is picked", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    const trigger = screen.getByRole("button", { name: "Value, none selected" });
    const row = trigger.closest(".wallet-field-mapping__row") as HTMLElement;
    const icon = row.querySelector(".wallet-field-mapping__hint i") as HTMLElement;

    expect(icon.getAttribute("aria-hidden")).toBe("true");
    expect(icon.hasAttribute("aria-label")).toBe(false);
  });

  it("falls back to a generic success toast when Test connection reports no message", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
    });
    vi.mocked(testWalletConnection).mockResolvedValueOnce({ ok: true });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Connected\./);
    });
  });

  it("falls back to a generic error toast when Test connection reports no error message", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
    });
    vi.mocked(testWalletConnection).mockResolvedValueOnce({ ok: false });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Could not reach PassCreator\./);
    });
  });

  it("shows the API's error message on a failed Test connection, including a replaced key", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
    });
    vi.mocked(testWalletConnection).mockResolvedValueOnce({
      ok: false,
      error: "Invalid API key.",
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    fireEvent.change(screen.getByLabelText("API key"), { target: { value: "new-key" } });
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    await waitFor(() => {
      expect(testWalletConnection).toHaveBeenCalledWith("evt-1", {
        templateId: "tmpl-1",
        apiKey: "new-key",
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Invalid API key/);
    });
  });

  it("shows a fallback toast when Test connection throws, and Cancel discards an in-progress key edit", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
    });
    vi.mocked(testWalletConnection).mockRejectedValueOnce(new Error("network down"));
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(
        /Could not test the wallet connection/,
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    fireEvent.change(screen.getByLabelText("API key"), { target: { value: "abandoned" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Set" })).toBeTruthy();
  });

  it("does not flag unsaved changes from clicking Set on the API key alone (no value typed)", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    expect(screen.queryByText("Unsaved changes")).toBeNull();

    fireEvent.change(screen.getByLabelText("API key"), { target: { value: "real-value" } });
    expect(await screen.findByText("Unsaved changes")).toBeTruthy();
  });

  it("blocks Test connection with a clear message while the API key is queued for clearing", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(
        /API key will be cleared on save/,
      );
    });
    expect(testWalletConnection).not.toHaveBeenCalled();
  });

  it("disables Test connection on an archived event", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...archivedEvent,
      wallet_template_id: "tmpl-1",
    });
    renderSettings("/admin/events/evt-2/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    expect(screen.getByRole("button", { name: "Test connection" }).hasAttribute("disabled")).toBe(
      true,
    );
  });

  it("enables 'Expire when the event ends' only after Test connection confirms per-pass expiration, then saves it (plan v4.2 step 6)", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
    });
    vi.mocked(testWalletConnection).mockResolvedValueOnce({
      ok: true,
      message: 'Connected - template "Gala Pass".',
      perPassExpirationReady: true,
    });
    vi.mocked(patchEvent).mockResolvedValueOnce({
      event: { ...activeEvent, wallet_template_id: "tmpl-1", wallet_expiration_mode: "event_end" },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    const expirationSwitch = screen.getByLabelText("Pass expiration") as HTMLInputElement;
    expect(expirationSwitch.disabled).toBe(true);
    expect(screen.getByText(/Test connection to confirm/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    await waitFor(() => {
      expect(testWalletConnection).toHaveBeenCalledWith("evt-1", { templateId: "tmpl-1" });
    });
    await waitFor(() => {
      expect(expirationSwitch.disabled).toBe(false);
    });

    fireEvent.click(expirationSwitch);
    expect(expirationSwitch.checked).toBe(true);

    // Not locked yet (no issued passes) - flips straight back without needing a fresh Test
    // connection, since turning it off never requires the capability check.
    fireEvent.click(expirationSwitch);
    expect(expirationSwitch.checked).toBe(false);

    fireEvent.click(expirationSwitch);
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { wallet_expiration_mode: "event_end" });
    });
  });

  it("keeps 'Expire when the event ends' disabled when Test connection reports the template can't do per-pass expiration", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
    });
    vi.mocked(testWalletConnection).mockResolvedValueOnce({
      ok: true,
      message: 'Connected - template "Gala Pass".',
      perPassExpirationReady: false,
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    await waitFor(() => {
      expect(testWalletConnection).toHaveBeenCalledWith("evt-1", { templateId: "tmpl-1" });
    });

    expect((screen.getByLabelText("Pass expiration") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(/Test connection to confirm/)).toBeTruthy();
  });

  it("locks the Pass expiration switch off once wallet_expiration_mode is already event_end and passes have been issued", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
      wallet_expiration_mode: "event_end",
      issued_wallet_pass_count: 2,
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    const expirationSwitch = screen.getByLabelText("Pass expiration") as HTMLInputElement;
    expect(expirationSwitch.checked).toBe(true);
    // Already the saved value - locked against turning off, not against staying on, so no fresh
    // Test connection is needed to keep it in its current state.
    expect(expirationSwitch.disabled).toBe(true);
    expect(screen.getByText(/Can't be turned off once passes have been issued/)).toBeTruthy();
  });

  it("shows only one Field mapping notice at a time, not both stacked together (PO report)", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_template_id: "tmpl-1",
      wallet_field_mapping: null,
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    expect(screen.getByText(/No fields mapped yet/)).toBeTruthy();
    expect(screen.queryByText(/Siri Suggestions/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Add field" }));

    expect(screen.queryByText(/No fields mapped yet/)).toBeNull();
    expect(screen.getByText(/Siri Suggestions/)).toBeTruthy();
  });

  it("switches to the Danger zone tab and shows Archive + Export personal data actions", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await screen.findByRole("tab", { name: "Danger zone" });
    fireEvent.click(screen.getByRole("tab", { name: "Danger zone" }));
    expect(await screen.findByRole("button", { name: /Archive event/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Export personal data/ })).toBeTruthy();
    expect(document.querySelector(".danger-zone-panel")).toBeTruthy();
  });

  it("restores the event from the Danger zone tab", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(archivedEvent);
    vi.mocked(unarchiveEvent).mockResolvedValueOnce(undefined);
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...archivedEvent, status: "active" });
    renderSettings("/admin/events/evt-2/settings");
    await screen.findByRole("tab", { name: "Danger zone" });
    fireEvent.click(screen.getByRole("tab", { name: "Danger zone" }));
    fireEvent.click(await screen.findByRole("button", { name: /Restore event/ }));

    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Restore" }));

    await waitFor(() => {
      expect(unarchiveEvent).toHaveBeenCalledWith("evt-2");
    });
    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Event restored/);
    });
  });

  it("discards the Mail tab's dirty draft after archiving (CodeRabbit review)", async () => {
    // The archive confirm dialog warns "you also have unsaved changes elsewhere on this
    // page — they'll be lost when this finishes" — this proves that promise is kept for
    // the Mail tab specifically, by remounting EventMailSettingsCard on archive success.
    vi.mocked(fetchEventSettings).mockResolvedValue(activeEvent);
    vi.mocked(fetchEventMailSettings).mockResolvedValue(inheritedMailSettingsResponse());
    vi.mocked(archiveEvent).mockResolvedValueOnce(undefined);
    renderSettings();

    await screen.findByRole("tab", { name: "Mailing" });
    fireEvent.click(screen.getByRole("tab", { name: "Mailing" }));
    await waitFor(() => expect(fetchEventMailSettings).toHaveBeenCalledTimes(1));
    await screen.findByRole("radio", { name: "Organization" });

    // Dirty the mail draft without saving it.
    fireEvent.click(screen.getByRole("radio", { name: "Dedicated" }));
    expect(
      screen.getByRole("radio", { name: "Dedicated" }).getAttribute("aria-checked"),
    ).toBe("true");

    fireEvent.click(screen.getByRole("tab", { name: "Danger zone" }));
    fireEvent.click(await screen.findByRole("button", { name: /Archive event/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Archive" }));

    await waitFor(() => expect(archiveEvent).toHaveBeenCalledWith("evt-1"));
    // The card remounted and re-fetched — proof its old in-memory draft was discarded
    // rather than silently surviving the "this will be lost" warning.
    await waitFor(() => expect(fetchEventMailSettings).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole("tab", { name: "Mailing" }));
    await waitFor(() => {
      expect(
        screen.getByRole("radio", { name: "Organization" }).getAttribute("aria-checked"),
      ).toBe("true");
    });
  });

  it("discards the Registration tab's typed restriction after archiving, as the other tabs' drafts", async () => {
    mockAssignments = superadminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValue(activeEvent);
    vi.mocked(archiveEvent).mockResolvedValueOnce(undefined);
    vi.mocked(fetchRegistrationSettings).mockResolvedValue({ ...registrationSettingsFixture(), access_methods: ["sso"] });
    vi.mocked(fetchRegistrationReturnAddresses).mockResolvedValue({ provider_id: null, state: "not_selected", providers: [], redirect_uri: null, redirect_uris: [] });
    renderSettings("/admin/events/evt-1/settings?tab=registration");
    const name = (await screen.findByLabelText("Claim name")) as HTMLInputElement;
    fireEvent.change(name, { target: { value: "tid" } });
    expect(name.value).toBe("tid");
    expect(fetchRegistrationSettings).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("tab", { name: "Danger zone" }));
    fireEvent.click(await screen.findByRole("button", { name: /Archive event/ }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Archive" }));

    await waitFor(() => expect(archiveEvent).toHaveBeenCalledWith("evt-1"));
    // The panel was mounted afresh and read the settings again: the typed text did not survive the warning that it would be lost.
    await waitFor(() => expect(fetchRegistrationSettings).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("tab", { name: "Registration" }));
    expect(((await screen.findByLabelText("Claim name")) as HTMLInputElement).value).toBe("");
  });

  it("keeps the Danger zone header title-only and shows the impact notice outside the panel", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await screen.findByRole("tab", { name: "Danger zone" });
    fireEvent.click(screen.getByRole("tab", { name: "Danger zone" }));
    await screen.findByRole("button", { name: /Archive event/ });

    const header = document.querySelector(".danger-zone-panel__header");
    expect(header?.textContent?.trim()).toBe("Danger zone");

    const notice = document.querySelector(".danger-zone-notice");
    expect(notice).toBeTruthy();
    expect(notice?.classList.contains("at-notice--error")).toBe(true);
    expect(notice?.textContent).toMatch(/These actions can affect this event's data/);
    expect(document.querySelector(".danger-zone-panel")?.contains(notice)).toBe(false);
  });

  it("deep links directly into a non-default tab via ?tab=", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });
    expect(screen.getByRole("tab", { name: "Wallet" }).getAttribute("aria-selected")).toBe("true");
  });
});

describe("EventSettingsPage — wallet push confirm dialog before save", () => {
  it("confirms before saving a wallet-relevant field when installed passes exist", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      installed_wallet_pass_count: 3,
      wallet_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
      wallet_field_mapping: { name: "event_name" },
    });
    renderSettings();
    await screen.findByLabelText("Event title");

    fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "Summit 2027" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Push this update to installed wallet passes?",
    });
    expect(within(dialog).getByText(/3 attendees' installed wallet passes/)).toBeTruthy();
    expect(patchEvent).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Save and push" }));
    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { title: "Summit 2027" });
    });
  });

  // Regression coverage: exercises the relevantDate path (isRelevantDateAffected), not the
  // fieldMapping path the "title" tests above cover - event_hours_start reaches an installed pass
  // via relevantDate whenever Apple Wallet is on and a start time is set, regardless of any
  // wallet_field_mapping (no event_hours entry mapped here at all).
  it("confirms before saving event_hours_start when Apple Wallet is on and installed passes exist (relevantDate path)", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      installed_wallet_pass_count: 2,
      wallet_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
      wallet_apple_enabled: true,
      event_hours_start: "18:00",
    });
    renderSettings();
    await screen.findByLabelText("Event hours (start)");

    fireEvent.change(screen.getByLabelText("Event hours (start)"), { target: { value: "19:00" } });
    fireEvent.blur(screen.getByLabelText("Event hours (start)"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Push this update to installed wallet passes?",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save and push" }));
    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { event_hours_start: "19:00" });
    });
  });

  // Regression (CodeRabbit review, P1): event_hours_end/date/event_hours_start/timezone all feed
  // eventEndsAtLocal/eventEndsAtUtc's own computation of the canonical expires_at (plan v4.2 step
  // 6) - unconditionally on field mapping, unlike the "title"/relevantDate tests above. No
  // event_hours mapping here at all, proving the bypass, not the fieldMapping path.
  it("confirms before saving event_hours_end when wallet_expiration_mode is event_end and installed passes exist (event-end-date bypass)", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      installed_wallet_pass_count: 2,
      wallet_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
      wallet_expiration_mode: "event_end",
      wallet_field_mapping: { other: "event_type" },
    });
    renderSettings();
    await screen.findByLabelText("Event hours (end)");

    fireEvent.change(screen.getByLabelText("Event hours (end)"), { target: { value: "23:00" } });
    fireEvent.blur(screen.getByLabelText("Event hours (end)"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Push this update to installed wallet passes?",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save and push" }));
    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { event_hours_end: "23:00" });
    });
  });

  it("saves directly, without confirming, when the same event_hours_end change is made with wallet_expiration_mode 'none'", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      installed_wallet_pass_count: 2,
      wallet_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
      wallet_field_mapping: { other: "event_type" },
    });
    vi.mocked(patchEvent).mockResolvedValueOnce({ event: { ...activeEvent, event_hours_end: "23:00" } });
    renderSettings();
    await screen.findByLabelText("Event hours (end)");

    fireEvent.change(screen.getByLabelText("Event hours (end)"), { target: { value: "23:00" } });
    fireEvent.blur(screen.getByLabelText("Event hours (end)"));
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { event_hours_end: "23:00" });
    });
    expect(screen.queryByRole("dialog", { name: "Push this update to installed wallet passes?" })).toBeNull();
  });

  it("saves directly, without confirming, when the changed field's placeholder isn't mapped to a PassCreator field", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      installed_wallet_pass_count: 3,
      wallet_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
      wallet_field_mapping: { other: "event_type" },
    });
    renderSettings();
    await screen.findByLabelText("Event title");

    fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "Summit 2027" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { title: "Summit 2027" });
    });
  });

  // Regression (CodeRabbit review): the wallet-push confirm gate's own buildSettingsPatch call
  // ran outside saveEventSettings' try/catch, so an invalid capacity thrown while just checking
  // "does this touch a wallet-relevant field" used to become an unhandled rejection instead of
  // the existing "Capacity must be a positive whole number" toast.
  it("still shows the invalid-capacity toast, not a broken save, when the event also has installed wallet passes", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      installed_wallet_pass_count: 1,
      wallet_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
    });
    renderSettings();
    await screen.findByLabelText("Event title");

    // "0" (not e.g. "abc") - a type="number" input rejects non-numeric text outright (jsdom and
    // real browsers both reset it to "" before onChange ever fires), so it can't reach
    // parseCapacityInput's own validation the way an in-range-but-invalid number like 0 can.
    fireEvent.change(screen.getByLabelText("Capacity"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(
        /Capacity must be a positive whole number/,
      );
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(patchEvent).not.toHaveBeenCalled();
  });

  it("uses singular wording for exactly one installed pass", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      installed_wallet_pass_count: 1,
      wallet_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
      wallet_field_mapping: { name: "event_name" },
    });
    renderSettings();
    await screen.findByLabelText("Event title");

    fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "Summit 2027" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Push this update to installed wallet passes?",
    });
    expect(within(dialog).getByText(/1 attendee's installed wallet pass\./)).toBeTruthy();
  });

  it("cancelling the confirm dialog does not save", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      installed_wallet_pass_count: 2,
      wallet_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
      wallet_field_mapping: { name: "event_name" },
    });
    renderSettings();
    await screen.findByLabelText("Event title");

    fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "Summit 2027" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Push this update to installed wallet passes?",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(patchEvent).not.toHaveBeenCalled();
    // The unsaved edit is still there - cancelling the confirm only closes the dialog.
    expect((screen.getByLabelText("Event title") as HTMLInputElement).value).toBe("Summit 2027");
  });

  it("saves directly, without confirming, when the event has no installed wallet passes", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      installed_wallet_pass_count: 0,
    });
    renderSettings();
    await screen.findByLabelText("Event title");

    fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "Summit 2027" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { title: "Summit 2027" });
    });
  });

  // Regression (CodeRabbit review): pushWalletUpdatesBestEffort (event-settings-routes.ts) itself
  // no-ops once Wallet is disabled or its template/API key is missing, regardless of how many
  // passes were installed while it was configured - confirming here anyway would warn about a
  // push that won't actually happen server-side.
  it("saves directly, without confirming, when installed passes exist but Wallet is no longer configured", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      installed_wallet_pass_count: 4,
      wallet_enabled: false,
    });
    renderSettings();
    await screen.findByLabelText("Event title");

    fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "Summit 2027" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { title: "Summit 2027" });
    });
  });

  it("saves directly, without confirming, when the same save clears the wallet API key", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      installed_wallet_pass_count: 3,
      wallet_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    fireEvent.click(screen.getByRole("tab", { name: "General" }));
    fireEvent.change(await screen.findByLabelText("Event title"), { target: { value: "Summit 2027" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { title: "Summit 2027", wallet_api_key: null });
    });
  });

  it("confirms when the same save sets a wallet API key that wasn't configured before", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      installed_wallet_pass_count: 3,
      wallet_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: false },
      wallet_field_mapping: { name: "event_name" },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-template-id")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    fireEvent.change(screen.getByLabelText("API key"), { target: { value: "sk-live-123" } });
    fireEvent.click(screen.getByRole("tab", { name: "General" }));
    fireEvent.change(await screen.findByLabelText("Event title"), { target: { value: "Summit 2027" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Push this update to installed wallet passes?",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save and push" }));
    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", {
        title: "Summit 2027",
        wallet_api_key: "sk-live-123",
      });
    });
  });

  it("saves directly, without confirming, when the change doesn't touch a wallet-relevant field", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      installed_wallet_pass_count: 5,
    });
    renderSettings();
    await screen.findByLabelText("Capacity");

    fireEvent.change(screen.getByLabelText("Capacity"), { target: { value: "150" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { capacity: 150 });
    });
  });

  // Regression (CodeRabbit review): clearing the API key used to skip every confirm dialog -
  // willWalletBeConfiguredForPush deliberately returns false once the key is being cleared (it
  // exists to avoid a false "will push" warning, not to skip warning altogether), so nothing else
  // caught this case. Doesn't corrupt an issued pass the way changing the Template ID does, but it
  // does silently stop managing every one of them.
  it("confirms before clearing the API key on an event with issued wallet passes", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      issued_wallet_pass_count: 4,
      wallet_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await screen.findByRole("button", { name: "Clear" });

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const dialog = await screen.findByRole("dialog", { name: "Clear the wallet API key?" });
    expect(within(dialog).getByText(/This event has 4 issued wallet passes/)).toBeTruthy();
    expect(patchEvent).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Save and clear" }));
    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { wallet_api_key: null });
    });
  });

  it("clears the API key directly, without confirming, when the event has no issued wallet passes", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      issued_wallet_pass_count: 0,
      wallet_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await screen.findByRole("button", { name: "Clear" });

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { wallet_api_key: null });
    });
  });

  // Turning off wallet_enabled silently stops sync/void/restore/push for every issued pass and
  // drops incoming PassCreator webhooks outright - the same class of "no indication anything
  // changed" risk clearing the API key already gets a confirm for (PO report, 2026-09-02).
  it("confirms before turning off wallet passes on an event with issued wallet passes", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      issued_wallet_pass_count: 4,
      wallet_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-enabled")).toBeTruthy();
    });

    fireEvent.click(document.getElementById("event-wallet-enabled") as HTMLInputElement);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const dialog = await screen.findByRole("dialog", { name: "Turn off wallet passes for this event?" });
    expect(within(dialog).getByText(/This event has 4 issued wallet passes/)).toBeTruthy();
    expect(patchEvent).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Save and turn off" }));
    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { wallet_enabled: false });
    });
  });

  it("turns off wallet passes directly, without confirming, when the event has no issued wallet passes", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      issued_wallet_pass_count: 0,
      wallet_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-enabled")).toBeTruthy();
    });

    fireEvent.click(document.getElementById("event-wallet-enabled") as HTMLInputElement);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { wallet_enabled: false });
    });
  });

  // A single platform toggle doesn't touch sync/void/restore/push (those are gated on
  // wallet_enabled alone) - it hides that platform's Add to Wallet button and makes the admin UI
  // misreport already-installed passes on it as "not added" (PO report, 2026-09-02).
  it("confirms before turning off a wallet platform that already has installed passes", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_enabled: true,
      wallet_apple_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
      installed_wallet_pass_count_by_platform: { apple: 3, google: 0, samsung: 0 },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await screen.findByRole("switch", { name: "Apple Wallet" });

    fireEvent.click(screen.getByRole("switch", { name: "Apple Wallet" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const dialog = await screen.findByRole("dialog", { name: "Turn off this wallet platform?" });
    expect(within(dialog).getByText(/Apple Wallet \(3 installed passes\)/)).toBeTruthy();
    expect(patchEvent).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Save and turn off" }));
    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { wallet_apple_enabled: false });
    });
  });

  it("turns off a wallet platform directly, without confirming, when nothing is installed on it", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_enabled: true,
      wallet_apple_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
      installed_wallet_pass_count_by_platform: { apple: 0, google: 0, samsung: 0 },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await screen.findByRole("switch", { name: "Apple Wallet" });

    fireEvent.click(screen.getByRole("switch", { name: "Apple Wallet" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { wallet_apple_enabled: false });
    });
  });

  it("combines multiple platforms into one confirm dialog when several are turned off in the same save", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      wallet_enabled: true,
      wallet_apple_enabled: true,
      wallet_google_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
      installed_wallet_pass_count_by_platform: { apple: 2, google: 5, samsung: 0 },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await screen.findByRole("switch", { name: "Apple Wallet" });

    fireEvent.click(screen.getByRole("switch", { name: "Apple Wallet" }));
    fireEvent.click(screen.getByRole("switch", { name: "Google Wallet" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const dialog = await screen.findByRole("dialog", { name: "Turn off this wallet platform?" });
    expect(
      within(dialog).getByText(
        /Apple Wallet \(2 installed passes\) and Google Wallet \(5 installed passes\) already have attendees/,
      ),
    ).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Save and turn off" }));
    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", {
        wallet_apple_enabled: false,
        wallet_google_enabled: false,
      });
    });
  });

  // wallet_enabled going off already covers every platform (resolveWalletProvider gates on it
  // alone) - a redundant per-platform dialog on top would be noise the master-switch one below
  // doesn't need repeated (NN/g "don't overuse confirmation dialogs").
  it("shows only the disable_wallet confirm, not a platform one too, when both are turned off in the same save", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      issued_wallet_pass_count: 2,
      wallet_enabled: true,
      wallet_apple_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
      installed_wallet_pass_count_by_platform: { apple: 2, google: 0, samsung: 0 },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => {
      expect(document.getElementById("event-wallet-enabled")).toBeTruthy();
    });

    fireEvent.click(document.getElementById("event-wallet-enabled") as HTMLInputElement);
    fireEvent.click(screen.getByRole("switch", { name: "Apple Wallet" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByRole("dialog", { name: "Turn off wallet passes for this event?" });
    expect(screen.queryByRole("dialog", { name: "Turn off this wallet platform?" })).toBeNull();
  });

  // Regression (CodeRabbit review): the API-key-clear check used to run before the master-switch
  // one, so a save that does both showed only the narrower "Clear the wallet API key?" dialog -
  // silent about the master switch also dropping incoming PassCreator webhook updates outright.
  it("shows the disable_wallet confirm, not clear_key, when a save both clears the API key and turns off wallet passes", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      issued_wallet_pass_count: 3,
      wallet_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await screen.findByRole("button", { name: "Clear" });

    fireEvent.click(document.getElementById("event-wallet-enabled") as HTMLInputElement);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const dialog = await screen.findByRole("dialog", { name: "Turn off wallet passes for this event?" });
    expect(within(dialog).getByText(/This event has 3 issued wallet passes/)).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Clear the wallet API key?" })).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "Save and turn off" }));
    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { wallet_enabled: false, wallet_api_key: null });
    });
  });

  // Regression (CodeRabbit review): wallet_apple_enabled is itself in WALLET_RELEVANT_EVENT_FIELDS
  // (its own relevantDate side effect) - disabling it on an event with a start time can trigger an
  // event-wide push in the very same save, which the disable_platform dialog must disclose instead
  // of claiming "nothing changes on attendees' actual devices".
  it("mentions the event-wide push in the platform-disable confirm when turning off Apple Wallet also triggers one (relevantDate)", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      installed_wallet_pass_count: 6,
      wallet_enabled: true,
      wallet_apple_enabled: true,
      wallet_template_id: "tmpl-1",
      wallet_api_key: { configured: true },
      event_hours_start: "18:00",
      installed_wallet_pass_count_by_platform: { apple: 2, google: 0, samsung: 0 },
    });
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await screen.findByRole("switch", { name: "Apple Wallet" });

    fireEvent.click(screen.getByRole("switch", { name: "Apple Wallet" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const dialog = await screen.findByRole("dialog", { name: "Turn off this wallet platform?" });
    expect(
      within(dialog).getByText(/This save will also push an update to 6 installed wallet passes across every platform/),
    ).toBeTruthy();
    expect(within(dialog).queryByText(/Nothing changes on attendees' actual devices/)).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "Save and turn off" }));
    await waitFor(() => {
      expect(patchEvent).toHaveBeenCalledWith("evt-1", { wallet_apple_enabled: false });
    });
  });
});

describe("EventSettingsPage Integrations tab (superadmin-only)", () => {
  it("shows the Integrations tab and roadmap placeholder for superadmin", async () => {
    mockAssignments = superadminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await screen.findByRole("tab", { name: "Integrations" });
    fireEvent.click(screen.getByRole("tab", { name: "Integrations" }));
    expect(
      await screen.findByText("Event API connections are on the roadmap"),
    ).toBeTruthy();
    expect(
      screen.getByText(/Connect external systems to push attendee data into this event automatically/),
    ).toBeTruthy();
    expect(screen.queryByText(/Maps and weather/)).toBeNull();
  });

  it("hides the Integrations tab entirely for a non-superadmin org admin", async () => {
    mockAssignments = orgAdminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await screen.findByRole("tab", { name: "General" });
    expect(screen.queryByRole("tab", { name: "Integrations" })).toBeNull();
  });

  it("falls back to General when a non-superadmin deep-links ?tab=integrations directly", async () => {
    mockAssignments = orgAdminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings("/admin/events/evt-1/settings?tab=integrations");
    await screen.findByLabelText("Event title");
    expect(screen.getByRole("tab", { name: "General" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByText("Event API connections are on the roadmap")).toBeNull();
  });
});

describe("EventSettingsPage Registration tab", () => {
  const registrationSettings = registrationSettingsFixture();

  beforeEach(() => {
    vi.mocked(fetchRegistrationSettings).mockResolvedValue(registrationSettings);
    vi.mocked(fetchRegistrationReturnAddresses).mockResolvedValue({
      provider_id: "idp-1",
      state: "ready",
      providers: [{ id: "idp-1", display_name: "Acme Entra ID", kind: "entra" }],
      redirect_uri: null,
      redirect_uris: [],
    });
  });

  it("is the fourth tab for a superadmin, after Ticket types", async () => {
    mockAssignments = superadminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await screen.findByRole("tab", { name: "Registration" });

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "General",
      "Location",
      "Ticket types",
      "Registration",
      "Mailing",
      "Wallet",
      "Images",
      "Check-in",
      "Integrations",
      "Danger zone",
    ]);
  });

  it("is a tab of an organisation administrator too, after Ticket types, with the other tabs that are not a superadmin's", async () => {
    mockAssignments = orgAdminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await screen.findByRole("tab", { name: "Registration" });

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["General", "Location", "Ticket types", "Registration", "Images", "Check-in", "Danger zone"]);
  });

  it("opens with the cards Access method, Company SSO, Form and Handling requests, in that order, and no address card", async () => {
    mockAssignments = superadminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await screen.findByRole("tab", { name: "Registration" });
    fireEvent.click(screen.getByRole("tab", { name: "Registration" }));

    await screen.findByRole("switch", { name: "Waiting list" });
    const panel = screen.getByRole("tabpanel", { name: "Registration" });
    const titles = Array.from(panel.querySelectorAll(".at-card__title")).map((node) => node.textContent);
    expect(titles).toEqual(["Access method", "Company SSO", "Form", "Handling requests"]);
    expect(within(panel).queryByLabelText("Own address")).toBeNull();
  });

  it.each([
    ["a superadmin", superadminAssignments, false],
    ["an organisation administrator", orgAdminAssignments, true],
  ])("opens from a deep link ?tab=registration for %s, with the access method %s", async (_who, assignments, readOnly) => {
    mockAssignments = assignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings("/admin/events/evt-1/settings?tab=registration");

    await screen.findByRole("switch", { name: "Waiting list" });
    expect(screen.getByRole("tab", { name: "Registration" }).getAttribute("aria-selected")).toBe("true");
    expect(isOff(screen.getByLabelText("Claim name"))).toBe(true);
    expect(isOff(screen.getByRole("radio", { name: "Link" }))).toBe(readOnly);
    expect(screen.queryAllByText("Only a superadmin can change this.").length > 0).toBe(readOnly);
    expect(vi.mocked(fetchRegistrationReturnAddresses).mock.calls.length > 0).toBe(!readOnly);
  });

  it("counts an unsaved form change as an unsaved change of the page for an organisation administrator, and a saved one as none", async () => {
    mockAssignments = orgAdminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings("/admin/events/evt-1/settings?tab=registration");
    await screen.findByRole("switch", { name: "Waiting list" });
    const leave = () => {
      const closing = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(closing);
      return closing.defaultPrevented;
    };
    expect(leave()).toBe(false);

    fireEvent.click(screen.getByRole("switch", { name: "Ask for the company" }));
    await waitFor(() => expect(leave()).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));

    await waitFor(() => expect(leave()).toBe(false));
  });

  it("counts an unsaved claim as an unsaved change of the page for a superadmin", async () => {
    mockAssignments = superadminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(fetchRegistrationSettings).mockResolvedValue({ ...registrationSettings, access_methods: ["sso"] });
    renderSettings("/admin/events/evt-1/settings?tab=registration");
    const name = (await screen.findByLabelText("Claim name")) as HTMLInputElement;
    const leave = () => {
      const closing = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(closing);
      return closing.defaultPrevented;
    };
    expect(leave()).toBe(false);

    fireEvent.change(name, { target: { value: "tid" } });
    await waitFor(() => expect(leave()).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));

    await waitFor(() => expect(leave()).toBe(false));
  });
});

describe("EventSettingsPage General tab: the card Address for guests", () => {
  it("has the field for a superadmin, under Basic information and above the Save of the tab", async () => {
    mockAssignments = superadminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();

    const field = await screen.findByLabelText("Own address");
    const basic = screen.getByLabelText("Event title");
    const save = screen.getByRole("button", { name: "Save" });
    expect(basic.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(field.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  it("shows how the address stands, with no field and no button, to an organisation administrator, and says who can change it", async () => {
    mockAssignments = orgAdminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(fetchRegistrationSettings).mockResolvedValue({
      ...registrationSettingsFixture(),
      instance_host: "admitto.example.com",
      own_address: { domain: "events.example.com", status: "ok", check_result: "ok", verified: true, checked_at: null },
    });
    renderSettings();

    await screen.findByText("Only a superadmin can change this.");
    const card = screen.getByText("Address for guests", { selector: ".at-card__title" }).closest(".at-card") as HTMLElement;
    expect(within(card).getByText("events.example.com: Working")).toBeTruthy();
    expect(within(card).getByText("Only a superadmin can change this.")).toBeTruthy();
    expect(within(card).queryByLabelText("Own address")).toBeNull();
    expect(within(card).queryByRole("button")).toBeNull();
  });

  it("counts a running request of the card as busy, so that the page is not left under it", async () => {
    mockAssignments = superadminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(saveCustomDomain).mockReturnValue(new Promise(() => undefined));
    renderSettings();
    const field = await screen.findByLabelText("Own address");
    const leave = () => {
      const closing = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(closing);
      return closing.defaultPrevented;
    };
    expect(leave()).toBe(false);

    fireEvent.change(field, { target: { value: "events.example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Set address" }));

    await waitFor(() => expect(leave()).toBe(true));
  });

  it("shows the address as set, not checked yet, once it is saved", async () => {
    mockAssignments = superadminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(saveCustomDomain).mockResolvedValue({
      custom_domain: "events.example.com",
      custom_domain_status: "unchecked",
      custom_domain_check_result: null,
      custom_domain_verified_at: null,
      custom_domain_checked_at: null,
    });
    renderSettings();
    const field = await screen.findByLabelText("Own address");

    fireEvent.change(field, { target: { value: "events.example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Set address" }));

    await waitFor(() => expect(saveCustomDomain).toHaveBeenCalledWith("evt-1", "events.example.com"));
    expect(await screen.findByText("events.example.com: Not checked yet")).toBeTruthy();
  });

  it("reads the settings and the return addresses of the Registration tab again when the address is saved, and keeps what is typed there", async () => {
    mockAssignments = superadminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(saveCustomDomain).mockResolvedValue({
      custom_domain: "events.example.com",
      custom_domain_status: "unchecked",
      custom_domain_check_result: null,
      custom_domain_verified_at: null,
      custom_domain_checked_at: null,
    });
    renderSettings("/admin/events/evt-1/settings?tab=registration");
    await screen.findByRole("switch", { name: "Waiting list" });
    fireEvent.click(screen.getByRole("switch", { name: "Ask for the company" }));
    const leave = () => {
      const closing = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(closing);
      return closing.defaultPrevented;
    };
    await waitFor(() => expect(leave()).toBe(true));
    fireEvent.click(screen.getByRole("tab", { name: "General" }));
    const field = await screen.findByLabelText("Own address");
    const settingsReads = vi.mocked(fetchRegistrationSettings).mock.calls.length;
    const addressReads = vi.mocked(fetchRegistrationReturnAddresses).mock.calls.length;

    fireEvent.change(field, { target: { value: "events.example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Set address" }));

    expect(await screen.findByText("events.example.com: Not checked yet")).toBeTruthy();
    // The card of the address reads once more, and so does the Registration tab: the settings and the return addresses.
    await waitFor(() => expect(vi.mocked(fetchRegistrationReturnAddresses).mock.calls.length).toBeGreaterThan(addressReads));
    expect(vi.mocked(fetchRegistrationSettings).mock.calls.length).toBeGreaterThanOrEqual(settingsReads + 1);
    expect(leave()).toBe(true);
    fireEvent.click(screen.getByRole("tab", { name: "Registration" }));
    expect((screen.getByRole("switch", { name: "Ask for the company" }) as HTMLInputElement).checked).toBe(true);
  });

  it("says the event has no address of its own when it has none", async () => {
    mockAssignments = orgAdminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();

    expect(await screen.findByText(/no address of its own/)).toBeTruthy();
  });
});

describe("EventSettingsPage Mailing tab (superadmin-only)", () => {
  it("shows the Mailing tab for superadmin", async () => {
    mockAssignments = superadminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await screen.findByRole("tab", { name: "Mailing" });
    fireEvent.click(screen.getByRole("tab", { name: "Mailing" }));
    expect(await screen.findByRole("radio", { name: "Organization" })).toBeTruthy();
  });

  it("hides the Mailing tab entirely for a non-superadmin org admin", async () => {
    mockAssignments = orgAdminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await screen.findByRole("tab", { name: "General" });
    expect(screen.queryByRole("tab", { name: "Mailing" })).toBeNull();
  });

  it("falls back to General when a non-superadmin deep-links ?tab=mail directly", async () => {
    mockAssignments = orgAdminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings("/admin/events/evt-1/settings?tab=mail");
    await screen.findByLabelText("Event title");
    expect(screen.getByRole("tab", { name: "General" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByRole("radio", { name: "Organization" })).toBeNull();
  });
});

describe("EventSettingsPage Mail tab — one shared Save/Reset for transport + bounce", () => {
  // Regression coverage: the Mail tab used to render a Save/Reset footer inside
  // EventMailSettingsCard *in addition to* a hoisted page-header Save button — two ways to
  // save the same form. Bounce detection later added a second footer. The pair now lives
  // exactly once, at the bottom of the Mail tab (transport + bounce share it) — the page
  // header has no per-tab Save/Reset at all. The "Organization" / "Dedicated" mode toggle
  // lives in the card's header instead (moved there from the card body).
  async function openMailTab() {
    await screen.findByRole("tab", { name: "Mailing" });
    fireEvent.click(screen.getByRole("tab", { name: "Mailing" }));
    await screen.findByRole("radio", { name: "Organization" });
  }

  it("shows exactly one Save button and one Reset button", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await openMailTab();

    expect(screen.getAllByRole("button", { name: "Save" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Reset" })).toHaveLength(1);
  });

  it("shows an Unsaved changes indicator only once the mail draft is dirty", async () => {
    // Matches the instance-level Mail transport panel's own SettingsFooter (shared
    // component) — Save/Reset stay clickable throughout, "Unsaved changes" is the signal.
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await openMailTab();

    expect(screen.queryByText("Unsaved changes")).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "Dedicated" }));

    expect(screen.getByText("Unsaved changes")).toBeTruthy();
  });

  it("clicking the Mail tab Save button drives the mail card's own save flow", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(fetchEventMailSettings).mockResolvedValue(dedicatedMailSettingsResponse());
    renderSettings();
    await openMailTab();
    expect(
      screen.getByRole("radio", { name: "Dedicated" }).getAttribute("aria-checked"),
    ).toBe("true");

    // Switching back to "Organization" is destructive (drops the dedicated override),
    // so saving it goes through EventMailSettingsCard's own ConfirmDialog rather than an
    // immediate save.
    fireEvent.click(screen.getByRole("radio", { name: "Organization" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.getByText(/Revert to organization mail/)).toBeTruthy();
  });

  it("does not open Revert when saving bounce-only edits while already on organization mail", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await openMailTab();
    await screen.findByText("Bounce detection");

    fireEvent.change(screen.getByLabelText("IMAP host"), {
      target: { value: "imap.example.com" },
    });
    expect(screen.getByText("Unsaved changes")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(saveEventBounceIngestSettings).toHaveBeenCalled());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText(/Revert to organization mail/)).toBeNull();
  });

  it("still saves bounce when mail Save opens Revert confirm", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    vi.mocked(fetchEventMailSettings).mockResolvedValue(dedicatedMailSettingsResponse());
    renderSettings();
    await openMailTab();
    await screen.findByText("Bounce detection");

    fireEvent.click(screen.getByRole("radio", { name: "Organization" }));
    fireEvent.change(screen.getByLabelText("IMAP host"), {
      target: { value: "imap.example.com" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.getByText(/Revert to organization mail/)).toBeTruthy();
    await waitFor(() => expect(saveEventBounceIngestSettings).toHaveBeenCalled());
  });

  it("does not open Revert when Save is clicked with nothing dirty on organization mail", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await openMailTab();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText(/Revert to organization mail/)).toBeNull();
    expect(saveEventBounceIngestSettings).not.toHaveBeenCalled();
  });

  it("clicking the Mail tab Reset button reverts the mail draft", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await openMailTab();

    fireEvent.click(screen.getByRole("radio", { name: "Dedicated" }));
    expect(
      screen.getByRole("radio", { name: "Dedicated" }).getAttribute("aria-checked"),
    ).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Reset" }));

    expect(
      screen.getByRole("radio", { name: "Organization" }).getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("keeps the General tab's own Save/Reset footer unaffected by the Mail draft", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await screen.findByLabelText("Event title");

    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reset" })).toBeTruthy();
    expect(screen.queryByText(/Unsaved changes/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "Summit 2" } });
    expect(screen.getByText(/Unsaved changes/)).toBeTruthy();
  });
});

describe("EventSettingsPage — delete event (#395)", () => {
  async function openDangerZone() {
    await screen.findByRole("tab", { name: "Danger zone" });
    fireEvent.click(screen.getByRole("tab", { name: "Danger zone" }));
  }

  it("renders Delete event disabled for an active event with activity (archiving is not required)", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      is_deletable: false,
      deletion_blockers: ["attendees", "pinned_note"],
    });
    renderSettings();
    await openDangerZone();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Delete event/ })).toBeTruthy();
    });
    const button = screen.getByRole("button", { name: /Delete event/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    const describedBy = button.getAttribute("aria-describedby");
    expect(document.getElementById(describedBy!)?.textContent).toBe(
      "Still blocking delete: attendees, pinned note.",
    );
    const deleteItem = button.closest(".danger-zone__item");
    expect(deleteItem?.querySelector(".danger-zone__desc")?.textContent).toBe(
      "Still blocking delete: attendees, pinned note.",
    );
  });

  it("renders Delete event enabled for a superadmin on an active, empty event", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      is_deletable: true,
      deletion_blockers: [],
    });
    renderSettings();
    await openDangerZone();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Delete event/ })).toBeTruthy();
    });
    const button = screen.getByRole("button", { name: /Delete event/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(
      screen.getByText(
        /Permanently deletes this event and everything in it\. This can't be undone\./,
      ),
    ).toBeTruthy();
  });

  it("renders Delete event disabled for an archived event that still has activity", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...archivedEvent,
      is_deletable: false,
      deletion_blockers: ["custom_items", "contacts"],
    });
    renderSettings("/admin/events/evt-2/settings");
    await openDangerZone();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Delete event/ })).toBeTruthy();
    });
    const button = screen.getByRole("button", { name: /Delete event/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    const describedBy = button.getAttribute("aria-describedby");
    expect(document.getElementById(describedBy!)?.textContent).toBe(
      "Still blocking delete: custom items, contacts.",
    );
    const deleteItem = button.closest(".danger-zone__item");
    expect(deleteItem?.querySelector(".danger-zone__desc")?.textContent).toBe(
      "Still blocking delete: custom items, contacts.",
    );
  });

  it("falls back to generic delete copy when not deletable without named blockers", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      is_deletable: false,
      deletion_blockers: [],
    });
    renderSettings();
    await openDangerZone();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Delete event/ })).toBeTruthy();
    });
    const button = screen.getByRole("button", { name: /Delete event/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    const fallback =
      "This event still has content that must be cleared before it can be permanently deleted.";
    const describedBy = button.getAttribute("aria-describedby");
    expect(document.getElementById(describedBy!)?.textContent).toBe(fallback);
    const deleteItem = button.closest(".danger-zone__item");
    expect(deleteItem?.querySelector(".danger-zone__desc")?.textContent).toBe(fallback);
  });

  it("labels unknown deletion blockers with spaced words", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      is_deletable: false,
      deletion_blockers: ["future_blocker_type"],
    });
    renderSettings();
    await openDangerZone();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Delete event/ })).toBeTruthy();
    });
    const button = screen.getByRole("button", { name: /Delete event/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    const describedBy = button.getAttribute("aria-describedby");
    expect(document.getElementById(describedBy!)?.textContent).toBe(
      "Still blocking delete: future blocker type.",
    );
  });

  it("renders Delete event enabled for a superadmin on an archived, empty event", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...archivedEvent,
      is_deletable: true,
      deletion_blockers: [],
    });
    renderSettings("/admin/events/evt-2/settings");
    await openDangerZone();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Delete event/ })).toBeTruthy();
    });
    const button = screen.getByRole("button", { name: /Delete event/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(
      screen.getByText(
        /Permanently deletes this event and everything in it\. This can't be undone\./,
      ),
    ).toBeTruthy();
  });

  it("disables Delete event for a non-superadmin org admin, even on a deletable archived event", async () => {
    mockAssignments = orgAdminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...archivedEvent,
      is_deletable: true,
    });
    renderSettings("/admin/events/evt-2/settings");
    await openDangerZone();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Delete event/ })).toBeTruthy();
    });
    const button = screen.getByRole("button", { name: /Delete event/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    const describedBy = button.getAttribute("aria-describedby");
    expect(document.getElementById(describedBy!)?.textContent).toBe("Superadmin only");
  });

  it("gates the confirm button on typing the exact event title, then deletes and navigates to /admin", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...archivedEvent,
      title: "Summit 2026",
      is_deletable: true,
    });
    vi.mocked(deleteEvent).mockResolvedValueOnce(undefined);
    renderSettings("/admin/events/evt-2/settings");
    await openDangerZone();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Delete event/ })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Delete event/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Permanently delete this event/)).toBeTruthy();

    const confirmButton = within(dialog).getByRole("button", {
      name: "Delete",
    }) as HTMLButtonElement;
    const input = within(dialog).getByLabelText('Type the event title to confirm: "Summit 2026"');
    expect(confirmButton.disabled).toBe(true);

    fireEvent.change(input, { target: { value: "Summit" } });
    expect(confirmButton.disabled).toBe(true);

    fireEvent.change(input, { target: { value: "Summit 2026" } });
    expect(confirmButton.disabled).toBe(false);

    fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(deleteEvent).toHaveBeenCalledWith("evt-2");
    });
    await waitFor(() => {
      expect(screen.getByText("events picker")).toBeTruthy();
    });
  });

  it("keeps the dialog open and shows the failure reason inline, not just as a toast", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...archivedEvent,
      title: "Summit 2026",
      is_deletable: true,
    });
    const { ApiError } = await import("../../src/api/client.js");
    vi.mocked(deleteEvent).mockRejectedValueOnce(new ApiError(409, "event_not_deletable"));
    renderSettings("/admin/events/evt-2/settings");
    await openDangerZone();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Delete event/ })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Delete event/ }));
    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByLabelText('Type the event title to confirm: "Summit 2026"');
    fireEvent.change(input, { target: { value: "Summit 2026" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(deleteEvent).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByText("events picker")).toBeNull();
    expect(within(screen.getByRole("dialog")).getByRole("alert")).toBeTruthy();
  });

  it("clears the delete error when the dialog is cancelled and reopened", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...archivedEvent,
      title: "Summit 2026",
      is_deletable: true,
    });
    const { ApiError } = await import("../../src/api/client.js");
    vi.mocked(deleteEvent).mockRejectedValueOnce(new ApiError(409, "event_not_deletable"));
    renderSettings("/admin/events/evt-2/settings");
    await openDangerZone();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Delete event/ })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Delete event/ }));
    let dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText('Type the event title to confirm: "Summit 2026"'), {
      target: { value: "Summit 2026" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(within(screen.getByRole("dialog")).getByRole("alert")).toBeTruthy();
    });

    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Delete event/ }));
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });
});

describe("EventSettingsPage — revoke all check-ins / items issued (Danger Zone follow-up)", () => {
  async function openDangerZone() {
    await screen.findByRole("tab", { name: "Danger zone" });
    fireEvent.click(screen.getByRole("tab", { name: "Danger zone" }));
  }

  // The Revoke dialogs' confirm buttons stay disabled for 10s after opening (see
  // ConfirmDialog's confirmDelaySeconds — an "arm before confirming" pause). Fake-timers a
  // tightly scoped window around just the open+arm step so tests don't wait 10 real seconds
  // each, while everything before/after (fetch mocks, toasts) still runs on real timers.
  async function openAndArmRevokeDialog(triggerName: string) {
    const triggerButton = await screen.findByRole("button", { name: triggerName });
    vi.useFakeTimers();
    fireEvent.click(triggerButton);
    const dialog = screen.getByRole("dialog");
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    vi.useRealTimers();
    return dialog;
  }

  it("disables Revoke all check-ins with a zero-activity message when admitted_count is 0", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, admitted_count: 0 });
    renderSettings();
    await openDangerZone();
    const button = (await screen.findByRole("button", {
      name: "Revoke all check-ins",
    })) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText("No attendees are currently checked in.")).toBeTruthy();
    const describedBy = button.getAttribute("aria-describedby");
    expect(document.getElementById(describedBy!)?.textContent).toBe("No check-ins to revoke");
  });

  it("shows 'Superadmin only' on Revoke all check-ins for an org admin, even with admitted attendees", async () => {
    mockAssignments = orgAdminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, admitted_count: 1 });
    renderSettings();
    await openDangerZone();
    const button = (await screen.findByRole("button", {
      name: "Revoke all check-ins",
    })) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    const describedBy = button.getAttribute("aria-describedby");
    expect(document.getElementById(describedBy!)?.textContent).toBe("Superadmin only");
  });

  it("describes Delete event as blocked by cleared content when no specific blockers remain", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      is_deletable: false,
      deletion_blockers: undefined,
    });
    renderSettings();
    await openDangerZone();
    expect(
      screen.getAllByText("This event still has content that must be cleared before it can be permanently deleted.").length,
    ).toBeGreaterThan(0);
  });

  it("enables Revoke all check-ins for a superadmin with admitted attendees", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, admitted_count: 1 });
    renderSettings();
    await openDangerZone();
    const button = (await screen.findByRole("button", {
      name: "Revoke all check-ins",
    })) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(
      screen.getByText(
        "Reverses check-in for all 1 currently checked-in attendee. They can check in again afterwards.",
      ),
    ).toBeTruthy();
  });

  // Regression: bulk revoke actions reload this page's data on success (to refresh their own
  // live counts), which silently discards unsaved edits elsewhere on the page - warn about that
  // inline in the confirm dialog rather than let it vanish with no trace (bot review; PO: leave
  // the underlying discard-on-reload behavior as-is, consistent with Archive/Unarchive, but add
  // the warning so it's not silent).
  it("warns in the Revoke all check-ins dialog when the page has unsaved changes elsewhere", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, admitted_count: 1 });
    renderSettings();
    await screen.findByLabelText("Event title");
    fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "Summit 2027" } });

    fireEvent.click(screen.getByRole("tab", { name: "Danger zone" }));
    fireEvent.click(await screen.findByRole("button", { name: "Revoke all check-ins" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(/You also have unsaved changes elsewhere on this page/),
    ).toBeTruthy();
  });

  it("does not warn in the Revoke all check-ins dialog when the page has no unsaved changes", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, admitted_count: 1 });
    renderSettings();
    await openDangerZone();
    fireEvent.click(await screen.findByRole("button", { name: "Revoke all check-ins" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText(/unsaved changes/)).toBeNull();
  });

  it("disables Revoke all check-ins for a non-superadmin org admin despite admitted attendees", async () => {
    mockAssignments = orgAdminAssignments;
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, admitted_count: 3 });
    renderSettings();
    await openDangerZone();
    const button = (await screen.findByRole("button", {
      name: "Revoke all check-ins",
    })) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    const describedBy = button.getAttribute("aria-describedby");
    expect(document.getElementById(describedBy!)?.textContent).toBe("Superadmin only");
  });

  it("disables Revoke all items issued with a zero-activity message when issued_items_count is 0", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, issued_items_count: 0 });
    renderSettings();
    await openDangerZone();
    const button = (await screen.findByRole("button", {
      name: "Revoke all items issued",
    })) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText("No items have been issued yet.")).toBeTruthy();
  });

  it("enables Revoke all items issued for a superadmin with issued items", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, issued_items_count: 4 });
    renderSettings();
    await openDangerZone();
    const button = (await screen.findByRole("button", {
      name: "Revoke all items issued",
    })) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(
      screen.getByText(
        "Resets all 4 issued items back to pending, for every attendee. They can be handed out again afterwards.",
      ),
    ).toBeTruthy();
  });

  it("disables both revoke rows once the event is archived, even with real counts", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...archivedEvent,
      admitted_count: 2,
      issued_items_count: 4,
    });
    renderSettings("/admin/events/evt-2/settings");
    await openDangerZone();
    const checkinsButton = (await screen.findByRole("button", {
      name: "Revoke all check-ins",
    })) as HTMLButtonElement;
    const itemsButton = screen.getByRole("button", {
      name: "Revoke all items issued",
    }) as HTMLButtonElement;
    expect(checkinsButton.disabled).toBe(true);
    expect(itemsButton.disabled).toBe(true);
    for (const button of [checkinsButton, itemsButton]) {
      const describedBy = button.getAttribute("aria-describedby");
      expect(document.getElementById(describedBy!)?.textContent).toBe(ARCHIVED_ACTION_TOOLTIP);
    }
  });

  it("confirms and revokes all check-ins, showing a pluralized success toast and reloading", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, admitted_count: 3 });
    vi.mocked(revokeAllCheckIns).mockResolvedValueOnce({ revokedCount: 3 });
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, admitted_count: 0 });
    renderSettings();
    await openDangerZone();
    const dialog = await openAndArmRevokeDialog("Revoke all check-ins");

    expect(
      within(dialog).getByText(
        "This will revoke check-in for 3 attendees. They can check in again afterwards.",
      ),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await waitFor(() => {
      expect(revokeAllCheckIns).toHaveBeenCalledWith("evt-1");
    });
    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Revoked check-in for 3 attendees/);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => {
      expect(screen.getByText("No attendees are currently checked in.")).toBeTruthy();
    });
  });

  it("does not mention inactive wallet passes in the archive dialog when there are none", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, wallet_passes_managed_at_provider_count: 0 });
    renderSettings();
    await openDangerZone();
    fireEvent.click(await screen.findByRole("button", { name: "Archive event" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText(/still at the wallet service/)).toBeNull();
  });

  it("names how many inactive wallet passes are still at the wallet service, in the archive dialog", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, wallet_passes_managed_at_provider_count: 3 });
    renderSettings();
    await openDangerZone();
    fireEvent.click(await screen.findByRole("button", { name: "Archive event" }));

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(/3 inactive wallet passes are still at the wallet service - archiving won't remove them\./),
    ).toBeTruthy();
    expect(within(dialog).getByText(/Clean them up from Attendees first if you want them gone\./)).toBeTruthy();
  });

  it("uses singular wording for exactly one inactive wallet pass, in the archive dialog", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, wallet_passes_managed_at_provider_count: 1 });
    renderSettings();
    await openDangerZone();
    fireEvent.click(await screen.findByRole("button", { name: "Archive event" }));

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(/1 inactive wallet pass is still at the wallet service - archiving won't remove them\./),
    ).toBeTruthy();
  });

  it("closes archive confirmation without changing the event", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    renderSettings();
    await openDangerZone();
    fireEvent.click(await screen.findByRole("button", { name: "Archive event" }));

    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(archiveEvent).not.toHaveBeenCalled();
  });

  it("shows a 'No check-ins to revoke' toast when the server resolves a zero count", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, admitted_count: 1 });
    vi.mocked(revokeAllCheckIns).mockResolvedValueOnce({ revokedCount: 0 });
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, admitted_count: 0 });
    renderSettings();
    await openDangerZone();
    const dialog = await openAndArmRevokeDialog("Revoke all check-ins");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/No check-ins to revoke/);
    });
  });

  it("keeps the dialog open and shows an error inline (not a toast) when revoking check-ins fails", async () => {
    // ConfirmDialog sits above the toast stack, so a toast-only failure would render invisibly
    // behind the still-open dialog's own backdrop (bot review finding).
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, admitted_count: 2 });
    const { ApiError } = await import("../../src/api/client.js");
    vi.mocked(revokeAllCheckIns).mockRejectedValueOnce(new ApiError(500, "server_error"));
    renderSettings();
    await openDangerZone();
    const dialog = await openAndArmRevokeDialog("Revoke all check-ins");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toMatch(/Failed to revoke check-ins/);
    });
    expect(screen.queryByTestId("at-toast")).toBeNull();
    expect(screen.getByRole("dialog")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("confirms and revokes all issued items, showing a pluralized success toast and reloading", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, issued_items_count: 5 });
    vi.mocked(revokeAllItemsIssued).mockResolvedValueOnce({ revokedCount: 5 });
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, issued_items_count: 0 });
    renderSettings();
    await openDangerZone();
    const dialog = await openAndArmRevokeDialog("Revoke all items issued");

    expect(
      within(dialog).getByText(
        "This will reset 5 issued items back to pending. They can be handed out again afterwards.",
      ),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await waitFor(() => {
      expect(revokeAllItemsIssued).toHaveBeenCalledWith("evt-1");
    });
    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(
        /Reset 5 issued items back to pending/,
      );
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the dialog open and shows an error inline (not a toast) when revoking items fails", async () => {
    // Same reasoning as the revoke-check-ins failure test above.
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, issued_items_count: 2 });
    const { ApiError } = await import("../../src/api/client.js");
    vi.mocked(revokeAllItemsIssued).mockRejectedValueOnce(new ApiError(500, "server_error"));
    renderSettings();
    await openDangerZone();
    const dialog = await openAndArmRevokeDialog("Revoke all items issued");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toMatch(/Failed to revoke items/);
    });
    expect(screen.queryByTestId("at-toast")).toBeNull();
    expect(screen.getByRole("dialog")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not show a Revoke all Wallet passes placeholder (superseded by the event-wide Void active passes / Remove inactive passes actions on Attendees)", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({
      ...activeEvent,
      admitted_count: 5,
      issued_items_count: 5,
    });
    renderSettings();
    await openDangerZone();
    expect(screen.queryByRole("button", { name: "Revoke all Wallet passes" })).toBeNull();
  });
});

describe("EventSettingsPage — ticket types cross-event staleness", () => {
  const eventB = { ...activeEvent, id: "evt-2", title: "Gala Dinner" };

  const vipType: TicketTypeDto = {
    id: "tt-vip",
    key: "vip",
    label: "VIP",
    color: "purple",
    sort_order: 0,
    attendee_count: 2,
    created_at: "2026-01-01T00:00:00.000Z",
  };
  const staffType: TicketTypeDto = {
    id: "tt-staff",
    key: "staff",
    label: "Staff",
    color: "blue",
    sort_order: 0,
    attendee_count: 1,
    created_at: "2026-01-01T00:00:00.000Z",
  };

  // createMemoryRouter + RouterProvider (not the plain <MemoryRouter> the rest of this file
  // uses) so router.navigate() can change the :eventId param in place, the same way a real
  // in-app navigation from one event's settings to another's does.
  function renderSettingsRouter(entry: string) {
    return createMemoryRouter(
      [
        { path: "/admin", element: <div>events picker</div> },
        { path: "/admin/events/:eventId/settings", element: <EventSettingsPage /> },
      ],
      { initialEntries: [entry] },
    );
  }

  it("shows the loading placeholder and drops event A's ticket types while navigating to event B", async () => {
    vi.mocked(fetchEventSettings).mockImplementation((eventId: string) =>
      Promise.resolve(eventId === "evt-1" ? activeEvent : eventB),
    );
    let resolveEventBTypes!: (types: TicketTypeDto[]) => void;
    const eventBTypes = new Promise<TicketTypeDto[]>((resolve) => {
      resolveEventBTypes = resolve;
    });
    vi.mocked(fetchTicketTypes).mockImplementation((eventId: string) =>
      eventId === "evt-1" ? Promise.resolve([vipType]) : eventBTypes,
    );

    const router = renderSettingsRouter("/admin/events/evt-1/settings?tab=ticket-types");
    renderWithToast(<RouterProvider router={router} />);

    await waitFor(() => {
      expect(screen.getByDisplayValue("VIP")).toBeTruthy();
    });

    await router.navigate("/admin/events/evt-2/settings?tab=ticket-types");

    // The card must fall back to its first-load placeholder and drop event A's stale row
    // immediately on navigation, before event B's fetch has resolved.
    await waitFor(() => {
      expect(screen.getByLabelText("Loading ticket types")).toBeTruthy();
    });
    expect(screen.queryByDisplayValue("VIP")).toBeNull();

    resolveEventBTypes([staffType]);
    await waitFor(() => {
      expect(screen.getByDisplayValue("Staff")).toBeTruthy();
    });
    expect(screen.queryByLabelText("Loading ticket types")).toBeNull();
  });

  it("clears the previous event's stale ticket types when the new event's fetch fails", async () => {
    vi.mocked(fetchEventSettings).mockImplementation((eventId: string) =>
      Promise.resolve(eventId === "evt-1" ? activeEvent : eventB),
    );
    vi.mocked(fetchTicketTypes).mockImplementation((eventId: string) =>
      eventId === "evt-1" ? Promise.resolve([vipType]) : Promise.reject(new Error("network error")),
    );

    const router = renderSettingsRouter("/admin/events/evt-1/settings?tab=ticket-types");
    renderWithToast(<RouterProvider router={router} />);

    await waitFor(() => {
      expect(screen.getByDisplayValue("VIP")).toBeTruthy();
    });

    await router.navigate("/admin/events/evt-2/settings?tab=ticket-types");

    expect(await screen.findByText("Could not load ticket types")).toBeTruthy();
    expect(screen.queryByDisplayValue("VIP")).toBeNull();
  });

  it("does not let a stale refreshEventDeletionStatus response from event A overwrite event B's Danger Zone after navigating away", async () => {
    const deletableEventB = { ...eventB, is_deletable: true, deletion_blockers: [] as string[] };
    vi.mocked(fetchTicketTypes).mockResolvedValue([vipType]);
    vi.mocked(updateTicketType).mockResolvedValueOnce({ ...vipType, label: "VIP Gold" });

    // Call order: (1) initial load of event A, (2) the background refreshEventDeletionStatus
    // fired by the upcoming ticket-type edit's onChanged - held open so it resolves only after
    // navigating to event B, (3) event B's own load once the router navigates.
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    let resolveStaleRefresh!: (event: typeof activeEvent) => void;
    const staleRefresh = new Promise<typeof activeEvent>((resolve) => {
      resolveStaleRefresh = resolve;
    });
    vi.mocked(fetchEventSettings).mockImplementationOnce(() => staleRefresh);
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(deletableEventB);

    const router = renderSettingsRouter("/admin/events/evt-1/settings?tab=ticket-types");
    renderWithToast(<RouterProvider router={router} />);

    await waitFor(() => {
      expect(screen.getByDisplayValue("VIP")).toBeTruthy();
    });
    await act(async () => {
      await Promise.resolve();
    });

    const input = screen.getByDisplayValue("VIP") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "VIP Gold" } });
    fireEvent.blur(input);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(updateTicketType).toHaveBeenCalled();
    });

    await router.navigate("/admin/events/evt-2/settings?tab=ticket-types");
    await waitFor(() => {
      expect(vi.mocked(fetchEventSettings).mock.calls).toHaveLength(3);
    });

    fireEvent.click(await screen.findByRole("tab", { name: "Danger zone" }));
    await waitFor(() => {
      expect(
        screen.getByText(
          "Permanently deletes this event and everything in it. This can't be undone. Saved in the history log.",
        ),
      ).toBeTruthy();
    });
    expect(screen.getByRole("button", { name: "Delete event" }).hasAttribute("disabled")).toBe(
      false,
    );

    // Event A's held-open refresh resolves only now, after event B is already showing - it must
    // not overwrite event B's Danger Zone with event A's stale deletable/blockers snapshot.
    resolveStaleRefresh(activeEvent);
    await act(async () => {
      await Promise.resolve();
    });

    expect(
      screen.getByText(
        "Permanently deletes this event and everything in it. This can't be undone. Saved in the history log.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/Still blocking delete/)).toBeNull();
    expect(screen.getByRole("button", { name: "Delete event" }).hasAttribute("disabled")).toBe(
      false,
    );
  });

  it("keeps the later of two overlapping same-event deletion-status refreshes, even if the earlier one resolves last", async () => {
    const blockedSnapshot = { ...activeEvent, is_deletable: false, deletion_blockers: ["attendees"] as string[] };
    const clearedSnapshot = { ...activeEvent, is_deletable: true, deletion_blockers: [] as string[] };
    vi.mocked(fetchTicketTypes).mockResolvedValue([vipType]);
    vi.mocked(updateTicketType).mockResolvedValueOnce({ ...vipType, label: "VIP Gold" });
    vi.mocked(updateTicketType).mockResolvedValueOnce({ ...vipType, label: "VIP Gold 2" });

    // Call order: (1) initial load, (2) the first edit's refresh - held open so it resolves only
    // after the second edit's own refresh has already landed, (3) the second edit's refresh -
    // resolves immediately with the current, correct snapshot.
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(blockedSnapshot);
    let resolveFirstRefresh!: (event: typeof activeEvent) => void;
    const firstRefresh = new Promise<typeof activeEvent>((resolve) => {
      resolveFirstRefresh = resolve;
    });
    vi.mocked(fetchEventSettings).mockImplementationOnce(() => firstRefresh);
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(clearedSnapshot);

    const router = renderSettingsRouter("/admin/events/evt-1/settings?tab=ticket-types");
    renderWithToast(<RouterProvider router={router} />);
    await waitFor(() => {
      expect(screen.getByDisplayValue("VIP")).toBeTruthy();
    });
    await act(async () => {
      await Promise.resolve();
    });

    const saveButton = () => screen.getByRole("button", { name: "Save" });

    // First edit + Save - its own refreshEventDeletionStatus call is held open.
    const firstInput = screen.getByDisplayValue("VIP") as HTMLInputElement;
    fireEvent.change(firstInput, { target: { value: "VIP Gold" } });
    fireEvent.blur(firstInput);
    fireEvent.click(saveButton());
    await waitFor(() => {
      expect(updateTicketType).toHaveBeenCalledTimes(1);
    });

    // Second edit + Save, fired once the first Save has gone through (the button re-disables,
    // then re-enables once this new edit dirties the draft again) - its own refresh resolves
    // immediately with the current, correct snapshot.
    const secondInput = (await screen.findByDisplayValue("VIP Gold")) as HTMLInputElement;
    fireEvent.change(secondInput, { target: { value: "VIP Gold 2" } });
    fireEvent.blur(secondInput);
    await waitFor(() => {
      expect(saveButton()).toHaveProperty("disabled", false);
    });
    fireEvent.click(saveButton());
    await waitFor(() => {
      expect(updateTicketType).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(vi.mocked(fetchEventSettings).mock.calls).toHaveLength(3);
    });

    fireEvent.click(await screen.findByRole("tab", { name: "Danger zone" }));
    await waitFor(() => {
      expect(
        screen.getByText(
          "Permanently deletes this event and everything in it. This can't be undone. Saved in the history log.",
        ),
      ).toBeTruthy();
    });

    // The first edit's refresh resolves only now, after the second edit's own (fresher) refresh
    // has already landed - its stale is_deletable/deletion_blockers must not win.
    resolveFirstRefresh(blockedSnapshot);
    await act(async () => {
      await Promise.resolve();
    });

    expect(
      screen.getByText(
        "Permanently deletes this event and everything in it. This can't be undone. Saved in the history log.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/Still blocking delete/)).toBeNull();
  });
});

describe("EventSettingsPage — Wallet push history cross-event staleness (CodeRabbit)", () => {
  const eventB = { ...activeEvent, id: "evt-2", title: "Gala Dinner" };

  // Same reasoning as the ticket-types describe block above: createMemoryRouter + RouterProvider
  // so router.navigate() changes the :eventId param in place, the same way a real in-app
  // navigation from one event's settings to another's does.
  function renderSettingsRouter(entry: string) {
    return createMemoryRouter(
      [
        { path: "/admin", element: <div>events picker</div> },
        { path: "/admin/events/:eventId/settings", element: <EventSettingsPage /> },
      ],
      { initialEntries: [entry] },
    );
  }

  it("resets rows, total, and page instead of showing event A's history or requesting event B at event A's page", async () => {
    vi.mocked(fetchEventSettings).mockImplementation((eventId: string) =>
      Promise.resolve(eventId === "evt-1" ? activeEvent : eventB),
    );
    const eventARow = {
      id: "evt-1-job",
      created_at: "2026-06-07T10:00:00.000Z",
      client_timezone: null,
      reissued: 1,
      skipped: 0,
      errored: 0,
      status: "succeeded" as const,
      error: null,
      scope: null,
    };
    const eventBRow = { ...eventARow, id: "evt-2-job" };
    vi.mocked(fetchWalletPushHistory).mockImplementation((eventId: string) =>
      eventId === "evt-1"
        ? Promise.resolve({ items: [eventARow], total: 15 })
        : Promise.resolve({ items: [eventBRow], total: 1 }),
    );

    const router = renderSettingsRouter("/admin/events/evt-1/settings?tab=wallet");
    renderWithToast(<RouterProvider router={router} />);

    await waitFor(() => expect(fetchWalletPushHistory).toHaveBeenCalledWith("evt-1", 1, 10, expect.anything()));
    fireEvent.click(await screen.findByRole("button", { name: "Next" }));
    await waitFor(() => expect(fetchWalletPushHistory).toHaveBeenCalledWith("evt-1", 2, 10, expect.anything()));

    expect(screen.getByText("Page 2 of 2")).toBeTruthy();
    await router.navigate("/admin/events/evt-2/settings?tab=wallet");

    // The request for event B must be page 1, never a leftover page 2 from event A - the whole
    // point of resetting walletPushHistoryPage on eventId change.
    await waitFor(() => expect(fetchWalletPushHistory).toHaveBeenCalledWith("evt-2", 1, 10, expect.anything()));
    expect(vi.mocked(fetchWalletPushHistory).mock.calls.some((call) => call[0] === "evt-2" && call[1] === 2)).toBe(
      false,
    );
  });
});

describe("EventSettingsPage first load on the loading standard", () => {
  const placeholder = () => screen.queryByRole("status", { name: "Loading event settings" });

  it("keeps the header and the tabs from the first frame, holds the room of the open tab invisibly for 200ms, then draws its cards under their real titles", async () => {
    vi.mocked(fetchEventSettings).mockImplementation(hangUntilAborted as never);
    vi.useFakeTimers();
    renderSettings("/admin/events/evt-1/settings?tab=general");

    expect(screen.getByText("Event settings")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "General" })).toBeTruthy();
    expect(placeholder()?.className).toContain("at-loading-hold");

    await advanceTimers(200);
    expect(placeholder()?.className).not.toContain("at-loading-hold");
    expect(screen.getByText("Basic information")).toBeTruthy();
    expect(screen.queryByLabelText("Event title")).toBeNull();
    expect(placeholder()?.textContent).not.toContain("Taking longer than usual");

    await advanceTimers(7_800);
    expect(placeholder()?.textContent).toContain("Taking longer than usual");
  });

  it("draws the placeholder of the tab the address names, and the real tabs let the viewer move while it waits", async () => {
    vi.mocked(fetchEventSettings).mockImplementation(hangUntilAborted as never);
    vi.useFakeTimers();
    renderSettings("/admin/events/evt-1/settings?tab=checkin-behaviour");
    await advanceTimers(200);

    expect(screen.getByText("Check-in behaviour")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Check-in", selected: true })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Location" }));
    await advanceTimers(0);
    expect(screen.getByText("Directions & accessibility")).toBeTruthy();
  });

  it("never draws the placeholder for an answer that comes within 200ms", async () => {
    const answer = deferred<typeof activeEvent>();
    vi.mocked(fetchEventSettings).mockReturnValue(answer.promise as never);
    vi.useFakeTimers();
    renderSettings();

    await advanceTimers(100);
    await act(async () => answer.resolve(activeEvent));
    expect(placeholder()).toBeNull();
    expect(screen.getByLabelText("Event title")).toBeTruthy();
  });

  it("ends in an error with a Retry after 30 seconds instead of a placeholder that never stops, and does not also toast", async () => {
    vi.mocked(fetchEventSettings).mockImplementation(hangUntilAborted as never);
    vi.useFakeTimers();
    renderSettings();

    await advanceTimers(30_000);
    await advanceTimers(0);
    expect(placeholder()).toBeNull();
    expect(screen.getByText("Could not load event settings")).toBeTruthy();
    expect(screen.getByText(/The server did not answer in time/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.queryByTestId("at-toast")).toBeNull();
    expect(screen.getByRole("tab", { name: "General" })).toBeTruthy();
  });

  it("shows a failed first load as an error with a Retry, not as a blank page behind a toast", async () => {
    vi.mocked(fetchEventSettings).mockRejectedValueOnce(new Error("network down"));
    vi.useFakeTimers();
    renderSettings();
    await advanceTimers(0);

    expect(screen.getByRole("alert").textContent).toContain("Could not load event settings");
    expect(screen.queryByLabelText("Event title")).toBeNull();
    expect(screen.queryByTestId("at-toast")).toBeNull();
  });

  it("keeps the error on screen with a busy Retry until the answer is in, then shows the page and moves the focus to its tab panel", async () => {
    vi.mocked(fetchEventSettings).mockRejectedValueOnce(new Error("network down"));
    vi.useFakeTimers();
    renderSettings();
    await advanceTimers(0);

    const retry = screen.getByRole("button", { name: "Retry" });
    retry.focus();
    const answer = deferred<typeof activeEvent>();
    vi.mocked(fetchEventSettings).mockReturnValueOnce(answer.promise as never);
    fireEvent.click(retry);
    await advanceTimers(0);

    expect(screen.getByRole("button", { name: "Retry" })).toBe(retry);
    expect(retry.getAttribute("aria-busy")).toBe("true");
    expect(isOff(retry)).toBe(true);
    expect(retry.hasAttribute("disabled")).toBe(false);
    expect(placeholder()).toBeNull();
    fireEvent.click(retry);
    expect(vi.mocked(fetchEventSettings)).toHaveBeenCalledTimes(2);

    await act(async () => answer.resolve(activeEvent));
    await advanceTimers(0);
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.getByLabelText("Event title")).toBeTruthy();
    expect(document.activeElement?.getAttribute("role")).toBe("tabpanel");
  });

  it("leaves the focus alone when the Retry that worked was not the focused control", async () => {
    vi.mocked(fetchEventSettings).mockRejectedValueOnce(new Error("network down"));
    vi.useFakeTimers();
    renderSettings();
    await advanceTimers(0);

    const generalTab = screen.getByRole("tab", { name: "General" });
    generalTab.focus();
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    // A click that does not focus the button (some browsers), while the focus is on a tab.
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await advanceTimers(500);

    expect(screen.getByLabelText("Event title")).toBeTruthy();
    expect(document.activeElement).toBe(generalTab);
  });

  it("leaves the focus alone when something else has taken it by the time the Retry that held it is gone", async () => {
    vi.mocked(fetchEventSettings).mockRejectedValueOnce(new Error("network down"));
    vi.useFakeTimers();
    renderSettings();
    await advanceTimers(0);

    const retry = screen.getByRole("button", { name: "Retry" });
    retry.focus();
    const generalTab = screen.getByRole("tab", { name: "General" });
    // A browser drops the focus of a removed element on <body>; here a tab takes it, in the same commit.
    const removeChild = Element.prototype.removeChild;
    const spy = vi.spyOn(Element.prototype, "removeChild").mockImplementation(function (this: Element, child: Node) {
      const removed = removeChild.call(this, child);
      if (child.contains(retry)) generalTab.focus();
      return removed;
    } as never);
    try {
      vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
      fireEvent.click(retry);
      await advanceTimers(500);

      expect(screen.getByLabelText("Event title")).toBeTruthy();
      expect(document.activeElement).toBe(generalTab);
    } finally {
      spy.mockRestore();
    }
  });

  it("does not pull the focus to the page when it was on nothing (a click that did not focus the Retry) while the Retry worked", async () => {
    vi.mocked(fetchEventSettings).mockRejectedValueOnce(new Error("network down"));
    vi.useFakeTimers();
    renderSettings();
    await advanceTimers(0);

    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await advanceTimers(500);

    expect(screen.getByLabelText("Event title")).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
  });

  it("moves the focus to Back when the Retry that was focused ends in Event not found", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    vi.mocked(fetchEventSettings).mockRejectedValueOnce(new Error("network down"));
    vi.useFakeTimers();
    renderSettings();
    await advanceTimers(0);

    const retry = screen.getByRole("button", { name: "Retry" });
    retry.focus();
    vi.mocked(fetchEventSettings).mockRejectedValueOnce(new ApiError(404, "not_found", "not_found"));
    fireEvent.click(retry);
    await advanceTimers(500);

    expect(screen.getByText("Event not found")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Back" }));
  });

  it.each([404, 403])("still says Event not found for a %i and offers Back, not a Retry", async (status) => {
    const { ApiError } = await import("../../src/api/client.js");
    vi.mocked(fetchEventSettings).mockRejectedValueOnce(new ApiError(status, "not_found", "not_found"));
    renderSettings();

    expect(await screen.findByText("Event not found")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
  });

  it.each([
    ["general", "Basic information"],
    ["location", "Address"],
    ["ticket-types", "Ticket types"],
    ["images", "Event logo"],
    ["checkin-behaviour", "Check-in behaviour"],
    ["mail", "Bounce detection"],
    ["wallet", "Wallet"],
    ["danger-zone", "Danger zone"],
  ])("draws the cards of the %s tab as the placeholder while the event is read, under the real tab strip", async (tab, title) => {
    vi.mocked(fetchEventSettings).mockImplementation(hangUntilAborted as never);
    vi.useFakeTimers();
    renderSettings(`/admin/events/evt-1/settings?tab=${tab}`);
    await advanceTimers(200);

    expect(within(placeholder()!).getAllByText(title).length).toBeGreaterThan(0);
    expect(screen.getByRole("tab", { selected: true })).toBeTruthy();
  });

  it("does not offer the superadmin-only tabs, nor draw their placeholder, to an organisation admin", async () => {
    mockAssignments = orgAdminAssignments;
    vi.mocked(fetchEventSettings).mockImplementation(hangUntilAborted as never);
    vi.useFakeTimers();
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await advanceTimers(200);

    expect(screen.queryByRole("tab", { name: "Wallet" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Mailing" })).toBeNull();
    expect(screen.getByRole("tab", { name: "General", selected: true })).toBeTruthy();
    expect(within(placeholder()!).getAllByText("Basic information").length).toBeGreaterThan(0);
  });

  it("keeps the page on screen and only toasts when the reload after an action fails", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce(activeEvent).mockRejectedValueOnce(new Error("network down"));
    vi.mocked(archiveEvent).mockResolvedValue(undefined as never);
    renderSettings("/admin/events/evt-1/settings?tab=danger-zone");

    fireEvent.click(await screen.findByRole("button", { name: "Archive event" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Archive" }));

    await waitFor(() => expect(vi.mocked(fetchEventSettings)).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Could not load event settings")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Danger zone" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("starts a fresh page for another event, with its own placeholder, instead of the previous event's form", async () => {
    vi.mocked(fetchEventSettings).mockImplementation(((id: string) =>
      id === "evt-1" ? Promise.resolve(activeEvent) : new Promise(() => {})) as never);
    const router = createMemoryRouter(
      [{ path: "/admin/events/:eventId/settings", element: <EventSettingsPage /> }],
      { initialEntries: ["/admin/events/evt-1/settings"] },
    );
    renderWithToast(<RouterProvider router={router} />);
    expect(await screen.findByDisplayValue("Summit")).toBeTruthy();

    await act(async () => {
      await router.navigate("/admin/events/evt-3/settings");
    });
    expect(screen.queryByDisplayValue("Summit")).toBeNull();
    expect(placeholder()).not.toBeNull();
  });
});

describe("EventSettingsPage Danger zone: Export personal data", () => {
  it("disables Export personal data, with the reason in the row, when the event has no attendees", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, exportable_attendee_count: 0 });
    renderSettings("/admin/events/evt-1/settings?tab=danger-zone");
    const button = (await screen.findByRole("button", { name: "Export personal data" })) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText("This event has no attendees yet.")).toBeTruthy();
    expect(screen.queryByText(/Downloads every attendee/)).toBeNull();
    expect(document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
      "No attendees to export",
    );
  });

  it("keeps Export personal data on, with the download sentence, when the event has attendees", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValueOnce({ ...activeEvent, exportable_attendee_count: 2 });
    renderSettings("/admin/events/evt-1/settings?tab=danger-zone");
    const button = (await screen.findByRole("button", { name: "Export personal data" })) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(screen.getByText(/Downloads every attendee/)).toBeTruthy();
  });

  it("shows the button busy, as 'Exporting…', while the file is made: it keeps its focus and ignores a second click", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValue(activeEvent);
    const file = deferred<Response>();
    vi.mocked(exportEventPii).mockReturnValue(file.promise);
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:x"), revokeObjectURL: vi.fn() }));
    renderSettings("/admin/events/evt-1/settings?tab=danger-zone");

    const button = await screen.findByRole("button", { name: "Export personal data" });
    button.focus();
    fireEvent.click(button);

    const busy = await screen.findByRole("button", { name: "Exporting…" });
    expect(busy).toBe(button);
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect(busy.hasAttribute("disabled")).toBe(false);
    expect(document.activeElement).toBe(busy);
    fireEvent.click(busy);
    expect(vi.mocked(exportEventPii)).toHaveBeenCalledTimes(1);

    await act(async () => file.resolve(new Response("a,b", { headers: { "Content-Disposition": 'attachment; filename="x.csv"' } })));
    const idle = await screen.findByRole("button", { name: "Export personal data" });
    expect(idle.getAttribute("aria-busy")).toBeNull();
    expect(document.activeElement).toBe(idle);
  });
});

describe("EventSettingsPage Wallet tab on the loading standard", () => {
  const historyPlaceholder = () => screen.queryByRole("status", { name: "Loading wallet push history" });
  const row = (id: string) => ({
    id,
    created_at: "2026-06-07T10:00:00.000Z",
    reissued: 1,
    skipped: 0,
    errored: 0,
    status: "succeeded" as const,
    error: null,
    scope: null,
    client_timezone: null,
  });

  it("shows the Test connection button busy as 'Testing…', with its focus kept, and ignores a second click", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValue({ ...activeEvent, wallet_template_id: "tmpl-1" });
    const probe = deferred<{ ok: boolean; message?: string }>();
    vi.mocked(testWalletConnection).mockReturnValue(probe.promise as never);
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await waitFor(() => expect(document.getElementById("event-wallet-template-id")).toBeTruthy());
    const test = screen.getByRole("button", { name: "Test connection" });
    test.focus();

    fireEvent.click(test);
    const busy = await screen.findByRole("button", { name: "Testing…" });
    expect(busy).toBe(test);
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect(busy.hasAttribute("disabled")).toBe(false);
    expect(document.activeElement).toBe(busy);
    fireEvent.click(busy);
    expect(testWalletConnection).toHaveBeenCalledTimes(1);

    await act(async () => probe.resolve({ ok: true, message: "Connected." }));
    expect(screen.getByRole("button", { name: "Test connection" }).getAttribute("aria-busy")).toBeNull();
  });

  it("holds the history's room for 200ms, draws rows of placeholders after, and says it is taking longer after 8 seconds", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValue(activeEvent);
    vi.mocked(fetchWalletPushHistory).mockImplementation(hangUntilAborted as never);
    vi.useFakeTimers();
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await advanceTimers(0);

    expect(historyPlaceholder()?.className).toContain("at-loading-hold");
    await advanceTimers(200);
    expect(historyPlaceholder()?.className).not.toContain("at-loading-hold");
    expect(screen.getByText("Wallet push history")).toBeTruthy();
    await advanceTimers(7_800);
    expect(historyPlaceholder()?.textContent).toContain("Taking longer than usual");
  });

  it("ends in an error with a Retry after 30 seconds, and the Retry stays on screen, busy, until the answer is in", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValue(activeEvent);
    vi.mocked(fetchWalletPushHistory).mockImplementationOnce(hangUntilAborted as never);
    vi.useFakeTimers();
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    await advanceTimers(30_000);
    await advanceTimers(0);

    expect(screen.getByText("Could not load wallet push history")).toBeTruthy();
    expect(screen.getByText(/The server did not answer in time/)).toBeTruthy();
    const retry = screen.getByRole("button", { name: "Retry" });
    const answer = deferred<{ items: ReturnType<typeof row>[]; total: number }>();
    vi.mocked(fetchWalletPushHistory).mockReturnValueOnce(answer.promise as never);
    fireEvent.click(retry);
    await advanceTimers(0);
    expect(screen.getByRole("button", { name: "Retry" })).toBe(retry);
    expect(retry.getAttribute("aria-busy")).toBe("true");
    expect(historyPlaceholder()).toBeNull();

    await act(async () => answer.resolve({ items: [row("job-1")], total: 1 }));
    await advanceTimers(0);
    expect(screen.queryByText("Could not load wallet push history")).toBeNull();
    expect(screen.getByText("Showing 1–1 of 1")).toBeTruthy();
  });

  it("keeps the rows on screen, blocked, and the pager busy but focusable, while the next page is on its way", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValue(activeEvent);
    vi.mocked(fetchWalletPushHistory).mockResolvedValueOnce({ items: [row("job-1")], total: 25 } as never);
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    const next = await screen.findByRole("button", { name: "Next" });
    const previous = screen.getByRole("button", { name: "Previous" });
    expect(next.getAttribute("aria-disabled")).toBeNull();
    next.focus();
    const page2 = deferred<{ items: ReturnType<typeof row>[]; total: number }>();
    vi.mocked(fetchWalletPushHistory).mockReturnValueOnce(page2.promise as never);

    fireEvent.click(next);
    await waitFor(() => expect(fetchWalletPushHistory).toHaveBeenCalledWith("evt-1", 2, 10, expect.anything()));

    // The pager already names the page that was asked for, while the rows of the one before stay, blocked.
    expect(screen.getByText("Page 2 of 3")).toBeTruthy();
    expect(screen.getByText("Succeeded")).toBeTruthy();
    expect(historyPlaceholder()).toBeNull();
    expect(document.querySelector(".refetch-card--busy")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Next" })).toBe(next);
    expect(next.getAttribute("aria-disabled")).toBe("true");
    expect(previous.getAttribute("aria-disabled")).toBe("true");
    expect(next.hasAttribute("disabled")).toBe(false);
    expect(document.activeElement).toBe(next);
    fireEvent.click(next);
    expect(fetchWalletPushHistory).toHaveBeenCalledTimes(2);

    await act(async () => page2.resolve({ items: [{ ...row("job-2"), reissued: 7 }], total: 25 }));
    await waitFor(() => expect(next.getAttribute("aria-disabled")).toBeNull());
    expect(previous.getAttribute("aria-disabled")).toBeNull();
    expect(screen.getByText("7")).toBeTruthy();
    expect(document.querySelector(".refetch-card--busy")).toBeNull();
  });

  it("keeps the pager busy, not live, for the read that follows a failed page, so Next cannot be mashed past pages", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValue(activeEvent);
    vi.mocked(fetchWalletPushHistory).mockResolvedValueOnce({ items: [row("job-1")], total: 25 } as never);
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    const next = await screen.findByRole("button", { name: "Next" });
    vi.mocked(fetchWalletPushHistory).mockRejectedValueOnce(new Error("network down"));
    fireEvent.click(next);
    await screen.findByText("Could not load wallet push history");

    const again = deferred<{ items: ReturnType<typeof row>[]; total: number }>();
    vi.mocked(fetchWalletPushHistory).mockReturnValueOnce(again.promise as never);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(fetchWalletPushHistory).toHaveBeenCalledTimes(3));

    expect(screen.getByRole("button", { name: "Next" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("button", { name: "Previous" }).getAttribute("aria-disabled")).toBe("true");
    await act(async () => again.resolve({ items: [row("job-3")], total: 25 }));
  });

  it("reads the history only while the Wallet tab is open, and again when it is opened again", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValue(activeEvent);
    vi.mocked(fetchWalletPushHistory).mockResolvedValue({ items: [row("job-1")], total: 1 } as never);
    renderSettings("/admin/events/evt-1/settings?tab=general");
    await screen.findByLabelText("Event title");
    expect(fetchWalletPushHistory).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("tab", { name: "Wallet" }));
    await waitFor(() => expect(fetchWalletPushHistory).toHaveBeenCalledTimes(1));
    await screen.findByText("Showing 1–1 of 1");
    fireEvent.click(screen.getByRole("tab", { name: "General" }));
    fireEvent.click(screen.getByRole("tab", { name: "Wallet" }));
    await waitFor(() => expect(fetchWalletPushHistory).toHaveBeenCalledTimes(2));
  });

  it("replaces the rows with the error and a Retry when the next page cannot be read, since they no longer answer what was asked", async () => {
    vi.mocked(fetchEventSettings).mockResolvedValue(activeEvent);
    vi.mocked(fetchWalletPushHistory).mockResolvedValueOnce({ items: [row("job-1")], total: 15 } as never);
    renderSettings("/admin/events/evt-1/settings?tab=wallet");
    const next = await screen.findByRole("button", { name: "Next" });
    vi.mocked(fetchWalletPushHistory).mockRejectedValueOnce(new Error("network down"));
    fireEvent.click(next);

    expect(await screen.findByText("Could not load wallet push history")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.queryByText("Succeeded")).toBeNull();
  });
});
