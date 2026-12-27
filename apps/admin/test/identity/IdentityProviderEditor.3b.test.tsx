// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RouterProvider } from "react-router/dom";
import { createMemoryRouter } from "react-router";
import { render } from "@testing-library/react";
import { ToastProvider } from "@admitto/ui";
import { IdentityProviderEditor } from "../../src/identity/IdentityProviderEditor.js";

vi.mock("../../src/api/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/api/client.js")>();
  return {
    ...actual,
    fetchIdentityProvider: vi.fn(),
    createIdentityProvider: vi.fn(),
    updateIdentityProvider: vi.fn(),
    discoverIdentityProvider: vi.fn(),
    discoverIdentityProviderPreview: vi.fn(),
    testIdentityProviderDraft: vi.fn(),
    fetchAdminEvents: vi.fn(),
    fetchAdminOrganizations: vi.fn(),
  };
});

import {
  fetchIdentityProvider,
  createIdentityProvider,
  updateIdentityProvider,
  discoverIdentityProvider,
  discoverIdentityProviderPreview,
  testIdentityProviderDraft,
  fetchAdminEvents,
  fetchAdminOrganizations,
} from "../../src/api/client.js";
import type { EventDto } from "../../src/api/types.js";

const mockFetch = vi.mocked(fetchIdentityProvider);
const mockCreate = vi.mocked(createIdentityProvider);
const mockUpdate = vi.mocked(updateIdentityProvider);
const mockDiscover = vi.mocked(discoverIdentityProvider);
const mockDiscoverPreview = vi.mocked(discoverIdentityProviderPreview);
const mockTestDraft = vi.mocked(testIdentityProviderDraft);

function fixtureEvent(overrides: Partial<EventDto>): EventDto {
  return {
    id: "evt-x",
    title: "Event",
    slug: "event",
    date: "2026-09-15T12:00:00.000Z",
    timezone: "Europe/Warsaw",
    event_hours_start: null,
    event_hours_end: null,
    location: null,
    organization_id: "org-1",
    archived_at: null,
    ...overrides,
  };
}

// Every mapping row's Event/Organization field is a picker sourced from these two lists (see
// IdentityMappingRepeater) - the ids below match what the tests below select, plus "org-1" /
// "org-777", which arrive pre-set on validDetail/legacyDetail rows and only need to keep
// round-tripping unchanged (the picker's own "not found" fallback covers a value absent here).
vi.mocked(fetchAdminEvents).mockResolvedValue([
  fixtureEvent({ id: "evt-1", title: "Spring Summit" }),
  fixtureEvent({ id: "evt-9", title: "Autumn Kickoff" }),
]);
vi.mocked(fetchAdminOrganizations).mockResolvedValue([
  { id: "org-2", name: "Acme Events" },
  { id: "org-9", name: "Nethervane Org" },
]);

function renderEditorAt(path: string) {
  // createMemoryRouter + RouterProvider (not <MemoryRouter>) so the editor's
  // `useBlocker` has a DataRouterContext. Returns the router so tests can
  // drive in-app navigation (e.g. A→B mid-discover for the stale-response guard).
  const router = createMemoryRouter(
    [
      {
        path: "/admin/settings/identity/providers/new",
        element: <IdentityProviderEditor mode="create" />,
      },
      {
        path: "/admin/settings/identity/providers/:providerId",
        element: <IdentityProviderEditor mode="edit" />,
      },
      {
        path: "/admin/settings/identity/providers",
        element: <div>providers-list</div>,
      },
    ],
    { initialEntries: [path] },
  );
  return {
    router,
    ...render(
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>,
    ),
  };
}

const validDetail = {
  id: "p1",
  provider_type: "oidc",
  display_name: "Google",
  issuer: "https://accounts.google.com",
  client_id: "client-123",
  has_client_secret: true,
  authorization_endpoint: "",
  token_endpoint: "",
  jwks_uri: "",
  userinfo_endpoint: null,
  claim_email: "email",
  claim_name: "name",
  claim_groups: "groups",
  claim_given_name: "given_name",
  claim_family_name: "family_name",
  claim_phone: "phone_number",
  extra_claims: [],
  enabled: true,
  login_button_label: "Continue with Google",
  mappings: [{ group: "admins", role: "admin", scope_type: "organization", scope_id: "org-1" }],
  redirect_uri: "https://tickets.example.com/api/auth/oidc/p1/callback",
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("IdentityProviderEditor — mapping repeater (slice 3b)", () => {
  it("adds a row, edits it, and sends the full mapping list on save", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    mockUpdate.mockResolvedValueOnce(validDetail);
    renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByDisplayValue("Google");

    fireEvent.click(screen.getByRole("button", { name: "Add mapping" }));
    // Two "Group" inputs now; the second is the new empty row.
    const groupInputs = screen.getAllByLabelText("Group");
    expect(groupInputs).toHaveLength(2);
    fireEvent.change(groupInputs[1], { target: { value: "ops" } });
    // A new row defaults to operator, which is always event-scoped and needs an Event.
    fireEvent.click(await screen.findByLabelText("Event"));
    fireEvent.click(await screen.findByRole("button", { name: "Autumn Kickoff" }));

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    const body = mockUpdate.mock.calls[0][1];
    expect(body.mappings).toHaveLength(2);
    expect(body.mappings[1]).toMatchObject({ group: "ops", role: "operator", scope_type: "event", scope_id: "evt-9" });
  });

  it("removes a mapping row", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByDisplayValue("admins");
    fireEvent.click(screen.getByRole("button", { name: "Remove mapping" }));
    expect(screen.queryByDisplayValue("admins")).toBeNull();
    expect(screen.getByText(/No mappings yet/)).toBeTruthy();
  });

  it("blocks save when a mapping row is invalid (empty group)", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByDisplayValue("admins");
    fireEvent.change(screen.getByDisplayValue("admins"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("Group is required.");
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("requires scope_id when switching a row's role changes its (derived) scope", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByDisplayValue("admins");
    // The row starts as admin/organization with scope_id "org-1". Switching role to operator
    // re-derives scope to "event" and clears scope_id - an organization id was never a valid
    // event id anyway, so a fresh one is required before the row can save.
    fireEvent.click(screen.getByRole("button", { name: /^Role,/ }));
    fireEvent.click(screen.getByRole("button", { name: "operator" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("Scope ID is required for this scope.");
    expect(mockUpdate).not.toHaveBeenCalled();
  });
});

describe("IdentityProviderEditor — discover & test (slice 3b)", () => {
  it("Discover autofills endpoints from the issuer", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    mockDiscover.mockResolvedValueOnce({
      ok: true,
      endpoints: {
        issuer: "https://accounts.google.com",
        authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
        token_endpoint: "https://oauth2.googleapis.com/token",
        jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
        userinfo_endpoint: "https://openidconnect.googleapis.com/v1/userinfo",
      },
      provider: validDetail,
    });
    renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByRole("button", { name: "Discover" });
    fireEvent.click(screen.getByRole("button", { name: "Discover" }));

    await waitFor(() => expect(mockDiscover).toHaveBeenCalledWith("p1"));
    await screen.findByDisplayValue("https://accounts.google.com/o/oauth2/v2/auth");
  });

  it("Test connection shows a success toast", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    mockTestDraft.mockResolvedValueOnce({ ok: true });
    renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByRole("button", { name: "Test connection" });
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    await waitFor(() =>
      expect(mockTestDraft).toHaveBeenCalledWith({
        issuer: "https://accounts.google.com",
      }),
    );
    await screen.findByText("Connection test passed.");
  });

  it("Test connection surfaces a failure message", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    mockTestDraft.mockResolvedValueOnce({ ok: false, error: "JWKS unreachable" });
    renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByRole("button", { name: "Test connection" });
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    expect(await screen.findByText("JWKS unreachable")).toBeTruthy();
  });

  it("Test connection on create sends the draft issuer", async () => {
    mockTestDraft.mockResolvedValueOnce({ ok: true });
    renderEditorAt("/admin/settings/identity/providers/new");

    await screen.findByRole("button", { name: "Test connection" });
    fireEvent.change(screen.getByLabelText("Issuer URL"), {
      target: { value: "https://accounts.google.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    await waitFor(() =>
      expect(mockTestDraft).toHaveBeenCalledWith({
        issuer: "https://accounts.google.com",
      }),
    );
    await screen.findByText("Connection test passed.");
  });

  it("Discover on create autofills endpoints from the preview API", async () => {
    mockDiscoverPreview.mockResolvedValueOnce({
      ok: true,
      endpoints: {
        issuer: "https://accounts.google.com",
        authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
        token_endpoint: "https://oauth2.googleapis.com/token",
        jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
        userinfo_endpoint: "https://openidconnect.googleapis.com/v1/userinfo",
      },
    });
    renderEditorAt("/admin/settings/identity/providers/new");

    await screen.findByRole("button", { name: "Discover" });
    fireEvent.change(screen.getByLabelText("Issuer URL"), {
      target: { value: "https://accounts.google.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Discover" }));

    await waitFor(() =>
      expect(mockDiscoverPreview).toHaveBeenCalledWith("https://accounts.google.com"),
    );
    await screen.findByDisplayValue("https://accounts.google.com/o/oauth2/v2/auth");
  });

  it("Test connection includes non-empty endpoints in the draft body", async () => {
    // Fill in all endpoint fields manually in create mode so oidcTestBodyFromDraft
    // hits the truthy branches for authorization_endpoint, token_endpoint, jwks_uri.
    mockTestDraft.mockResolvedValueOnce({ ok: true });
    renderEditorAt("/admin/settings/identity/providers/new");

    await screen.findByLabelText("Issuer URL");
    fireEvent.change(screen.getByLabelText("Issuer URL"), {
      target: { value: "https://accounts.google.com" },
    });
    fireEvent.change(screen.getByLabelText("Authorization endpoint"), {
      target: { value: "https://accounts.google.com/o/oauth2/v2/auth" },
    });
    fireEvent.change(screen.getByLabelText("Token endpoint"), {
      target: { value: "https://oauth2.googleapis.com/token" },
    });
    fireEvent.change(screen.getByLabelText("JWKS URI"), {
      target: { value: "https://www.googleapis.com/oauth2/v3/certs" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    await waitFor(() =>
      expect(mockTestDraft).toHaveBeenCalledWith({
        issuer: "https://accounts.google.com",
        authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
        token_endpoint: "https://oauth2.googleapis.com/token",
        jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
      }),
    );
  });
});

describe("IdentityProviderEditor — discover & test error paths", () => {
  it("shows error toast when Discover is clicked without an issuer (create mode)", async () => {
    renderEditorAt("/admin/settings/identity/providers/new");
    await screen.findByRole("button", { name: "Discover" });
    fireEvent.click(screen.getByRole("button", { name: "Discover" }));
    await screen.findByText("Issuer URL is required for discovery.");
    expect(mockDiscoverPreview).not.toHaveBeenCalled();
  });

  it("shows error toast when Test is clicked without an issuer", async () => {
    renderEditorAt("/admin/settings/identity/providers/new");
    await screen.findByRole("button", { name: "Test connection" });
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    await screen.findByText("Issuer URL is required to test the connection.");
    expect(mockTestDraft).not.toHaveBeenCalled();
  });

  it("redirects to login when discover preview returns 401 (create mode)", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockDiscoverPreview.mockRejectedValueOnce(new ApiError(401, "authentication_required"));
    const assignSpy = vi.fn();
    const locationDescriptor = Object.getOwnPropertyDescriptor(window, "location");
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { pathname: "/admin/settings/identity/providers/new", assign: assignSpy },
    });
    try {
      renderEditorAt("/admin/settings/identity/providers/new");
      await screen.findByRole("button", { name: "Discover" });
      fireEvent.change(screen.getByLabelText("Issuer URL"), {
        target: { value: "https://accounts.google.com" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Discover" }));
      await waitFor(() =>
        expect(assignSpy).toHaveBeenCalledWith(expect.stringContaining("/login?next=")),
      );
    } finally {
      if (locationDescriptor) Object.defineProperty(window, "location", locationDescriptor);
    }
  });

  it("shows error toast when discover preview fails generically (create mode)", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockDiscoverPreview.mockRejectedValueOnce(new ApiError(400, "No OIDC metadata found."));
    renderEditorAt("/admin/settings/identity/providers/new");
    await screen.findByRole("button", { name: "Discover" });
    fireEvent.change(screen.getByLabelText("Issuer URL"), {
      target: { value: "https://accounts.google.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Discover" }));
    expect(await screen.findByText("No OIDC metadata found.")).toBeTruthy();
  });

  it("redirects to login when Discover returns 401", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockFetch.mockResolvedValueOnce(validDetail);
    mockDiscover.mockRejectedValueOnce(new ApiError(401, "authentication_required"));
    const assignSpy = vi.fn();
    const locationDescriptor = Object.getOwnPropertyDescriptor(window, "location");
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { pathname: "/admin/settings/identity/providers/p1", assign: assignSpy },
    });
    try {
      renderEditorAt("/admin/settings/identity/providers/p1");
      await screen.findByRole("button", { name: "Discover" });
      fireEvent.click(screen.getByRole("button", { name: "Discover" }));
      await waitFor(() =>
        expect(assignSpy).toHaveBeenCalledWith(expect.stringContaining("/login?next=")),
      );
    } finally {
      if (locationDescriptor) Object.defineProperty(window, "location", locationDescriptor);
    }
  });

  it("shows an error toast when Discover fails generically", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockFetch.mockResolvedValueOnce(validDetail);
    mockDiscover.mockRejectedValueOnce(new ApiError(400, "Discovery failed."));
    renderEditorAt("/admin/settings/identity/providers/p1");
    await screen.findByRole("button", { name: "Discover" });
    fireEvent.click(screen.getByRole("button", { name: "Discover" }));
    expect(await screen.findByText("Discovery failed.")).toBeTruthy();
  });

  it("maps discovery_failed machine code to actionable issuer guidance", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockFetch.mockResolvedValueOnce(validDetail);
    mockDiscover.mockRejectedValueOnce(new ApiError(400, "discovery_failed", "discovery_failed"));
    renderEditorAt("/admin/settings/identity/providers/p1");
    await screen.findByRole("button", { name: "Discover" });
    fireEvent.click(screen.getByRole("button", { name: "Discover" }));
    await screen.findByText(/OIDC discovery/);
    expect(screen.queryByText("Discovery failed.")).toBeNull();
  });

  it("redirects to login when Test returns 401", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockFetch.mockResolvedValueOnce(validDetail);
    mockTestDraft.mockRejectedValueOnce(new ApiError(401, "authentication_required"));
    const assignSpy = vi.fn();
    const locationDescriptor = Object.getOwnPropertyDescriptor(window, "location");
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { pathname: "/admin/settings/identity/providers/p1", assign: assignSpy },
    });
    try {
      renderEditorAt("/admin/settings/identity/providers/p1");
      await screen.findByRole("button", { name: "Test connection" });
      fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
      await waitFor(() =>
        expect(assignSpy).toHaveBeenCalledWith(expect.stringContaining("/login?next=")),
      );
    } finally {
      if (locationDescriptor) Object.defineProperty(window, "location", locationDescriptor);
    }
  });

  it("shows an error toast when Test fails generically", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockFetch.mockResolvedValueOnce(validDetail);
    mockTestDraft.mockRejectedValueOnce(new ApiError(500, "Connection test failed."));
    renderEditorAt("/admin/settings/identity/providers/p1");
    await screen.findByRole("button", { name: "Test connection" });
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    expect(await screen.findByText("Connection test failed.")).toBeTruthy();
  });

  it("maps invalid_issuer machine code to HTTPS guidance on test", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockFetch.mockResolvedValueOnce(validDetail);
    mockTestDraft.mockRejectedValueOnce(new ApiError(400, "invalid_issuer", "invalid_issuer"));
    renderEditorAt("/admin/settings/identity/providers/p1");
    await screen.findByRole("button", { name: "Test connection" });
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    await screen.findByText(/Issuer URL must use HTTPS/);
    await screen.findByText(/SSO_PRIVATE_DESTINATION_ALLOWLIST/);
    expect(screen.queryByText("Connection test failed.")).toBeNull();
  });

  it("ignores stale draft-test response when issuer changed mid-flight (edit mode)", async () => {
    let resolveTest!: (v: { ok: boolean }) => void;
    mockFetch.mockResolvedValueOnce(validDetail);
    mockTestDraft.mockReturnValueOnce(new Promise((res) => { resolveTest = res; }));
    renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByRole("button", { name: "Test connection" });
    // Test request fires with current issuer (accounts.google.com).
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    // Change issuer while test request is in flight — draft diverges from testedBody.
    fireEvent.change(screen.getByLabelText("Issuer URL"), {
      target: { value: "https://different.example.com" },
    });

    // Resolve the stale response — should not show a toast.
    resolveTest({ ok: true });
    await new Promise((r) => setTimeout(r, 50));

    expect(screen.queryByText("Connection test passed.")).toBeNull();
  });

  it("Save is disabled while discover preview is in flight (create mode)", async () => {
    let resolveDiscover!: (v: Awaited<ReturnType<typeof mockDiscoverPreview>>) => void;
    mockDiscoverPreview.mockReturnValueOnce(new Promise((res) => { resolveDiscover = res; }));
    renderEditorAt("/admin/settings/identity/providers/new");

    await screen.findByLabelText("Issuer URL");
    fireEvent.change(screen.getByLabelText("Issuer URL"), {
      target: { value: "https://accounts.google.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Discover" }));

    // Save must be disabled while discovering is true.
    expect(
      (screen.getByRole("button", { name: "Create provider" }) as HTMLButtonElement).disabled,
    ).toBe(true);

    resolveDiscover({
      ok: true,
      endpoints: {
        issuer: "https://accounts.google.com",
        authorization_endpoint: "https://accounts.google.com/auth",
        token_endpoint: "https://accounts.google.com/token",
        jwks_uri: "https://accounts.google.com/jwks",
        userinfo_endpoint: null,
      },
    });

    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Create provider" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
  });

  it("ignores stale discover-preview response when issuer changed mid-flight (create mode)", async () => {
    let resolveDiscover!: (v: ReturnType<typeof mockDiscoverPreview.mock.results[0]["value"]>) => void;
    mockDiscoverPreview.mockReturnValueOnce(
      new Promise((res) => {
        resolveDiscover = res as typeof resolveDiscover;
      }),
    );
    renderEditorAt("/admin/settings/identity/providers/new");

    await screen.findByLabelText("Issuer URL");
    fireEvent.change(screen.getByLabelText("Issuer URL"), {
      target: { value: "https://a.example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Discover" }));

    // Change issuer while request is in flight — triggers nonce mismatch.
    fireEvent.change(screen.getByLabelText("Issuer URL"), {
      target: { value: "https://b.example.com" },
    });

    // Resolve the stale (A) response — should not touch the draft or show a toast.
    resolveDiscover({
      ok: true,
      endpoints: {
        issuer: "https://a.example.com",
        authorization_endpoint: "https://a.example.com/auth",
        token_endpoint: "https://a.example.com/token",
        jwks_uri: "https://a.example.com/jwks",
        userinfo_endpoint: null,
      },
    } as Awaited<ReturnType<typeof mockDiscoverPreview>>);

    // Give React a chance to flush any state updates the stale response might cause.
    await new Promise((r) => setTimeout(r, 50));

    // Issuer must remain B, and no endpoints for A should appear.
    expect(screen.getByDisplayValue("https://b.example.com")).toBeTruthy();
    expect(screen.queryByDisplayValue("https://a.example.com/auth")).toBeNull();
    expect(screen.queryByText("Endpoints discovered from the issuer.")).toBeNull();
  });

  it("ignores stale draft-test response when issuer changed mid-flight (create mode)", async () => {
    let resolveTest!: (v: { ok: boolean }) => void;
    mockTestDraft.mockReturnValueOnce(new Promise((res) => { resolveTest = res; }));
    renderEditorAt("/admin/settings/identity/providers/new");

    await screen.findByLabelText("Issuer URL");
    fireEvent.change(screen.getByLabelText("Issuer URL"), {
      target: { value: "https://a.example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    // Change issuer while test request is in flight.
    fireEvent.change(screen.getByLabelText("Issuer URL"), {
      target: { value: "https://b.example.com" },
    });

    // Resolve the stale (A) test — should not show a toast.
    resolveTest({ ok: true });

    await new Promise((r) => setTimeout(r, 50));

    expect(screen.queryByText("Connection test passed.")).toBeNull();
  });

  it("ignores stale draft-test response when endpoint changed mid-flight (create mode)", async () => {
    let resolveTest!: (v: { ok: boolean }) => void;
    mockTestDraft.mockReturnValueOnce(new Promise((res) => { resolveTest = res; }));
    renderEditorAt("/admin/settings/identity/providers/new");

    await screen.findByLabelText("Issuer URL");
    fireEvent.change(screen.getByLabelText("Issuer URL"), {
      target: { value: "https://idp.example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    // Change an endpoint while issuer stays the same — old guard would not catch this.
    fireEvent.change(screen.getByLabelText("Authorization endpoint"), {
      target: { value: "https://idp.example.com/new-auth" },
    });

    // Resolve the stale test — should not show a toast.
    resolveTest({ ok: true });

    await new Promise((r) => setTimeout(r, 50));

    expect(screen.queryByText("Connection test passed.")).toBeNull();
  });
});

describe("IdentityProviderEditor — repeater onChange coverage", () => {
  it("changing the Role select updates the saved mapping role and re-derives its scope", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    mockUpdate.mockResolvedValueOnce(validDetail);
    renderEditorAt("/admin/settings/identity/providers/p1");
    await screen.findByDisplayValue("admins");
    fireEvent.click(screen.getByRole("button", { name: /^Role,/ }));
    fireEvent.click(screen.getByRole("button", { name: "operator" }));
    // Switching role clears scope_id (organization "org-1" isn't a valid event id).
    expect(await screen.findByRole("button", { name: "Event, none selected" })).toBeTruthy();
    fireEvent.click(await screen.findByLabelText("Event"));
    fireEvent.click(await screen.findByRole("button", { name: "Spring Summit" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    expect(mockUpdate.mock.calls[0][1].mappings[0]).toMatchObject({
      role: "operator",
      scope_type: "event",
      scope_id: "evt-1",
    });
  });

  it("typing into the scope_id field is carried through on save", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    mockUpdate.mockResolvedValueOnce(validDetail);
    renderEditorAt("/admin/settings/identity/providers/p1");
    await screen.findByDisplayValue("admins");
    // The row is already admin/organization (from validDetail); just retarget its Organization picker.
    fireEvent.click(await screen.findByLabelText("Organization"));
    fireEvent.click(await screen.findByRole("button", { name: "Acme Events" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    expect(mockUpdate.mock.calls[0][1].mappings[0]).toMatchObject({
      scope_type: "organization",
      scope_id: "org-2",
    });
  });

  it("scope always tracks role: switching role away from and back to instance-scoped shows/hides the id field", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    mockUpdate.mockResolvedValueOnce(validDetail);
    renderEditorAt("/admin/settings/identity/providers/p1");
    await screen.findByDisplayValue("admins");

    fireEvent.click(screen.getByRole("button", { name: /^Role,/ }));
    fireEvent.click(screen.getByRole("button", { name: "operator" }));
    expect(await screen.findByLabelText("Event")).toBeTruthy();
    fireEvent.click(await screen.findByLabelText("Event"));
    fireEvent.click(await screen.findByRole("button", { name: "Spring Summit" }));

    // Switching to superadmin (instance-scoped) drops the scope_id field entirely, and clears
    // the value it held — a stale event id must not silently survive under the "instance" scope
    // it no longer applies to.
    fireEvent.click(screen.getByRole("button", { name: /^Role,/ }));
    fireEvent.click(screen.getByRole("button", { name: "superadmin" }));
    expect(screen.queryByLabelText("Event")).toBeNull();
    expect(screen.queryByLabelText("Organization")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    expect(mockUpdate.mock.calls[0][1].mappings[0]).toMatchObject({
      role: "superadmin",
      scope_type: "instance",
      scope_id: null,
    });
  });
});

describe("IdentityProviderEditor — legacy invalid mapping scope_type (Codex P2)", () => {
  it("self-heals a legacy/mismatched scope_type to the one its role requires, instead of blocking save", async () => {
    const legacyDetail = {
      ...validDetail,
      mappings: [{ group: "admins", role: "admin", scope_type: "legacy_scope", scope_id: "" }],
    };
    mockFetch.mockResolvedValueOnce(legacyDetail);
    mockUpdate.mockResolvedValueOnce(legacyDetail);
    renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByDisplayValue("admins");
    // scope_type is now always derived from role (withScopeForRole), not read from the server
    // as-is - a legacy or otherwise mismatched stored value self-heals to "organization" (what
    // "admin" requires) on load, same as it would for any other role/scope mismatch.
    expect(screen.getByRole("button", { name: /^Scope, organization/ })).toBeTruthy();
    fireEvent.click(await screen.findByLabelText("Organization"));
    fireEvent.click(await screen.findByRole("button", { name: "Nethervane Org" }));

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    expect(mockUpdate.mock.calls[0][1].mappings[0]).toMatchObject({
      role: "admin",
      scope_type: "organization",
      scope_id: "org-9",
    });
  });

  it("marks the form dirty as soon as a stored superadmin mapping self-heals to instance scope, so an unrelated save can't silently promote it (security regression)", async () => {
    // A stored superadmin row at a non-instance scope is inert under the app's exact-match scope
    // model (nothing checks superadmin outside instance scope) - but self-healing rewrites it to
    // instance, an immediately-live, fully-privileged grant, with no scope_id field to force the
    // operator to notice. baselineMappings must NOT also be healed, or this becomes invisible.
    const legacyDetail = {
      ...validDetail,
      mappings: [{ group: "execs", role: "superadmin", scope_type: "organization", scope_id: "org-777" }],
    };
    mockFetch.mockResolvedValueOnce(legacyDetail);
    const { router } = renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByDisplayValue("execs");
    // Confirm the row actually displays the healed (instance) scope.
    expect(screen.getByRole("button", { name: /^Scope, instance/ })).toBeTruthy();
    // The self-heal must already count as a pending change before a navigation can exercise the
    // blocker. Save is enabled exactly when the editor's dirty calculation has observed the
    // healed mapping against its unhealed baseline.
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(false));

    // Navigate away (router-level, exercising the same useBlocker a real in-app link would)
    // without touching anything else in the form.
    await act(async () => {
      await router.navigate("/admin/settings/identity/providers");
    });

    // findByRole, not a direct assertion: the ConfirmDialog opens from a useEffect reacting to
    // the blocker's own state transition (see IdentityProviderEditor.tsx), one render tick after
    // navigate() itself resolves - the same reason every other discard-prompt assertion in this
    // file and IdentityProviderEditor.test.tsx already retries here instead of asserting immediately.
    // Extended timeout (default 1000ms is occasionally too tight under CI load for this specific
    // multi-tick transition - observed flaky CI failures at 3000ms too, never reproduced locally
    // across repeated isolated and full-suite runs; same pattern already used in
    // SettingsPanels.rendering.test.tsx for comparable async-transition assertions).
    await screen.findByRole("button", { name: "Discard" }, { timeout: 8000 });
  });
});

describe("IdentityProviderEditor — create with a mapping", () => {
  it("POSTs a new provider with the repeater mapping carried through", async () => {
    mockCreate.mockResolvedValueOnce(validDetail);
    renderEditorAt("/admin/settings/identity/providers/new");

    await screen.findByRole("button", { name: "Create provider" });
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Google" } });
    fireEvent.change(screen.getByLabelText("Issuer URL"), { target: { value: "https://accounts.google.com" } });
    fireEvent.change(screen.getByLabelText("Client ID"), { target: { value: "client-123" } });
    fireEvent.change(screen.getByLabelText("Client secret"), { target: { value: "secret-abc" } });

    fireEvent.click(screen.getByRole("button", { name: "Add mapping" }));
    fireEvent.change(screen.getAllByLabelText("Group")[0], { target: { value: "admins" } });
    // A new row defaults to operator, which is always event-scoped and needs an Event.
    fireEvent.click(await screen.findByLabelText("Event"));
    fireEvent.click(await screen.findByRole("button", { name: "Autumn Kickoff" }));

    fireEvent.click(screen.getByRole("button", { name: "Create provider" }));
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    const body = mockCreate.mock.calls[0][0];
    expect(body.mappings).toEqual([{ group: "admins", role: "operator", scope_type: "event", scope_id: "evt-9" }]);
  });
});

describe("IdentityProviderEditor — discover baseline refresh (Codex P2)", () => {
  it("does not flag the form dirty after Discover (endpoints already saved)", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    const discoveredProvider = {
      ...validDetail,
      issuer: "https://accounts.google.com",
      authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
      token_endpoint: "https://oauth2.googleapis.com/token",
      jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
      userinfo_endpoint: "https://openidconnect.googleapis.com/v1/userinfo",
    };
    mockDiscover.mockResolvedValueOnce({
      ok: true,
      endpoints: {
        issuer: "https://accounts.google.com",
        authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
        token_endpoint: "https://oauth2.googleapis.com/token",
        jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
        userinfo_endpoint: "https://openidconnect.googleapis.com/v1/userinfo",
      },
      provider: discoveredProvider,
    });
    renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByRole("button", { name: "Discover" });
    fireEvent.click(screen.getByRole("button", { name: "Discover" }));

    await waitFor(() => expect(mockDiscover).toHaveBeenCalledWith("p1"));
    // Wait for the discovered endpoint to land in the field so setDraft/setBaseline
    // have both applied before we exercise the dirty guard.
    await screen.findByDisplayValue("https://accounts.google.com/o/oauth2/v2/auth");
    // Endpoints were persisted by Discover, so the form must not be dirty —
    // Cancel navigates away WITHOUT a discard prompt.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
    await screen.findByText("providers-list");
  });

  it("falls back to a targeted baseline patch when Discover returns no provider echo", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    mockDiscover.mockResolvedValueOnce({
      ok: true,
      endpoints: {
        issuer: "https://accounts.google.com",
        authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
        token_endpoint: "https://oauth2.googleapis.com/token",
        jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
        userinfo_endpoint: "https://openidconnect.googleapis.com/v1/userinfo",
      },
      provider: null,
    });
    renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByRole("button", { name: "Discover" });
    fireEvent.click(screen.getByRole("button", { name: "Discover" }));
    await screen.findByDisplayValue("https://accounts.google.com/o/oauth2/v2/auth");
    // Fallback path patches baseline with the discovered fields, so the form
    // is not dirty and Cancel navigates without a prompt.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
    await screen.findByText("providers-list");
  });
});

describe("IdentityProviderEditor — submit error paths", () => {
  it("redirects to login when the update PUT returns 401", async () => {    const { ApiError } = await import("../../src/api/client.js");
    mockFetch.mockResolvedValueOnce(validDetail);
    mockUpdate.mockRejectedValueOnce(new ApiError(401, "authentication_required"));
    const assignSpy = vi.fn();
    const locationDescriptor = Object.getOwnPropertyDescriptor(window, "location");
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { pathname: "/admin/settings/identity/providers/p1", assign: assignSpy },
    });
    try {
      renderEditorAt("/admin/settings/identity/providers/p1");
      await screen.findByDisplayValue("Google");
      // Save is disabled on a clean load - dirty the field so it becomes clickable.
      fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Google Workspace" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() =>
        expect(assignSpy).toHaveBeenCalledWith(expect.stringContaining("/login?next=")),
      );
    } finally {
      if (locationDescriptor) Object.defineProperty(window, "location", locationDescriptor);
    }
  });
});

describe("IdentityProviderEditor — legacy invalid mapping role (Codex P2)", () => {
  it("renders the invalid role inline and blocks save with a row error", async () => {
    const legacyDetail = {
      ...validDetail,
      mappings: [{ group: "admins", role: "owner", scope_type: "instance", scope_id: "" }],
    };
    mockFetch.mockResolvedValueOnce(legacyDetail);
    renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByDisplayValue("admins");
    // The legacy role is outside MAPPING_ROLES → an "(invalid — pick a role)"
    // option is rendered so the operator sees the bad value, carried in the
    // trigger's own accessible name (CodeRabbit).
    expect(screen.getByRole("button", { name: /^Role, owner \(invalid/ })).toBeTruthy();

    // Save is disabled on a clean load - dirty an unrelated field so it becomes clickable,
    // exercising the mapping validation that still covers the untouched, already-invalid role.
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Google Workspace" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("Pick a role.");
    expect(mockUpdate).not.toHaveBeenCalled();

    // Bug 2: the role/scope error spans must not become extra flex items — each
    // Select + its error span is wrapped in a single cell. This mapping's scope
    // is "instance" (no Organization/Event ID field), so the row has 4 direct
    // children: Group cell, Role cell, Scope cell, Remove.
    const row = document.querySelector(".identity-mappings__row");
    expect(row).toBeTruthy();
    expect(row!.children).toHaveLength(4);
    // The role error span is nested inside the Role cell, not a direct flex child.
    const roleError = screen.getByText("Pick a role.");
    expect(row!.contains(roleError)).toBe(true);
    expect(Array.from(row!.children).includes(roleError as Element)).toBe(false);
  });
});

describe("IdentityProviderEditor — stale discover guard (Bugbot high)", () => {
  it("does not merge A's discovered endpoints onto B after an A→B navigation mid-discover", async () => {
    const detailA = {
      ...validDetail,
      id: "a",
      display_name: "Provider A",
      authorization_endpoint: "https://a.example/auth",
      token_endpoint: "https://a.example/token",
      jwks_uri: "https://a.example/jwks",
      userinfo_endpoint: "https://a.example/userinfo",
    };
    const detailB = {
      ...validDetail,
      id: "b",
      display_name: "Provider B",
      authorization_endpoint: "https://b.example/auth",
      token_endpoint: "https://b.example/token",
      jwks_uri: "https://b.example/jwks",
      userinfo_endpoint: "https://b.example/userinfo",
      mappings: [],
    };
    mockFetch.mockResolvedValueOnce(detailA);
    mockFetch.mockResolvedValueOnce(detailB);

    // A pending discover we resolve manually after navigating to B.
    let resolveDiscover!: (value: {
      ok: true;
      endpoints: {
        issuer: string;
        authorization_endpoint: string;
        token_endpoint: string;
        jwks_uri: string;
        userinfo_endpoint: string | null;
      };
      provider: typeof validDetail;
    }) => void;
    mockDiscover.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDiscover = resolve;
        }),
    );

    const { router } = renderEditorAt("/admin/settings/identity/providers/a");
    await screen.findByDisplayValue("Provider A");
    fireEvent.click(screen.getByRole("button", { name: "Discover" }));

    // Navigate to B while A's discover is still in flight.
    await act(async () => {
      await router.navigate("/admin/settings/identity/providers/b");
    });
    await screen.findByDisplayValue("Provider B");

    // Now resolve A's discover — it must NOT touch B's draft.
    resolveDiscover({
      ok: true,
      endpoints: {
        issuer: "https://a.example",
        authorization_endpoint: "https://a.example/auth",
        token_endpoint: "https://a.example/token",
        jwks_uri: "https://a.example/jwks",
        userinfo_endpoint: "https://a.example/userinfo",
      },
      provider: detailA,
    });

    // Give the stale resolution a chance to (incorrectly) apply.
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText("Endpoints discovered from the issuer.")).toBeNull();
    // B's endpoints are unchanged — A's values did not leak across.
    expect(screen.getByDisplayValue("https://b.example/auth")).toBeTruthy();
    // Bug 1: the busy flags must be reset on B, so Discover/Test/Save are not
    // permanently disabled by A's in-flight request.
    await waitFor(() => {
      const discoverBtn = screen.getByRole("button", { name: "Discover" });
      expect(discoverBtn.hasAttribute("disabled")).toBe(false);
    });
  });
});
