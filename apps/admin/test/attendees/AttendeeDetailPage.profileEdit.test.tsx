// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { AttendeeDetailPage } from "../../src/pages/AttendeeDetailPage.js";
import { baseAttendeeDetailEvent, makeOrgAdminAssignment, mockMatchMedia, renderWithToast, timeText } from "../test-utils.js";
import { loadAttendeeDetailData } from "./attendeeDetailPageSetup.js";
import { setPreferredLocale, setPreferredTimeFormat } from "../../src/utils/locale-store.js";
import { ANSWER_TYPE_FIELDS, answerField } from "./answerTypeFixtures.js";
import { bitwardenTreatsAsSearchField } from "../checkin/bitwardenSearchField.js";

const updateAttendee = vi.fn();
const resendTicket = vi.fn();
const fetchEventCustomFields = vi.fn();

vi.mock("../../src/api/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/api/client.js")>();
  return {
    ...actual,
    updateAttendee: (...args: unknown[]) => updateAttendee(...args),
    resendTicket: (...args: unknown[]) => resendTicket(...args),
    fetchAttendeeDetail: vi.fn(),
    revokeAttendeeCheckIn: vi.fn(),
    // classifySaveError re-fetches field defs on a custom-data validation error (race with
    // another admin's concurrent edit) - defaults to the same fields the page already loaded
    // with, individual tests override when they need to simulate a since-changed definition.
    fetchEventCustomFields: (...args: unknown[]) => fetchEventCustomFields(...args),
    fetchTicketTypes: vi.fn().mockResolvedValue([
      { id: "tt-1", key: "vip", label: "VIP", color: "purple", sort_order: 0, attendee_count: 1, created_at: "2026-01-01T00:00:00.000Z" },
      { id: "tt-2", key: "standard", label: "Standard", color: "gray", sort_order: 1, attendee_count: 0, created_at: "2026-01-01T00:00:00.000Z" },
    ]),
  };
});

function baseDetail(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "att-1",
    name: "Anna",
    first_name: "Anna",
    last_name: "Baseline",
    email: "anna@example.com",
    company: "Acme",
    department: "Eng",
    ticket_type: "vip",
    custom_data: { dietary: "vegan" },
    status: "registered" as const,
    admitted_at: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    check_in_status: "not_admitted" as const,
    last_mail_status: null,
    rsvp_status: "confirmed" as const,
    rsvp_updated_at: null,
    rsvp_source: null,
    deliveries: [],
    action_log: [],
    event_items: [],
    ...overrides,
  };
}

const attributeFields = [{ label: "Dietary", source_field: "dietary", type: "text" as const }];

// Full EventCustomFieldDto shape fetchAttendeeCustomFields resolves - only source_field/label/
// type/options actually matter to customDataApiErrorMessage, the rest just satisfy the type.
const dietaryCustomField = {
  id: "fld-1",
  source_field: "dietary",
  label: "Dietary",
  description: null,
  type: "text" as const,
  required: false,
  options: null,
  created_at: "2026-01-01T00:00:00.000Z",
};

function mockLoad(detail: ReturnType<typeof baseDetail>) {
  loadAttendeeDetailData.mockResolvedValueOnce({ detail, attributeFields, itemsWarning: null });
}

function renderPage() {
  renderWithToast(
    <MemoryRouter initialEntries={["/admin/events/evt-1/attendees/att-1"]}>
      <Routes>
        <Route path="/admin/events/:eventId/attendees/:attendeeId" element={<AttendeeDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mockMatchMedia(true);
  fetchEventCustomFields.mockResolvedValue([dietaryCustomField]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("AttendeeDetailPage profile edit (active event)", () => {
  it("edits every profile field and a custom attribute, then saves the combined patch", async () => {
    mockLoad(baseDetail());
    let resolveSave!: (value: ReturnType<typeof baseDetail>) => void;
    updateAttendee.mockReturnValueOnce(new Promise((resolve) => (resolveSave = resolve)));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "anna.b@example.com" } });
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Anna B." } });
    fireEvent.change(screen.getByLabelText("Company"), { target: { value: "Acme Corp" } });
    fireEvent.change(screen.getByLabelText("Department"), { target: { value: "Sales" } });
    fireEvent.click(screen.getByRole("button", { name: /^Ticket type,/ }));
    fireEvent.click(screen.getByRole("button", { name: "Standard" }));
    fireEvent.change(screen.getByLabelText("Dietary"), { target: { value: "vegetarian" } });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    // While the save is in flight, every profile field (including custom
    // attributes) stays disabled — not just the Save button.
    await waitFor(() => {
      expect((screen.getByLabelText("Dietary") as HTMLInputElement).disabled).toBe(true);
    });
    resolveSave(baseDetail({ name: "Anna B." }));

    await waitFor(() => {
      expect(updateAttendee).toHaveBeenCalledWith(
        "evt-1",
        "att-1",
        expect.objectContaining({
          email: "anna.b@example.com",
          first_name: "Anna B.",
          company: "Acme Corp",
          department: "Sales",
          ticket_type: "standard",
          custom_data_fields: { dietary: "vegetarian" },
        }),
      );
    });
    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Profile saved/);
    });
    // Save exits edit mode back to the read-only view (#361).
    expect(screen.queryByLabelText("Dietary")).toBeNull();
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
  });

  it("shows the wallet-push notice once a wallet-relevant field is edited on an attendee with an installed pass", async () => {
    mockLoad(
      baseDetail({
        wallet_pass: { status: "active", apple_active_registrations: 1, google_active_registrations: 0 },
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

  it("does not show the wallet-push notice when the changed field's placeholder isn't mapped to a PassCreator field", async () => {
    mockLoad(
      baseDetail({
        wallet_pass: { status: "active", apple_active_registrations: 1, google_active_registrations: 0 },
        wallet_field_mapping: { other: "department" },
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Company"), { target: { value: "Acme Corp" } });
    expect(screen.queryByText("This will also update their installed wallet pass.")).toBeNull();
  });

  it("does not show the wallet-push notice when the attendee has no installed wallet pass", async () => {
    mockLoad(baseDetail({ wallet_pass: null }));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Company"), { target: { value: "Acme Corp" } });
    expect(screen.queryByText("This will also update their installed wallet pass.")).toBeNull();
  });

  // Regression (CodeRabbit review): voiding a pass never clears its registration counts, and
  // pushWalletUpdateOnAttendeeChangeBestEffort itself skips a non-active pass on an ordinary
  // profile edit (it only pushes a voided one when that same request is the one that just voided
  // it) - showing this notice for a voided pass would promise an update that won't happen.
  it("does not show the wallet-push notice when the pass has been voided", async () => {
    mockLoad(
      baseDetail({
        wallet_pass: { status: "voided", apple_active_registrations: 1, google_active_registrations: 0 },
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Company"), { target: { value: "Acme Corp" } });
    expect(screen.queryByText("This will also update their installed wallet pass.")).toBeNull();
  });

  it("does not show the wallet-push notice when only a non-wallet-relevant field changes", async () => {
    mockLoad(
      baseDetail({
        wallet_pass: { status: "active", apple_active_registrations: 1, google_active_registrations: 0 },
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Dietary"), { target: { value: "vegetarian" } });
    expect(screen.queryByText("This will also update their installed wallet pass.")).toBeNull();
  });

  it("shows the email-conflict inline error instead of a toast, without saving", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockLoad(baseDetail());
    updateAttendee.mockRejectedValueOnce(new ApiError(409, "email in use", "email_conflict"));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "taken@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText(
        "This email is already used by another attendee in this event. Use a different email address.",
      ),
    ).toBeTruthy();
  });

  it("shows a generic inline error for an unmapped 409 profile-save conflict", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockLoad(baseDetail());
    updateAttendee.mockRejectedValueOnce(new ApiError(409, "unexpected_conflict", "unexpected_conflict"));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Anna B." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Could not save changes.")).toBeTruthy();
  });

  it.each([
    ["unknown_custom_data_field", undefined, "One of the attribute fields was removed from this event. Refresh and try again."],
    ["required_custom_data_field_missing", "dietary", "Dietary is required."],
    ["validation_failed", "dietary", "Dietary has an invalid value."],
  ])("explains the %s custom-data validation response inline for the specific field", async (code, field, message) => {
    const { ApiError } = await import("../../src/api/client.js");
    mockLoad(baseDetail());
    updateAttendee.mockRejectedValueOnce(new ApiError(400, code, code, undefined, field));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Dietary"), { target: { value: "vegetarian" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText(message)).toBeTruthy();
  });

  it("re-fetches field defs before describing a validation failure, so a since-removed option isn't quoted as still valid", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockLoad(baseDetail());
    // Loaded with "S"/"M"/"L"; another admin removes "L" before this save lands, so the server
    // rejects it against its now-current ["S", "M"] - the message must reflect that.
    fetchEventCustomFields.mockResolvedValue([
      { ...dietaryCustomField, type: "select", options: ["S", "M"] },
    ]);
    updateAttendee.mockRejectedValueOnce(
      new ApiError(400, "validation_failed", "validation_failed", undefined, "dietary"),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Dietary"), { target: { value: "L" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Dietary must be one of: S, M.")).toBeTruthy();
    expect(fetchEventCustomFields).toHaveBeenCalled();
  });

  it("falls back to a generic message when the server doesn't identify a field", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockLoad(baseDetail());
    updateAttendee.mockRejectedValueOnce(
      new ApiError(400, "required_custom_data_field_missing", "required_custom_data_field_missing"),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Dietary"), { target: { value: "vegetarian" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Check the attribute fields and try again.")).toBeTruthy();
  });

  it("opens the Resend ticket panel", async () => {
    mockLoad(baseDetail());
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Resend ticket/ }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toMatch(/Resend ticket/);
  });

  it("shows a mapped mail_not_configured error in the Resend dialog, without closing it", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockLoad(baseDetail());
    resendTicket.mockRejectedValueOnce(new ApiError(422, "mail_not_configured", "mail_not_configured"));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Resend ticket/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(
      /Mail transport isn't configured for this event or organization/,
    );
    // Dialog stays open — the operator can fix mail settings and retry without reopening it.
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("changes attendance status and saves it along with the rest of the form", async () => {
    mockLoad(baseDetail());
    updateAttendee.mockResolvedValueOnce(baseDetail({ rsvp_status: "declined" }));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    // The RSVP control lives inside the Edit modal, as a normal field - it no longer
    // saves itself immediately on change; it's part of the same patch as everything
    // else and only goes out when Save changes is clicked.
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: /^Attendance,/ }));
    fireEvent.click(screen.getByRole("button", { name: "Declined" }));
    expect(updateAttendee).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(updateAttendee).toHaveBeenCalledWith(
        "evt-1",
        "att-1",
        expect.objectContaining({ rsvp_status: "declined" }),
      );
    });
    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Profile saved/);
    });
  });

  it("surfaces an orphaned ticket_type (not in the current catalog) instead of silently blanking the select", async () => {
    // This attendee's stored ticket_type ("vintage") has no matching entry in the fetched
    // catalog (e.g. the type was deleted after being assigned) — the mocked fetchTicketTypes
    // in this file's module mock only ever returns "vip" and "standard".
    mockLoad(baseDetail({ ticket_type: "vintage" }));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });
    // Read-only view renders the orphaned value via TicketTypeBadge's own fail-open fallback.
    expect(screen.getByText("vintage")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Ticket type, vintage (not in catalog)" })).toBeTruthy();
    });

    // Reassigning to a real catalog entry still works and submits normally.
    updateAttendee.mockResolvedValueOnce(baseDetail({ ticket_type: "standard" }));
    fireEvent.click(screen.getByRole("button", { name: "Ticket type, vintage (not in catalog)" }));
    fireEvent.click(screen.getByRole("button", { name: "Standard" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(updateAttendee).toHaveBeenCalledWith(
        "evt-1",
        "att-1",
        expect.objectContaining({ ticket_type: "standard" }),
      );
    });
  });
});

describe("AttendeeDetailPage read-only view + explicit Edit mode (#361)", () => {
  it("renders the profile as read-only text by default, with no Save button until Edit is clicked", async () => {
    mockLoad(baseDetail());
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByText("anna@example.com")).toBeTruthy();
    expect(screen.getByText("Acme")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText("Email")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  });

  it("Cancel with no changes exits edit mode immediately, without a confirm dialog", async () => {
    mockLoad(baseDetail());
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
  });

  it("Back with no unsaved changes navigates away immediately, without a confirm dialog", async () => {
    mockLoad(baseDetail());
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Back" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Anna" })).toBeNull());
  });

  it("shows the stale-write warning and Reload control when a save hits a 409 stale_write", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockLoad(baseDetail());
    updateAttendee.mockRejectedValueOnce(new ApiError(409, "stale", "stale_write"));
    // Auto-triggered reload (fired from inside the stale-write catch handler) fails too, so
    // `reloading` settles back to false while `staleWrite` stays true - the only state in which
    // the Reload button is actually enabled and clickable, not just rendered-but-disabled.
    loadAttendeeDetailData.mockRejectedValueOnce(new Error("network hiccup"));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Anna B." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const staleNotice = await screen.findByText(
      "Someone else updated this attendee. Reload and reapply your edits.",
    );
    expect(staleNotice.closest(".at-notice--warning")).toBeTruthy();
    // The save shows no toast, so the notice itself is what assistive tech hears.
    expect(staleNotice.closest('[role="alert"]')).toBeTruthy();
    const reloadButton = (await screen.findByRole("button", { name: "Reload" })) as HTMLButtonElement;
    expect(reloadButton.disabled).toBe(false);

    loadAttendeeDetailData.mockResolvedValueOnce({ detail: baseDetail(), attributeFields, itemsWarning: null });
    fireEvent.click(reloadButton);

    await waitFor(() =>
      expect(
        screen.queryByText("Someone else updated this attendee. Reload and reapply your edits."),
      ).toBeNull(),
    );
  });

  it("announces the stale-write warning again when Reload fails once more, without remounting the Reload button", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockLoad(baseDetail());
    updateAttendee.mockRejectedValueOnce(new ApiError(409, "stale", "stale_write"));
    loadAttendeeDetailData.mockRejectedValueOnce(new Error("network hiccup")); // the automatic reload
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Anna B." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const text = "Someone else updated this attendee. Reload and reapply your edits.";
    await screen.findByText(text);
    const reloadButton = await screen.findByRole("button", { name: "Reload" });
    await waitFor(() => expect(reloadButton.getAttribute("aria-busy")).toBeNull());
    const messageBefore = screen.getByText(text);

    loadAttendeeDetailData.mockRejectedValueOnce(new Error("still down"));
    fireEvent.click(reloadButton);
    expect(reloadButton.getAttribute("aria-busy")).toBe("true");
    await waitFor(() => expect(reloadButton.getAttribute("aria-busy")).toBeNull());

    // Same text again: a fresh message node is what a live region announces. The button is the same node.
    expect(screen.getByText(text)).not.toBe(messageBefore);
    expect(screen.getByRole("button", { name: "Reload" })).toBe(reloadButton);
  });

  it("disables Save with no actual changes and never calls the API", async () => {
    mockLoad(baseDetail());
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(updateAttendee).not.toHaveBeenCalled();
  });

  it("blocks Save via native required-field validation when a pre-migration attendee has no first/last name yet", async () => {
    // Attendees created before this feature only have `name` - first_name/last_name are null,
    // which the form renders as blank required fields (attendeeDetailForm.ts's `?? ""`).
    mockLoad(baseDetail({ first_name: null, last_name: null }));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    // Change an unrelated field - even that can't be saved until First/Last name are filled in,
    // since both are required and the Save button is a real <form onSubmit>.
    fireEvent.change(screen.getByLabelText("Company"), { target: { value: "Acme Corp" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(updateAttendee).not.toHaveBeenCalled();
    expect(screen.getByLabelText("First name")).toBeTruthy();

    updateAttendee.mockResolvedValueOnce(
      baseDetail({ first_name: "Anna", last_name: "Smith", company: "Acme Corp" }),
    );
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Anna" } });
    fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Smith" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(updateAttendee).toHaveBeenCalledWith(
        "evt-1",
        "att-1",
        expect.objectContaining({ first_name: "Anna", last_name: "Smith", company: "Acme Corp" }),
      );
    });
  });

  it("the header Back button warns before leaving with unsaved edits, distinct from in-form Cancel", async () => {
    mockLoad(baseDetail());
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Someone Else" } });
    fireEvent.click(screen.getByRole("button", { name: "Back" }));

    // Two dialogs are open at once here - the Edit modal underneath, and this confirm on top -
    // so the query must be scoped by accessible name, not just role.
    const dialog = await screen.findByRole("dialog", { name: "Discard unsaved changes?" });
    expect(dialog.textContent).toMatch(/Leave without saving\?/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Leave" }));

    // Navigated away to the attendees list — no route in this test matches it, so the
    // attendee heading and page content are gone.
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Anna" })).toBeNull());
  });

  it("Cancel with unsaved changes confirms before discarding, and reverts the field on confirm", async () => {
    mockLoad(baseDetail());
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Company"), { target: { value: "Someone Else Inc" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    const dialog = await screen.findByRole("dialog", { name: "Discard unsaved changes?" });
    expect(dialog.textContent).toMatch(/Discard unsaved changes\?/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Discard" }));

    await waitFor(() => expect(screen.queryByLabelText("Email")).toBeNull());
    // The reverted Company *row* (not the discarded "Someone Else Inc") is scoped to the
    // read-only container to avoid matching a stray element elsewhere on the page.
    expect(document.querySelector(".attendee-detail-readonly")?.textContent).toContain("Acme");
    expect(document.querySelector(".attendee-detail-readonly")?.textContent).not.toContain(
      "Someone Else Inc",
    );
    expect(updateAttendee).not.toHaveBeenCalled();
  });

  it("returns to the read-only view after a successful save", async () => {
    mockLoad(baseDetail());
    updateAttendee.mockResolvedValueOnce(baseDetail({ name: "Anna B." }));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Anna B." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(screen.queryByLabelText("Email")).toBeNull());
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
  });

  it("clears a leftover save error once the field is reverted and Cancel is clicked (regression)", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockLoad(baseDetail());
    updateAttendee.mockRejectedValueOnce(new ApiError(500, "boom"));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Anna B." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Failed to save changes.")).toBeTruthy();

    // Field reverted back to its saved value -> no longer dirty -> Cancel takes the
    // immediate (no confirm dialog) path, which must still clear the stale error.
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Anna" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByLabelText("Email")).toBeNull());
    expect(screen.queryByText("Failed to save changes.")).toBeNull();
  });

  it("clears a leftover save error when Cancel is clicked on a since-reverted (no-op) form (regression, bot review)", async () => {
    // Distinct from the Cancel-button regression above: Save is disabled once the field is
    // reverted back to its original value (nothing left to save), so dismissing the stale
    // error/emailConflict now goes through handleCancelEdit's own not-dirty branch instead -
    // that used to be reachable via a no-op Save click too, before Save started disabling
    // itself with nothing to save.
    const { ApiError } = await import("../../src/api/client.js");
    mockLoad(baseDetail());
    updateAttendee.mockRejectedValueOnce(new ApiError(500, "boom"));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Anna B." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Failed to save changes.")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Anna" } });
    expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByLabelText("Email")).toBeNull());
    expect(screen.queryByText("Failed to save changes.")).toBeNull();
  });

  it("shows a generic save error inside the Edit modal itself, not hidden behind it (bot review)", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockLoad(baseDetail());
    updateAttendee.mockRejectedValueOnce(new ApiError(500, "boom"));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Anna B." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Failed to save changes.")).toBeTruthy();
    // Exactly one copy in the DOM - not also duplicated behind the modal, which would make
    // this and any other error-text query ambiguous (multiple matches).
    expect(screen.getAllByText("Failed to save changes.")).toHaveLength(1);
  });

  it("clears a stale email-conflict error after discarding the edit that caused it (regression)", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockLoad(baseDetail());
    updateAttendee.mockRejectedValueOnce(new ApiError(409, "email in use", "email_conflict"));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "taken@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText(
        "This email is already used by another attendee in this event. Use a different email address.",
      ),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    const dialog = await screen.findByRole("dialog", { name: "Discard unsaved changes?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.queryByLabelText("Email")).toBeNull());

    // Re-entering edit mode must not resurrect the conflict from the abandoned attempt.
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(
      screen.queryByText("This email is already used by another attendee in this event. Use a different email address."),
    ).toBeNull();
  });
});

describe("AttendeeDetailPage extended guest information (#365)", () => {
  it("shows Registered on / Added via derived from the server-reported oldest action type", async () => {
    mockLoad(
      baseDetail({
        created_at: "2026-01-05T09:30:00.000Z",
        action_log_first_action_type: "attendees_imported",
        action_log: [
          {
            id: "log-2",
            action_type: "rsvp_status_changed",
            actor_display: "Anna",
            metadata: { from: "none", to: "confirmed" },
            created_at: "2026-01-06T10:00:00.000Z",
          },
          {
            id: "log-1",
            action_type: "attendees_imported",
            actor_display: null,
            metadata: null,
            created_at: "2026-01-05T09:30:00.000Z",
          },
        ],
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    expect(screen.getByText("Registered on")).toBeTruthy();
    expect(screen.getByText("Added via")).toBeTruthy();
    expect(screen.getByText("CSV/XLSX import")).toBeTruthy();
  });

  it.each([
    ["Asia/Kolkata", true],
    [null, false],
  ])("shows Registered on on the event's clock, and names the clock of the admin who added the attendee (%s) in the tooltip when it was stored", async (zone, named) => {
    setPreferredLocale("en-GB");
    try {
      mockLoad(baseDetail({ created_at: "2026-01-05T09:30:00.000Z", client_timezone: zone }));
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });

      const row = screen.getByText("Registered on").closest(".attendee-detail-row");
      // The event is in Warsaw: 09:30 UTC is 10:30 there, whatever zone the admin was in.
      expect(row?.querySelector(".time-text")?.textContent).toBe("05 Jan 2026, 10:30 UTC+1");
      const title = row?.querySelector("time")?.getAttribute("title") ?? "";
      expect(title).toContain("05 Jan 2026, 09:30 UTC");
      expect(title.includes("Asia/Kolkata, UTC+5:30")).toBe(named);
    } finally {
      setPreferredLocale(null);
    }
  });

  it("shows the time of an Activity entry on the event's clock, and names the clock of the admin who acted in the tooltip", async () => {
    setPreferredLocale("en-GB");
    try {
      mockLoad(
        baseDetail({
          action_log: [
            { id: "log-1", action_type: "attendees_imported", actor_display: "Admin Example", metadata: null, created_at: "2026-01-05T09:30:00.000Z", client_timezone: "Asia/Kolkata" },
            { id: "log-0", action_type: "attendees_imported", actor_display: null, metadata: null, created_at: "2026-01-04T09:30:00.000Z", client_timezone: null },
          ],
          action_log_total: 2,
        }),
      );
      renderPage();
      await screen.findByRole("heading", { name: "Anna" });
      fireEvent.click(screen.getByRole("tab", { name: /Activity log/ }));

      // The event is in Warsaw: 09:30 UTC is 10:30 there. The admin who imported sat in Kolkata, which is only the tooltip's second line.
      const [withZone, withoutZone] = (await screen.findAllByText(timeText("05 Jan 2026, 10:30 UTC+1"))).concat(screen.getAllByText(timeText("04 Jan 2026, 10:30 UTC+1")));
      expect(withZone!.closest("time")?.getAttribute("title")).toContain("Actor's zone: ");
      expect(withZone!.closest("time")?.getAttribute("title")).toContain("Asia/Kolkata, UTC+5:30");
      expect(withoutZone!.closest("time")?.getAttribute("title")).toBe("04 Jan 2026, 09:30 UTC");
    } finally {
      setPreferredLocale(null);
    }
  });

  it("omits Added via when the server reports no creation entry", async () => {
    mockLoad(baseDetail({ action_log: [] }));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    expect(screen.getByText("Registered on")).toBeTruthy();
    expect(screen.queryByText("Added via")).toBeNull();
  });

  it("shows an Additional information card for custom_data keys with no configured attribute field", async () => {
    mockLoad(baseDetail({ custom_data: { dietary: "vegan", shirt_size: "L" } }));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    expect(screen.getByText("Additional information")).toBeTruthy();
    expect(screen.getByText("Shirt size")).toBeTruthy();
    expect(screen.getByText("L")).toBeTruthy();
  });

  it("shows a configured attribute field in Additional information, not inline in Profile", async () => {
    // Matches the design mockup: the Profile card stays to its fixed core fields; every
    // custom_data entry - configured or not - lives in Additional information instead.
    mockLoad(baseDetail({ custom_data: { dietary: "vegan" } }));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    expect(screen.getByText("Additional information")).toBeTruthy();
    expect(screen.getByText("Dietary")).toBeTruthy();
    expect(screen.getByText("vegan")).toBeTruthy();
  });

  it("shows an empty-state placeholder in Additional information when custom_data is empty", async () => {
    mockLoad(baseDetail({ custom_data: {} }));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    expect(screen.getByText("Additional information")).toBeTruthy();
    expect(screen.getByText("No additional information")).toBeTruthy();
  });

  it("shows a Wallet card with an empty-state placeholder below Additional information (PO review)", async () => {
    // No wallet-pass integration exists yet - this is a static placeholder, not a real empty
    // state. Deliberately titled "Wallet", not "Wallet pass", so it doesn't read as the same
    // thing as the app's own QR admission pass (Revoke menu's "Pass", the Pass chip).
    mockLoad(baseDetail());
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    // "Wallet" also appears as the status-strip chip's own label - scope to the card title.
    expect(screen.getAllByText("Wallet")).toHaveLength(2);
    expect(screen.getByText("Not added to a wallet")).toBeTruthy();
  });

  it("shows an empty-state placeholder in Event-day items when the event has no configured items", async () => {
    mockLoad(baseDetail({ event_items: [] }));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    expect(screen.getByText("Event items")).toBeTruthy();
    expect(screen.getByText("No event items")).toBeTruthy();
  });

  it("lists event-day items with their hand-out state, without a content_fields detail (PO review)", async () => {
    mockLoad(
      baseDetail({
        event_items: [
          { key: "gift_bag", label: "Gift bag", icon: "gift", state: "issued" },
          { key: "badge", label: "Name badge", icon: "id-badge-2", state: "issued" },
          { key: "headset", label: "Headset", icon: "headphones", state: "pending" },
        ],
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    expect(screen.getByText("Gift bag")).toBeTruthy();
    // Scoped to the items list — the Check-in status-strip chip can also read "Not yet".
    const itemsList = document.querySelector(".attendee-items-list") as HTMLElement;
    expect(within(itemsList).getAllByText("Issued")).toHaveLength(2);
    expect(within(itemsList).getByText("Not yet")).toBeTruthy();
  });

  it("shows the time of a delivery on the event's clock, and names UTC only in the tooltip when the send stored no browser zone", async () => {
    setPreferredLocale("en-GB");
    onTestFinished(() => setPreferredLocale(null));
    mockLoad(
      baseDetail({
        deliveries: [
          {
            id: "del-2",
            attendee_id: "att-1",
            attendee_name: "Anna",
            purpose: "initial",
            status: "sent",
            recipient_email: "anna@example.com",
            client_timezone: null,
            rendered_subject: "Your ticket",
            queued_at: "2026-01-05T09:31:00.000Z",
            accepted_at: "2026-01-05T09:31:05.000Z",
            sent_at: "2026-01-05T09:31:05.000Z",
            failed_at: null,
            error_code: null,
          },
        ],
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    // The event is in Warsaw (UTC+1 in January): 09:31 UTC is 10:31 there. The send stored no browser zone, so the tooltip names UTC only.
    const deliveryCard = document.querySelector(".attendee-delivery") as HTMLElement;
    expect(deliveryCard.textContent).toMatch(/10:31.*UTC\+1/);
    expect(deliveryCard.querySelector("time")?.getAttribute("title")).toBe("05 Jan 2026, 09:31 UTC");
  });

  it("lists mail delivery history when deliveries exist, with a working row menu", async () => {
    mockLoad(
      baseDetail({
        deliveries: [
          {
            id: "del-1",
            attendee_id: "att-1",
            attendee_name: "Anna",
            purpose: "initial",
            status: "sent",
            recipient_email: "anna@example.com",
            client_timezone: "Europe/Warsaw",
            rendered_subject: "Your ticket",
            queued_at: "2026-01-05T09:31:00.000Z",
            accepted_at: "2026-01-05T09:31:05.000Z",
            sent_at: "2026-01-05T09:31:05.000Z",
            failed_at: null,
            error_code: null,
          },
        ],
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    expect(screen.getByText("Delivery history")).toBeTruthy();
    expect(screen.getByText("Your ticket")).toBeTruthy();
    expect(screen.queryByText("No delivery attempts yet")).toBeNull();
    expect(document.querySelector(".attendee-deliveries-scroll")).toBeTruthy();
    expect(
      screen.getByLabelText("Delivery summary: 1 sent, 0 bounced"),
    ).toBeTruthy();
    // Always show the snapshot recipient, even when it matches the current profile email.
    expect(document.querySelector(".attendee-delivery__to")?.textContent).toMatch(
      /→\s*anna@example.com/,
    );
    // Actor/event zone (Warsaw, UTC+1 in January), not a bare UTC suffix.
    const deliveryCard = document.querySelector(".attendee-delivery") as HTMLElement;
    expect(deliveryCard.textContent).toMatch(/UTC\+1/);
    expect(deliveryCard.textContent).not.toMatch(/ UTC(?!\+)/);
    expect(deliveryCard.querySelector(".ti-ticket")).toBeTruthy();
    expect(deliveryCard.querySelector(".at-badge")).toBeNull();
    expect(within(deliveryCard).getByLabelText("Sent")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Actions for Anna's message" }));
    const menu = screen.getByRole("menu");
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      "View sent message",
      "View delivery details",
    ]);
  });

  it("omits the recipient arrow when no snapshot email was stored, and leaves the error code out of the compact row (it breaks the row layout; see Delivery details)", async () => {
    mockLoad(
      baseDetail({
        deliveries: [
          {
            id: "del-fail",
            attendee_id: "att-1",
            attendee_name: "Anna",
            purpose: "initial",
            status: "failed",
            recipient_email: null,
            rendered_subject: "Your ticket",
            queued_at: "2026-01-05T09:31:00.000Z",
            accepted_at: null,
            sent_at: null,
            failed_at: "2026-01-05T09:31:05.000Z",
            error_code: "smtp_connect",
          },
        ],
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    expect(screen.queryByText("smtp_connect")).toBeNull();
    expect(document.querySelector(".attendee-delivery__to")).toBeNull();
    expect(document.querySelector(".attendee-delivery__icon--error")).toBeTruthy();
    expect(document.querySelector(".ti-mail-exclamation")).toBeTruthy();
    expect(document.querySelector(".attendee-delivery .at-badge")).toBeNull();
  });

  it("shows the send-to address for both matching and alternate recipients, and a generic placeholder for an unset subject", async () => {
    mockLoad(
      baseDetail({
        deliveries: [
          {
            id: "del-1",
            attendee_id: "att-1",
            attendee_name: "Anna",
            purpose: "resend",
            status: "sent",
            recipient_email: "forwarded@example.com",
            rendered_subject: null,
            queued_at: "2026-01-05T09:31:00.000Z",
            accepted_at: "2026-01-05T09:31:05.000Z",
            sent_at: "2026-01-05T09:31:05.000Z",
            failed_at: null,
            error_code: null,
          },
        ],
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    expect(screen.getByText("Ticket email")).toBeTruthy();
    expect(document.querySelector(".attendee-delivery__to")?.textContent).toMatch(
      /→\s*forwarded@example.com/,
    );
    expect(document.querySelector(".attendee-delivery .ti-mail-forward")).toBeTruthy();
  });

  it("opens and closes both delivery modals from the row menu, including the details-to-sent-message swap", async () => {
    mockLoad(
      baseDetail({
        deliveries: [
          {
            id: "del-1",
            attendee_id: "att-1",
            attendee_name: "Anna",
            purpose: "initial",
            status: "sent",
            recipient_email: "anna@example.com",
            rendered_subject: "Your ticket",
            queued_at: "2026-01-05T09:31:00.000Z",
            accepted_at: "2026-01-05T09:31:05.000Z",
            sent_at: "2026-01-05T09:31:05.000Z",
            failed_at: null,
            error_code: null,
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise(() => {}))); // never resolves - modals stay loading
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    // Open then close the Details modal directly.
    fireEvent.click(screen.getByRole("button", { name: "Actions for Anna's message" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "View delivery details" }));
    const detailsDialog = await screen.findByRole("dialog", { name: "Delivery details" });
    fireEvent.click(within(detailsDialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Delivery details" })).toBeNull();

    // Re-open, then swap to the Sent Message preview via the footer button, then close that too.
    fireEvent.click(screen.getByRole("button", { name: "Actions for Anna's message" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "View delivery details" }));
    const detailsDialog2 = await screen.findByRole("dialog", { name: "Delivery details" });
    fireEvent.click(within(detailsDialog2).getByRole("button", { name: "View sent message" }));
    expect(screen.queryByRole("dialog", { name: "Delivery details" })).toBeNull();
    const sentDialog = await screen.findByRole("dialog", { name: "Sent message preview" });
    fireEvent.click(within(sentDialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Sent message preview" })).toBeNull();
  });

  it("shows an icon+text empty-state placeholder in Mail delivery history when nothing was ever sent", async () => {
    mockLoad(baseDetail({ deliveries: [] }));
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });

    expect(screen.getByText("Delivery history")).toBeTruthy();
    expect(screen.getByText("No delivery attempts yet")).toBeTruthy();
  });

  it("closes an open delivery modal when navigating to a different attendee (React Router reuses the page instance)", async () => {
    mockLoad(
      baseDetail({
        deliveries: [
          {
            id: "del-1",
            attendee_id: "att-1",
            attendee_name: "Anna",
            purpose: "initial",
            status: "sent",
            recipient_email: "anna@example.com",
            rendered_subject: "Your ticket",
            queued_at: "2026-01-05T09:31:00.000Z",
            accepted_at: "2026-01-05T09:31:05.000Z",
            sent_at: "2026-01-05T09:31:05.000Z",
            failed_at: null,
            error_code: null,
          },
        ],
      }),
    );
    mockLoad(baseDetail({ id: "att-2", name: "Ben", deliveries: [] }));
    vi.stubGlobal(
      "fetch",
      vi.fn().mockReturnValue(new Promise(() => {})), // never resolves - modal stays in its loading state
    );

    function Harness() {
      return (
        <>
          <Link to="/admin/events/evt-1/attendees/att-2">Go to Ben</Link>
          <Routes>
            <Route path="/admin/events/:eventId/attendees/:attendeeId" element={<AttendeeDetailPage />} />
          </Routes>
        </>
      );
    }
    renderWithToast(
      <MemoryRouter initialEntries={["/admin/events/evt-1/attendees/att-1"]}>
        <Harness />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "Anna" });

    fireEvent.click(screen.getByRole("button", { name: "Actions for Anna's message" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "View sent message" }));
    expect(await screen.findByRole("dialog", { name: "Sent message preview" })).toBeTruthy();

    fireEvent.click(screen.getByRole("link", { name: "Go to Ben" }));
    await screen.findByRole("heading", { name: "Ben" });
    // The identity-reset effect runs after commit, not synchronously with the "Ben" heading's
    // own paint - poll instead of asserting immediately, so this isn't a timing-sensitive race.
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Sent message preview" })).toBeNull();
    });

    vi.unstubAllGlobals();
  });
});

// The first mount of the date and time pickers is slow on a loaded runner (the admin suite took 405 s on CI against 100 s on a laptop, and two
// of these tests ran out of the 10 s of the suite): a test that waits for them has 30 s, so that it fails for what it checks and not for the clock.
describe("AttendeeDetailPage: the answer types of a custom field", { timeout: 30_000 }, () => {
  const FIELDS = ANSWER_TYPE_FIELDS;
  const ANSWERS = {
    abstract: "One\nTwo",
    arrival_day: "2026-11-03",
    arrival: "2026-11-04T10:30",
    mobile: "+15550100",
    postcode: "01234",
  };

  beforeEach(() => {
    setPreferredLocale("en-GB");
    setPreferredTimeFormat("24h");
  });
  afterEach(() => {
    setPreferredLocale(null);
    setPreferredTimeFormat(undefined);
  });

  async function openPage(customData: Record<string, string> = ANSWERS) {
    const detail = baseDetail({ custom_data: customData });
    loadAttendeeDetailData.mockResolvedValueOnce({ detail, attributeFields: FIELDS, itemsWarning: null });
    fetchEventCustomFields.mockResolvedValue(FIELDS);
    renderPage();
    await screen.findByRole("heading", { name: "Anna" }, { timeout: 10_000 });
  }
  const openEdit = () => fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  const typeAndLeave = (label: string, text: string) => {
    const box = screen.getByLabelText(label);
    fireEvent.change(box, { target: { value: text } });
    fireEvent.blur(box);
  };
  const rowOf = (label: string) => screen.getByText(label).closest(".attendee-detail-row") as HTMLElement;

  it("shows each answer in the read-only card in the form of its type: a date in the account's format, a date and time with the event's zone, a long text under its label with its line breaks", async () => {
    await openPage();
    expect(rowOf("Arrival day").textContent).toBe("Arrival day03 Nov 2026");
    expect(rowOf("Arrival").textContent).toBe("Arrival04 Nov 2026, 10:30 (Europe/Warsaw)");
    expect(rowOf("Mobile").textContent).toBe("Mobile+15550100");
    expect(rowOf("Postcode").textContent).toBe("Postcode01234");

    const abstract = rowOf("Abstract");
    expect(abstract.className).toContain("attendee-detail-row--long");
    expect(abstract.lastElementChild!.textContent).toBe("One\nTwo");
    expect(rowOf("Postcode").className).not.toContain("attendee-detail-row--long");
  });

  it("shows an answer that is not in the form of its type (the field was retyped after it was answered) as it is stored", async () => {
    await openPage({ ...ANSWERS, arrival_day: "tomorrow", arrival: "next week" });
    expect(rowOf("Arrival day").textContent).toBe("Arrival daytomorrow");
    expect(rowOf("Arrival").textContent).toBe("Arrivalnext week");
  });

  it("opens the edit form with a control of its own for each type, holding the stored answer, and the zone of the event under the date and time", async () => {
    await openPage();
    openEdit();
    expect((screen.getByLabelText("Abstract") as HTMLTextAreaElement).value).toBe("One\nTwo");
    expect(screen.getByText("7 / 1000")).toBeTruthy();
    expect((screen.getByLabelText("Arrival day") as HTMLInputElement).value).toBe("03 Nov 2026");
    expect((screen.getByLabelText("Arrival, date") as HTMLInputElement).value).toBe("04 Nov 2026");
    expect((screen.getByLabelText("Arrival, time") as HTMLInputElement).value).toBe("10:30");
    expect(screen.getByText("Time at the event (Europe/Warsaw).")).toBeTruthy();
    expect((screen.getByLabelText("Mobile") as HTMLInputElement).value).toBe("5550100");
    expect((screen.getByLabelText("Mobile") as HTMLInputElement).type).toBe("tel");
    expect(screen.getByRole("button", { name: /^Mobile country code, .+ \+1$/ })).toBeTruthy();
    expect((screen.getByLabelText("Postcode") as HTMLInputElement).value).toBe("01234");
    expect(screen.getByText("Digits only, exactly 5 characters, for example 01234.")).toBeTruthy();
  });

  it("lays the edit form out with Attendance and Ticket type side by side, and the custom fields under a labelled break", async () => {
    await openPage();
    openEdit();
    const attendance = document.getElementById("attendee-edit-rsvp-status") as HTMLElement;
    const ticketType = document.getElementById("attendee-edit-ticket-type") as HTMLElement;
    // Neither select takes a whole row; the email does.
    expect(attendance.closest(".attendee-fields-grid__full")).toBeNull();
    expect(ticketType.closest(".attendee-fields-grid__full")).toBeNull();
    expect(screen.getByLabelText("Email").closest(".attendee-fields-grid__full")).not.toBeNull();

    const grid = document.querySelector(".attendee-fields-grid") as HTMLElement;
    const label = within(grid).getByText("Custom fields");
    expect(label.classList.contains("attendee-fields-grid__full")).toBe(true);
    const follows = (before: Node, after: Node) => Boolean(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(attendance, ticketType)).toBe(true);
    expect(follows(ticketType, screen.getByLabelText("Email"))).toBe(true);
    expect(follows(screen.getByLabelText("Department"), label)).toBe(true);
    expect(follows(label, screen.getByLabelText("Abstract"))).toBe(true);
  });

  it("keeps the details of the person in the edit form out of Bitwarden's inline menu, which honours the opt-out only for a user who asked", async () => {
    await openPage();
    openEdit();
    for (const label of ["Email", "First name", "Last name", "Company", "Mobile"]) {
      expect(bitwardenTreatsAsSearchField(screen.getByLabelText(label) as HTMLInputElement), label).toBe(true);
    }
    // The word "email" stays out of the name, since Safari's Hide My Email reads it.
    expect((screen.getByLabelText("Email") as HTMLInputElement).name).not.toMatch(/mail/i);
  });

  it("shows the avatar of the attendee before the name in the header: the initials for now, hidden from assistive technology", async () => {
    await openPage();
    const avatar = document.querySelector(".attendee-detail-title .at-avatar") as HTMLElement;
    expect(avatar.textContent).toBe("AN");
    expect(avatar.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByRole("heading", { name: "Anna" })).toBeTruthy();
  });

  it("saves only the answers that were changed, each in the form the API takes", async () => {
    await openPage();
    updateAttendee.mockResolvedValueOnce(baseDetail({ custom_data: ANSWERS }));
    openEdit();
    fireEvent.change(screen.getByLabelText("Abstract"), { target: { value: "One\nTwo\nThree" } });
    typeAndLeave("Arrival day", "2026-12-24");
    typeAndLeave("Arrival, time", "0915");
    fireEvent.change(screen.getByLabelText("Mobile"), { target: { value: "555 0199" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(updateAttendee).toHaveBeenCalled());
    expect(updateAttendee).toHaveBeenCalledWith(
      "evt-1",
      "att-1",
      expect.objectContaining({
        custom_data_fields: {
          abstract: "One\nTwo\nThree",
          arrival_day: "2026-12-24",
          arrival: "2026-11-04T09:15",
          mobile: "+15550199",
        },
      }),
    );
  });

  it("clears an answer that is emptied, with null, whatever its type", async () => {
    await openPage();
    updateAttendee.mockResolvedValueOnce(baseDetail({ custom_data: {} }));
    openEdit();
    fireEvent.change(screen.getByLabelText("Abstract"), { target: { value: "" } });
    typeAndLeave("Arrival day", "");
    typeAndLeave("Arrival, date", "");
    typeAndLeave("Arrival, time", "");
    fireEvent.change(screen.getByLabelText("Mobile"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(updateAttendee).toHaveBeenCalled());
    expect(updateAttendee).toHaveBeenCalledWith(
      "evt-1",
      "att-1",
      expect.objectContaining({ custom_data_fields: { abstract: null, arrival_day: null, arrival: null, mobile: null } }),
    );
  });

  it.each([
    ["a date and time with the time taken away", () => typeAndLeave("Arrival, time", ""), "Arrival needs both a date and a time."],
    ["a phone number that is too short, with the code +1 it was saved with", () => fireEvent.change(screen.getByLabelText("Mobile"), { target: { value: "2" } }), "Mobile must be a phone number with 3 to 15 digits."],
    ["a postcode that breaks its rules", () => fireEvent.change(screen.getByLabelText("Postcode"), { target: { value: "12" } }), "Postcode must be digits only, exactly 5 characters."],
    ["a long text over its limit", () => fireEvent.change(screen.getByLabelText("Abstract"), { target: { value: "x".repeat(1001) } }), "Abstract must be at most 1000 characters."],
  ])("does not save %s, and says why", async (_name, change, message) => {
    await openPage();
    openEdit();
    change();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(message, undefined, { timeout: 10_000 })).toBeTruthy();
    expect(updateAttendee).not.toHaveBeenCalled();
  });

  it("refuses to save an attendee whose stored answer no longer fits the type, before the server does, and names the field", async () => {
    await openPage({ ...ANSWERS, arrival_day: "tomorrow" });
    openEdit();
    fireEvent.change(screen.getByLabelText("Mobile"), { target: { value: "+1 555 0199" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Arrival day must be a valid date.", undefined, { timeout: 10_000 })).toBeTruthy();
    expect(updateAttendee).not.toHaveBeenCalled();
  });

  it("asks for the number to be typed again when the server refuses a phone field, as it does for a number saved in another form", async () => {
    await openPage();
    const { ApiError } = await import("../../src/api/client.js");
    updateAttendee.mockRejectedValueOnce(new ApiError(400, "validation_failed", "validation_failed", undefined, "mobile"));
    openEdit();
    fireEvent.change(screen.getByLabelText("Mobile"), { target: { value: "+1 555 0199" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Mobile could not be saved as a phone number. Type the number again.", undefined, { timeout: 10_000 })).toBeTruthy();
  });

  it("closes an open calendar on Escape and keeps the edit form, with what was typed in it, open", async () => {
    await openPage();
    openEdit();
    fireEvent.change(screen.getByLabelText("Abstract"), { target: { value: "Changed" } });

    fireEvent.click(screen.getAllByRole("button", { name: "Open calendar" })[0]!);
    expect(screen.getByRole("dialog", { name: "Choose date" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByRole("dialog", { name: "Choose date" })).toBeNull();
    expect((screen.getByLabelText("Abstract") as HTMLTextAreaElement).value).toBe("Changed");
    expect(screen.queryByText(/Discard/)).toBeNull();
  });

  it("holds every control still while the profile is saved", async () => {
    await openPage();
    let resolveSave!: (value: ReturnType<typeof baseDetail>) => void;
    updateAttendee.mockReturnValueOnce(new Promise((resolve) => (resolveSave = resolve)));
    openEdit();
    fireEvent.change(screen.getByLabelText("Abstract"), { target: { value: "Changed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect((screen.getByLabelText("Abstract") as HTMLTextAreaElement).disabled).toBe(true));
    for (const label of ["Arrival day", "Arrival, date", "Arrival, time", "Mobile", "Postcode"]) {
      expect((screen.getByLabelText(label) as HTMLInputElement).disabled, label).toBe(true);
    }
    resolveSave(baseDetail({ custom_data: { ...ANSWERS, abstract: "Changed" } }));
    await waitFor(() => expect(screen.queryByLabelText("Abstract")).toBeNull());
  });
});

describe("AttendeeDetailPage: questions that are shown only for an answer", { timeout: 30_000 }, () => {
  const parking = answerField("parking", "Parking", "boolean");
  const plate = answerField("plate", "Plate number", "text", {
    required: true,
    rules: { show_when: { field: "parking", value: true }, max_length: 8 },
  });
  const meal = answerField("meal", "Meal", "select", { options: ["Standard", "Vegan"] });
  const veganNote = answerField("vegan_note", "Vegan note", "text", { required: true, rules: { show_when: { field: "meal", value: "Vegan" } } });
  const FIELDS = [parking, plate, meal, veganNote];

  async function openPage(customData: Record<string, string>, fields = FIELDS) {
    loadAttendeeDetailData.mockResolvedValueOnce({ detail: baseDetail({ custom_data: customData }), attributeFields: fields, itemsWarning: null });
    fetchEventCustomFields.mockResolvedValue(fields);
    renderPage();
    await screen.findByRole("heading", { name: "Anna" });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    await screen.findByRole("button", { name: /^Parking,/ });
  }
  /** Picks `option` in the select whose label is `label`. */
  const pick = (label: string, option: string) => {
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${label},`) }));
    fireEvent.click(screen.getByRole("button", { name: option, exact: true }));
  };
  const asked = (label: RegExp) => screen.queryByLabelText(label) !== null;
  const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));
  const saveButton = () => screen.getByRole("button", { name: "Save" });
  const sentPatch = () => updateAttendee.mock.calls[0]![2] as { custom_data_fields?: Record<string, string | null> };

  it("asks a question that is shown for the answer the attendee has, with the answer that was saved in it", async () => {
    await openPage({ parking: "true", plate: "AB 123" });
    expect((screen.getByLabelText(/^Plate number/) as HTMLInputElement).value).toBe("AB 123");
    expect(screen.queryByLabelText(/^Vegan note/)).toBeNull();
  });

  it("does not ask a question that the answer of the attendee hides, though an answer to it is saved", async () => {
    await openPage({ parking: "false", plate: "KR 999", meal: "Standard" });
    expect(asked(/^Plate number/)).toBe(false);
    expect(asked(/^Vegan note/)).toBe(false);
    expect(screen.getByRole("button", { name: "Parking, No" })).toBeTruthy();
  });

  it("does not ask a question whose condition has no answer at all", async () => {
    await openPage({});
    expect(asked(/^Plate number/)).toBe(false);
  });

  it("hides a question when the answer is changed so that it no longer shows it, and shows it again with what was typed", async () => {
    await openPage({ parking: "true", plate: "AB 123" });
    fireEvent.change(screen.getByLabelText(/^Plate number/), { target: { value: "XY 789" } });
    pick("Parking", "No");
    expect(asked(/^Plate number/)).toBe(false);
    pick("Parking", "Yes");
    expect((screen.getByLabelText(/^Plate number/) as HTMLInputElement).value).toBe("XY 789");
  });

  it("saves the answer that was changed, and sends nothing for a question that is hidden: no value and no null, so what is saved for it stays", async () => {
    await openPage({ parking: "true", plate: "AB 123" });
    updateAttendee.mockResolvedValueOnce(baseDetail({ custom_data: { parking: "false", plate: "AB 123" } }));
    fireEvent.change(screen.getByLabelText(/^Plate number/), { target: { value: "XY 789" } });
    pick("Parking", "No");
    save();
    await waitFor(() => expect(updateAttendee).toHaveBeenCalled());
    expect(sentPatch().custom_data_fields).toEqual({ parking: "false" });
    expect(Object.keys(sentPatch().custom_data_fields ?? {})).not.toContain("plate");
  });

  it("does not send a question that is hidden although it was cleared before it was hidden", async () => {
    await openPage({ parking: "true", plate: "AB 123" });
    updateAttendee.mockResolvedValueOnce(baseDetail({ custom_data: { parking: "false", plate: "AB 123" } }));
    fireEvent.change(screen.getByLabelText(/^Plate number/), { target: { value: "" } });
    pick("Parking", "No");
    save();
    await waitFor(() => expect(updateAttendee).toHaveBeenCalled());
    expect(sentPatch().custom_data_fields).toEqual({ parking: "false" });
  });

  it("asks for a required question once the answer shows it, empty, and does not save until it is answered", async () => {
    await openPage({ parking: "false" });
    pick("Parking", "Yes");
    const input = screen.getByLabelText(/^Plate number/) as HTMLInputElement;
    expect(input.value).toBe("");
    // The browser holds the save back with its own prompt, as it does for any required field of the form.
    expect(input.required).toBe(true);
    save();
    expect(input.validity.valueMissing).toBe(true);
    expect(updateAttendee).not.toHaveBeenCalled();
    updateAttendee.mockResolvedValueOnce(baseDetail({ custom_data: { parking: "true", plate: "AB 1" } }));
    fireEvent.change(screen.getByLabelText(/^Plate number/), { target: { value: "AB 1" } });
    save();
    await waitFor(() => expect(updateAttendee).toHaveBeenCalled());
    expect(sentPatch().custom_data_fields).toEqual({ parking: "true", plate: "AB 1" });
  });

  it("does not make the browser ask for a required question while it is hidden, so an attendee can be saved without it", async () => {
    await openPage({ parking: "false" });
    updateAttendee.mockResolvedValueOnce(baseDetail({ custom_data: { parking: "false", meal: "Standard" } }));
    pick("Meal", "Standard");
    save();
    await waitFor(() => expect(updateAttendee).toHaveBeenCalled());
    expect(sentPatch().custom_data_fields).toEqual({ meal: "Standard" });
  });

  it("works for a choice question as it does for a yes/no question: the option shows the question, another hides it", async () => {
    await openPage({ meal: "Vegan", vegan_note: "no eggs" });
    expect((screen.getByLabelText(/^Vegan note/) as HTMLInputElement).value).toBe("no eggs");
    updateAttendee.mockResolvedValueOnce(baseDetail({ custom_data: { meal: "Standard", vegan_note: "no eggs" } }));
    pick("Meal", "Standard");
    expect(asked(/^Vegan note/)).toBe(false);
    save();
    await waitFor(() => expect(updateAttendee).toHaveBeenCalled());
    expect(sentPatch().custom_data_fields).toEqual({ meal: "Standard" });
  });

  it("draws the question that is shown right after the one that shows it, in the same grid", async () => {
    await openPage({ parking: "true", plate: "AB 123", meal: "Vegan", vegan_note: "x" });
    const labels = Array.from(document.querySelectorAll<HTMLElement>(".attendee-fields-grid label.at-label")).map((label) => label.textContent);
    expect(labels.slice(labels.indexOf("Department") + 1)).toEqual(["Parking", "Plate number *", "Meal", "Vegan note *"]);
    const parkingField = screen.getByRole("button", { name: /^Parking,/ }).closest(".searchable-select")!.parentElement!;
    expect(parkingField.nextElementSibling?.contains(screen.getByLabelText(/^Plate number/))).toBe(true);
    expect(document.querySelectorAll(".attendee-fields-grid__full").length).toBeGreaterThan(0);
  });

  it("takes what was typed in a question and then hidden for no edit: Save is off, and Cancel leaves without asking", async () => {
    await openPage({});
    expect(saveButton().hasAttribute("disabled") || saveButton().getAttribute("aria-disabled") === "true").toBe(true);
    pick("Parking", "Yes");
    fireEvent.change(screen.getByLabelText(/^Plate number/), { target: { value: "AB 1" } });
    expect(saveButton().getAttribute("aria-disabled")).not.toBe("true");
    expect(saveButton().hasAttribute("disabled")).toBe(false);
    // The answer goes back to what it was: nothing is left to save, though a text was typed for the question that it showed.
    pick("Parking", "-");
    expect(asked(/^Plate number/)).toBe(false);
    expect(saveButton().hasAttribute("disabled") || saveButton().getAttribute("aria-disabled") === "true").toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText(/Discard/)).toBeNull();
  });

  it("keeps the questions that have no condition as they were: asked, required and saved whatever the answers are", async () => {
    const must = answerField("must", "Must have", "text", { required: true });
    await openPage({ must: "x" }, [parking, plate, must]);
    updateAttendee.mockResolvedValueOnce(baseDetail({ custom_data: { must: "y" } }));
    fireEvent.change(screen.getByLabelText(/^Must have/), { target: { value: "y" } });
    save();
    await waitFor(() => expect(updateAttendee).toHaveBeenCalled());
    expect(sentPatch().custom_data_fields).toEqual({ must: "y" });
  });

  it("is told by the server about a question it has found to be missing, in the words of the field, as before", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    await openPage({ parking: "false" });
    updateAttendee.mockRejectedValueOnce(new ApiError(400, "required_custom_data_field_missing", "required_custom_data_field_missing", undefined, "plate"));
    pick("Parking", "Yes");
    fireEvent.change(screen.getByLabelText(/^Plate number/), { target: { value: "AB 1" } });
    save();
    expect(await screen.findByText("Plate number is required.")).toBeTruthy();
  });
});
