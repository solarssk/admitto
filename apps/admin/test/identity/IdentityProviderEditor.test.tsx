// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RouterProvider } from "react-router/dom";
import { createMemoryRouter, Link, Outlet } from "react-router";
import { render } from "@testing-library/react";
import { ToastProvider } from "@admitto/ui";
import { IdentityProviderEditor } from "../../src/identity/IdentityProviderEditor.js";
import { clickDiscardUnsavedChanges, clickKeepEditing } from "../test-utils.js";

vi.mock("../../src/api/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/api/client.js")>();
  return {
    ...actual,
    fetchIdentityProvider: vi.fn(),
    createIdentityProvider: vi.fn(),
    updateIdentityProvider: vi.fn(),
    fetchAdminEvents: vi.fn(),
    fetchAdminOrganizations: vi.fn(),
  };
});

import {
  fetchIdentityProvider,
  createIdentityProvider,
  updateIdentityProvider,
  fetchAdminEvents,
  fetchAdminOrganizations,
} from "../../src/api/client.js";

const mockFetch = vi.mocked(fetchIdentityProvider);
const mockCreate = vi.mocked(createIdentityProvider);
const mockUpdate = vi.mocked(updateIdentityProvider);
// This suite never exercises the mapping repeater's event/organization pickers directly - just
// give them a stable, empty resolution so the repeater's own fetch-on-mount doesn't reject
// unhandled in every test here (clearAllMocks in afterEach clears call history, not this).
vi.mocked(fetchAdminEvents).mockResolvedValue([]);
vi.mocked(fetchAdminOrganizations).mockResolvedValue([]);

function renderEditorAt(path: string) {
  // createMemoryRouter + RouterProvider (not the component <MemoryRouter>) so the
  // editor's `useBlocker` has a DataRouterContext. The pathless layout route
  // renders a "Providers" link so in-app navigation away from a dirty draft can
  // be exercised — that path is what the router-level dirty guard must catch.
  const router = createMemoryRouter(
    [
      {
        element: (
          <div>
            <Link to="/admin/settings/identity/providers">Providers</Link>
            <Outlet />
          </div>
        ),
        children: [
          { path: "/admin/settings/identity/providers/new", element: <IdentityProviderEditor mode="create" /> },
          {
            path: "/admin/settings/identity/providers/:providerId",
            element: <IdentityProviderEditor mode="edit" />,
          },
          {
            path: "/admin/settings/identity/providers",
            element: <div>providers-list</div>,
          },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  return { router, ...render(
    <ToastProvider>
      <RouterProvider router={router} />
    </ToastProvider>,
  ) };
}

const validDetail = {
  id: "p1",
  provider_type: "oidc",
  display_name: "Google",
  issuer: "https://accounts.google.com",
  client_id: "client-123",
  has_client_secret: true,
  authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
  token_endpoint: "https://oauth2.googleapis.com/token",
  jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
  userinfo_endpoint: "https://openidconnect.googleapis.com/v1/userinfo",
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
  vi.useRealTimers();
});

describe("IdentityProviderEditor — edit loading", () => {
  it("shows the loading spinner once the fetch has genuinely taken a moment", () => {
    mockFetch.mockImplementationOnce(() => new Promise(() => {}));
    vi.useFakeTimers();
    renderEditorAt("/admin/settings/identity/providers/p1");
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.getByLabelText("Loading provider")).toBeTruthy();
  });

  it("shows the title and a working close button even while still loading (Sonar/PO review)", () => {
    mockFetch.mockImplementationOnce(() => new Promise(() => {}));
    renderEditorAt("/admin/settings/identity/providers/p1");

    expect(screen.getByText("Edit identity provider")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByText("providers-list")).toBeTruthy();
  });

  it("ignores a backdrop click, including while still loading", () => {
    // Backdrop-click is deliberately inert (not a close action) - a superadmin mid-edit
    // shouldn't lose work to a stray click outside the panel. The dialog renders via
    // createPortal(document.body), not inside the render() container.
    mockFetch.mockImplementationOnce(() => new Promise(() => {}));
    const { router } = renderEditorAt("/admin/settings/identity/providers/p1");

    fireEvent.click(document.querySelector(".identity-modal__backdrop")!);

    expect(router.state.location.pathname).toBe("/admin/settings/identity/providers/p1");
  });

  it("moves focus into the modal once the load resolves, instead of leaving it stuck outside (Sonar/PO review)", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    renderEditorAt("/admin/settings/identity/providers/p1");

    await waitFor(() => {
      const panel = document.querySelector(".identity-modal__panel");
      expect(panel?.contains(document.activeElement)).toBe(true);
    });
  });
});

describe("IdentityProviderEditor — field hints", () => {
  it("warns against pasting the .well-known discovery URL into Issuer URL", async () => {
    renderEditorAt("/admin/settings/identity/providers/new");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Create provider" })).toBeTruthy();
    });
    expect(screen.getByText(/not the \/\.well-known\/openid-configuration document/)).toBeTruthy();
  });

  it("hints the Client secret field even in create mode, where there's no stored secret to preserve", async () => {
    renderEditorAt("/admin/settings/identity/providers/new");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Create provider" })).toBeTruthy();
    });
    expect(screen.getByText("From the same application registration as the Client ID above.")).toBeTruthy();
  });
});

describe("IdentityProviderEditor — create", () => {
  it("blocks submit and shows validation errors when required fields are empty", async () => {
    renderEditorAt("/admin/settings/identity/providers/new");

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Create provider" })).toBeTruthy();
    });
    // Create is disabled on a still-empty draft - dirty an unrelated field so it becomes
    // clickable, leaving Display name blank to exercise the validation being tested.
    fireEvent.change(screen.getByLabelText("Issuer URL"), {
      target: { value: "https://accounts.google.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create provider" }));

    await waitFor(() => {
      expect(screen.getByText("Display name is required.")).toBeTruthy();
    });
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("creates the provider and navigates back to the list on valid submit", async () => {
    mockCreate.mockResolvedValueOnce(validDetail);
    renderEditorAt("/admin/settings/identity/providers/new");

    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Google" } });
    fireEvent.change(screen.getByLabelText("Issuer URL"), {
      target: { value: "https://accounts.google.com" },
    });
    fireEvent.change(screen.getByLabelText("Client ID"), { target: { value: "client-123" } });
    fireEvent.change(screen.getByLabelText("Client secret"), { target: { value: "secret-abc" } });

    fireEvent.click(screen.getByRole("button", { name: "Create provider" }));

    await waitFor(() => {
      expect(mockCreate).toHaveBeenCalledTimes(1);
    });
    const body = mockCreate.mock.calls[0][0];
    expect(body.display_name).toBe("Google");
    expect(body.client_secret).toBe("secret-abc");
    expect(body.mappings).toEqual([]);
    // Blank optional endpoint/claim fields are omitted (undefined), not sent as "".
    expect(body.authorization_endpoint).toBeUndefined();
    expect(body.claim_email).toBeUndefined();
    await waitFor(() => {
      expect(screen.getByText("providers-list")).toBeTruthy();
    });
  });

  it("keeps the modal open when Close is clicked or Escape is pressed while creating", async () => {
    let resolveCreate: (r: typeof validDetail) => void = () => {};
    mockCreate.mockImplementationOnce(() => new Promise((resolve) => { resolveCreate = resolve; }));
    renderEditorAt("/admin/settings/identity/providers/new");

    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Google" } });
    fireEvent.change(screen.getByLabelText("Issuer URL"), {
      target: { value: "https://accounts.google.com" },
    });
    fireEvent.change(screen.getByLabelText("Client ID"), { target: { value: "client-123" } });
    fireEvent.change(screen.getByLabelText("Client secret"), { target: { value: "secret-abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Create provider" }));
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));

    const closeButton = screen.getByRole("button", { name: "Close" });
    expect(closeButton.hasAttribute("disabled")).toBe(true);
    fireEvent.click(closeButton);
    expect(screen.queryByText("providers-list")).toBeNull();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByText("providers-list")).toBeNull();

    resolveCreate(validDetail);
    expect(await screen.findByText("providers-list")).toBeTruthy();
  });
});

describe("IdentityProviderEditor — edit", () => {
  it("loads the provider and PUTs the full form with mappings carried through", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    mockUpdate.mockResolvedValueOnce(validDetail);
    renderEditorAt("/admin/settings/identity/providers/p1");

    await waitFor(() => {
      expect(screen.getByDisplayValue("Google")).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Google SSO" } });
    // Leave client secret blank → must NOT be sent (kept).
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith("p1", expect.objectContaining({ display_name: "Google SSO" }));
    });
    const body = mockUpdate.mock.calls[0][1];
    expect(body.client_secret).toBeUndefined();
    expect(body.mappings).toEqual([{ group: "admins", role: "admin", scope_type: "organization", scope_id: "org-1" }]);
    expect(body.login_button_label).toBe("Continue with Google");
  });

  it("renders a not-found state when the provider is missing", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockFetch.mockRejectedValueOnce(new ApiError(404, "not_found", "not_found"));
    renderEditorAt("/admin/settings/identity/providers/missing");

    await waitFor(() => {
      expect(screen.getByText("This provider no longer exists.")).toBeTruthy();
    });
    expect(screen.getByText("This provider no longer exists.").closest("[role='alert']")).not.toBeNull();
    expect(screen.getByRole("alert").querySelector("p > i.ti-circle-x.failure-icon--large")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("re-fetches when navigating from one provider edit URL to another (no stale save)", async () => {
    mockFetch.mockResolvedValueOnce(validDetail); // p1
    const p2Detail = { ...validDetail, id: "p2", display_name: "Okta", issuer: "https://okta.example.com" };
    mockFetch.mockResolvedValueOnce(p2Detail); // p2
    mockUpdate.mockResolvedValueOnce(p2Detail);
    const { router } = renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByDisplayValue("Google");

    // In-app nav to a different provider's edit URL: the editor must re-fetch,
    // not keep p1's data on screen (which would let Save PUT p1's config onto p2).
    router.navigate("/admin/settings/identity/providers/p2");

    await screen.findByDisplayValue("Okta");
    // Save is disabled on a clean load - dirty the field so it becomes clickable.
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Okta SSO" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith("p2", expect.anything()));
  });

  it("keeps the stored secret when the field is touched then cleared on edit", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    mockUpdate.mockResolvedValueOnce(validDetail);
    renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByDisplayValue("Google");

    // Type then clear the secret: touched=true, value="". Validation must pass
    // (blank = keep stored) and the save body must NOT send an empty secret.
    fireEvent.change(screen.getByLabelText(/client secret/i), { target: { value: "x" } });
    fireEvent.change(screen.getByLabelText(/client secret/i), { target: { value: "" } });
    // Clearing it back to "" is itself a no-op (client_secret_touched re-derives from the
    // current value's length, so it also reverts to false) - dirty an unrelated field so
    // Save is clickable, without changing what's being verified about the secret.
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Google Workspace" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    expect(mockUpdate.mock.calls[0][1].client_secret).toBeUndefined();
  });

  it("redirects to login when the edit fetch returns 401", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    const assignSpy = vi.fn();
    const locationDescriptor = Object.getOwnPropertyDescriptor(window, "location");
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { pathname: "/admin/settings/identity/providers/p1", assign: assignSpy },
    });
    try {
      mockFetch.mockRejectedValueOnce(new ApiError(401, "authentication_required"));
      renderEditorAt("/admin/settings/identity/providers/p1");

      await waitFor(() =>
        expect(assignSpy).toHaveBeenCalledWith(expect.stringContaining("/login?next=")),
      );
    } finally {
      if (locationDescriptor) Object.defineProperty(window, "location", locationDescriptor);
    }
  });

  it("recovers from a load error via the Retry button", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockFetch.mockRejectedValueOnce(new ApiError(500, "boom"));
    mockFetch.mockResolvedValueOnce(validDetail);
    renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByText("Could not load this provider.");
    expect(screen.getByText("Could not load this provider.").closest("[role='alert']")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByDisplayValue("Google")).toBeTruthy();
  });
});

describe("IdentityProviderEditor — dirty guard", () => {
  it("prompts on in-app navigation away from a dirty draft and discards on confirm", async () => {
    renderEditorAt("/admin/settings/identity/providers/new");

    // Make the draft dirty.
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Google" } });

    // In-app navigation via the sidebar "Providers" link (not the Cancel button).
    fireEvent.click(screen.getByRole("link", { name: "Providers" }));

    await clickDiscardUnsavedChanges();
    // On confirm, the blocker proceeds and the providers list renders.
    await waitFor(() => {
      expect(screen.getByText("providers-list")).toBeTruthy();
    });
  });

  it("keeps the dirty draft when the prompt is cancelled", async () => {
    renderEditorAt("/admin/settings/identity/providers/new");

    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Google" } });
    fireEvent.click(screen.getByRole("link", { name: "Providers" }));

    await clickKeepEditing();
    // Cancelled → editor stays, the typed value is preserved, list does not render.
    expect(screen.getByDisplayValue("Google")).toBeTruthy();
    expect(screen.queryByText("providers-list")).toBeNull();
  });

  it("closes the blocked-navigation dialog on a single Escape press instead of reopening a second one (bot review finding)", async () => {
    renderEditorAt("/admin/settings/identity/providers/new");

    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Google" } });
    fireEvent.click(screen.getByRole("link", { name: "Providers" }));
    await screen.findByRole("button", { name: "Discard" });

    fireEvent.keyDown(document, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("button", { name: "Discard" })).toBeNull());
    expect(screen.getByDisplayValue("Google")).toBeTruthy();
    expect(screen.queryByText("providers-list")).toBeNull();
  });

  it("does not prompt when navigating away from a clean draft", async () => {
    renderEditorAt("/admin/settings/identity/providers/new");

    fireEvent.click(screen.getByRole("link", { name: "Providers" }));

    await waitFor(() => {
      expect(screen.getByText("providers-list")).toBeTruthy();
    });
    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
  });

  it("re-arms the dirty guard after a confirmed discard navigation (A→B)", async () => {
    mockFetch.mockResolvedValueOnce(validDetail); // p1
    const p2Detail = { ...validDetail, id: "p2", display_name: "Okta", issuer: "https://okta.example.com" };
    mockFetch.mockResolvedValueOnce(p2Detail); // p2
    const { router } = renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByDisplayValue("Google");

    // Dirty p1, then in-app nav to p2 → prompt → confirm → discard → p2 loads.
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Google X" } });
    router.navigate("/admin/settings/identity/providers/p2");
    await clickDiscardUnsavedChanges();
    await screen.findByDisplayValue("Okta");

    // The bypass must be one-shot: dirty p2 + another navigation must prompt again.
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Okta Y" } });
    router.navigate("/admin/settings/identity/providers");
    expect(await screen.findByRole("button", { name: "Discard" })).toBeTruthy();
  });

  it("clears stale field errors when navigating to another provider (A→B)", async () => {
    mockFetch.mockResolvedValueOnce(validDetail); // p1
    const p2Detail = { ...validDetail, id: "p2", display_name: "Okta", issuer: "https://okta.example.com" };
    mockFetch.mockResolvedValueOnce(p2Detail); // p2
    const { router } = renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByDisplayValue("Google");

    // Trigger a validation error on p1 by clearing a required field and submitting.
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Display name is required.");

    // Dirty (cleared field) → confirm discard → nav to p2 loads clean, no stale error.
    router.navigate("/admin/settings/identity/providers/p2");
    await clickDiscardUnsavedChanges();
    await screen.findByDisplayValue("Okta");
    expect(screen.queryByText("Display name is required.")).toBeNull();
  });

  it("does not mark the draft dirty when the secret is touched then cleared (keep stored)", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByDisplayValue("Google");

    // Type then clear the secret: no effective change (blank = keep stored), so
    // the dirty guard must not prompt on a subsequent in-app navigation.
    fireEvent.change(screen.getByLabelText(/client secret/i), { target: { value: "x" } });
    fireEvent.change(screen.getByLabelText(/client secret/i), { target: { value: "" } });
    fireEvent.click(screen.getByRole("link", { name: "Providers" }));

    await screen.findByText("providers-list");
    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
  });
});

describe("IdentityProviderEditor — coverage", () => {
  it("shows an error toast when create rejects", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockCreate.mockRejectedValueOnce(new ApiError(409, "duplicate_issuer"));
    renderEditorAt("/admin/settings/identity/providers/new");

    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Google" } });
    fireEvent.change(screen.getByLabelText("Issuer URL"), { target: { value: "https://accounts.google.com" } });
    fireEvent.change(screen.getByLabelText("Client ID"), { target: { value: "client-123" } });
    fireEvent.change(screen.getByLabelText("Client secret"), { target: { value: "secret-abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Create provider" }));

    expect(await screen.findByText(/issuer already exists/i)).toBeTruthy();
  });

  it("navigates back to the list from the not-found state", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockFetch.mockRejectedValueOnce(new ApiError(404, "not_found", "not_found"));
    renderEditorAt("/admin/settings/identity/providers/missing");

    await screen.findByText("This provider no longer exists.");
    fireEvent.click(screen.getByRole("button", { name: "Back to providers" }));
    expect(await screen.findByText("providers-list")).toBeTruthy();
  });

  it("edits endpoint, claim, label, and enabled fields and saves them", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    mockUpdate.mockResolvedValueOnce(validDetail);
    renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByDisplayValue("Google");

    // Change every Endpoints / Claims / Login-button / Enabled input to a value
    // DIFFERENT from what validDetail loaded, so the onChange arrows must fire
    // (asserting the loaded values would pass without exercising them).
    fireEvent.change(screen.getByLabelText("Authorization endpoint"), { target: { value: "https://auth.example.com" } });
    fireEvent.change(screen.getByLabelText("Token endpoint"), { target: { value: "https://token.example.com" } });
    fireEvent.change(screen.getByLabelText("JWKS URI"), { target: { value: "https://jwks.example.com" } });
    fireEvent.change(screen.getByLabelText("UserInfo endpoint"), { target: { value: "https://userinfo.example.com" } });
    fireEvent.change(screen.getByLabelText("Email claim"), { target: { value: "upn" } });
    fireEvent.change(screen.getByLabelText("Name claim"), { target: { value: "displayName" } });
    fireEvent.change(screen.getByLabelText("Given name claim"), { target: { value: "givenName" } });
    fireEvent.change(screen.getByLabelText("Family name claim"), { target: { value: "surname" } });
    fireEvent.change(screen.getByLabelText("Phone claim"), { target: { value: "telephoneNumber" } });
    fireEvent.change(screen.getByLabelText("Groups claim"), { target: { value: "memberOf" } });
    fireEvent.change(screen.getByLabelText("SSO login button label"), { target: { value: "Sign in with Google" } });
    // Toggle Enabled off (loaded as true).
    fireEvent.click(screen.getByRole("switch", { name: "Enabled" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    const body = mockUpdate.mock.calls[0][1];
    expect(body.authorization_endpoint).toBe("https://auth.example.com");
    expect(body.token_endpoint).toBe("https://token.example.com");
    expect(body.jwks_uri).toBe("https://jwks.example.com");
    expect(body.userinfo_endpoint).toBe("https://userinfo.example.com");
    expect(body.claim_email).toBe("upn");
    expect(body.claim_name).toBe("displayName");
    expect(body.claim_given_name).toBe("givenName");
    expect(body.claim_family_name).toBe("surname");
    expect(body.claim_phone).toBe("telephoneNumber");
    expect(body.claim_groups).toBe("memberOf");
    expect(body.login_button_label).toBe("Sign in with Google");
    expect(body.enabled).toBe(false);
  });

  it("Cancel with a dirty draft confirms discard then navigates to the list", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByDisplayValue("Google");
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Google X" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await clickDiscardUnsavedChanges();
    expect(await screen.findByText("providers-list")).toBeTruthy();
  });

  it("keeps the editor when the Cancel dialog is dismissed", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByDisplayValue("Google");
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Google X" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await clickKeepEditing();
    expect(screen.queryByText("providers-list")).toBeNull();
    expect(screen.getByDisplayValue("Google X")).toBeTruthy();
  });

  it("install a beforeunload handler while dirty (reload/close guard)", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByDisplayValue("Google");
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Google X" } });

    // Dispatching beforeunload should call preventDefault on the event.
    const event = new Event("beforeunload", { cancelable: true });
    const preventDefault = vi.spyOn(event, "preventDefault");
    window.dispatchEvent(event);
    expect(preventDefault).toHaveBeenCalled();
  });
});

describe("IdentityProviderEditor — Redirect URI", () => {
  it("shows a grey Redirect URI example in create mode, with Copy off until there is an address, same layout as edit", async () => {
    renderEditorAt("/admin/settings/identity/providers/new");
    const field = (await screen.findByLabelText("Redirect URI")) as HTMLInputElement;
    expect(field.readOnly).toBe(true);
    expect(field.value).toBe("");
    expect(field.placeholder).toMatch(/api\/auth\/oidc/);
    expect(field.classList.contains("copy-field__input")).toBe(true);
    expect(
      screen.getByText(/Available to copy once you save this provider for the first time/, {
        exact: false,
      }),
    ).toBeTruthy();
    // Nothing to copy yet: the button is there, as in edit, and it is off.
    expect((screen.getByRole("button", { name: "Copy Redirect URI" }) as HTMLButtonElement).disabled).toBe(true);
    expect(field.closest(".at-inputgroup")?.querySelector(".ti-copy")).toBeTruthy();
  });

  it("shows the Redirect URI with Copy in edit mode from the provider API", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    renderEditorAt("/admin/settings/identity/providers/p1");

    const field = (await screen.findByLabelText("Redirect URI")) as HTMLInputElement;
    expect(field.value).toBe("https://tickets.example.com/api/auth/oidc/p1/callback");
    // The same grey box as the return addresses: read only, not disabled, so its text can be selected by hand.
    expect(field.readOnly).toBe(true);
    expect(field.disabled).toBe(false);
    expect(field.classList.contains("copy-field__input")).toBe(true);
    expect((screen.getByRole("button", { name: "Copy Redirect URI" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText(/Register this exact URL at your identity provider/)).toBeTruthy();
  });

  it("warns when the API returns a null Redirect URI instead of inventing a host", async () => {
    mockFetch.mockResolvedValueOnce({ ...validDetail, redirect_uri: null });
    renderEditorAt("/admin/settings/identity/providers/p1");

    await screen.findByDisplayValue("Google");
    expect(
      await screen.findByText(/Set the Instance URL in Settings → General/),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Redirect URI")).toBeNull();
  });

  it("copies the Redirect URI to the clipboard and toasts success", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    renderEditorAt("/admin/settings/identity/providers/p1");
    await screen.findByLabelText("Redirect URI");
    fireEvent.click(screen.getByRole("button", { name: /Copy/i }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        "https://tickets.example.com/api/auth/oidc/p1/callback",
      );
    });
    expect(await screen.findByText("Copied.")).toBeTruthy();
  });

  it("toasts an error when clipboard write fails", async () => {
    mockFetch.mockResolvedValueOnce(validDetail);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
    });

    renderEditorAt("/admin/settings/identity/providers/p1");
    await screen.findByLabelText("Redirect URI");
    fireEvent.click(screen.getByRole("button", { name: /Copy/i }));

    expect(await screen.findByText("Could not copy. Select the text and copy it by hand.")).toBeTruthy();
  });
});
