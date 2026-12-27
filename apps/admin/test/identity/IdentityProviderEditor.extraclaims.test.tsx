// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RouterProvider } from "react-router/dom";
import { createMemoryRouter } from "react-router";
import { ToastProvider } from "@admitto/ui";
import { IdentityProviderEditor } from "../../src/identity/IdentityProviderEditor.js";
import type { ProviderDetailDto } from "../../src/api/types.js";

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

import { createIdentityProvider, fetchIdentityProvider, updateIdentityProvider } from "../../src/api/client.js";

const mockFetch = vi.mocked(fetchIdentityProvider);
const mockCreate = vi.mocked(createIdentityProvider);
const mockUpdate = vi.mocked(updateIdentityProvider);

const EDIT = "/admin/settings/identity/providers/p1";
const NEW = "/admin/settings/identity/providers/new";
const DEPARTMENT = { claim: "department", label: "Department" };
const COMPANY = { claim: "company_name", label: "Company" };

/** The detail of a provider that lists `extra` as its extra claims, and has no group mapping. */
function detail(extra: ProviderDetailDto["extra_claims"]): ProviderDetailDto {
  return {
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
    extra_claims: extra,
    enabled: true,
    login_button_label: null,
    mappings: [],
    redirect_uri: "https://tickets.example.com/api/auth/oidc/p1/callback",
  };
}

function renderEditorAt(path: string) {
  const router = createMemoryRouter(
    [
      { path: "/admin/settings/identity/providers/new", element: <IdentityProviderEditor mode="create" /> },
      { path: "/admin/settings/identity/providers/:providerId", element: <IdentityProviderEditor mode="edit" /> },
      { path: "/admin/settings/identity/providers", element: <div>providers-list</div> },
    ],
    { initialEntries: [path] },
  );
  return render(
    <ToastProvider>
      <RouterProvider router={router} />
    </ToastProvider>,
  );
}

async function openWith(extra: ProviderDetailDto["extra_claims"]) {
  mockFetch.mockResolvedValueOnce(detail(extra));
  mockUpdate.mockResolvedValueOnce(detail(extra));
  renderEditorAt(EDIT);
  await screen.findByDisplayValue("Google");
}

const claimFields = () => screen.getAllByLabelText("Claim in the token") as HTMLInputElement[];
const labelFields = () => screen.getAllByLabelText("Name in Admitto") as HTMLInputElement[];
const save = () => screen.getByRole("button", { name: "Save" });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("IdentityProviderEditor: extra claims", () => {
  it("has a card of its own, with a sentence and a row for each claim the provider lists", async () => {
    await openWith([DEPARTMENT, COMPANY]);

    expect(screen.getByText("Extra claims")).toBeTruthy();
    expect(screen.getByText("Other claims the provider sends in the sign-in token, such as a department.")).toBeTruthy();
    expect(claimFields().map((field) => field.value)).toEqual(["department", "company_name"]);
    expect(labelFields().map((field) => field.value)).toEqual(["Department", "Company"]);
  });

  it("says there are none in the shared empty state, with the button that adds one inside it and not beside it, for a provider with no extra claims", async () => {
    await openWith([]);

    const empty = document.querySelector(".at-empty-state") as HTMLElement;
    expect(within(empty).getByText("No extra claims yet")).toBeTruthy();
    expect(within(empty).getByText("List a claim your provider sends, such as a department, so an event can use it on its form.")).toBeTruthy();
    expect(within(empty).getByRole("button", { name: "Add claim" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Add claim" })).toHaveLength(1);
    expect(screen.queryByLabelText("Claim in the token")).toBeNull();
  });

  it("adds a row, puts the focus in its claim field, and sends the whole list on save, without the spaces around the names", async () => {
    await openWith([DEPARTMENT]);

    fireEvent.click(screen.getByRole("button", { name: "Add claim" }));
    expect(claimFields()).toHaveLength(2);
    await waitFor(() => expect(document.activeElement).toBe(claimFields()[1]));
    fireEvent.change(claimFields()[1]!, { target: { value: " company_name " } });
    fireEvent.change(labelFields()[1]!, { target: { value: " Company " } });
    fireEvent.click(save());

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    expect(mockUpdate.mock.calls[0]![1].extra_claims).toEqual([DEPARTMENT, COMPANY]);
  });

  it("removes a row, by the name of its claim, and sends the rest", async () => {
    await openWith([DEPARTMENT, COMPANY]);

    fireEvent.click(screen.getByRole("button", { name: "Remove department" }));
    expect(screen.queryByDisplayValue("department")).toBeNull();
    fireEvent.click(save());

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    expect(mockUpdate.mock.calls[0]![1].extra_claims).toEqual([COMPANY]);
  });

  it("sends an empty list when the last claim is removed, which clears the list", async () => {
    await openWith([DEPARTMENT]);

    fireEvent.click(screen.getByRole("button", { name: "Remove department" }));
    expect(screen.getByText("No extra claims yet")).toBeTruthy();
    fireEvent.click(save());

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    expect(mockUpdate.mock.calls[0]![1].extra_claims).toEqual([]);
  });

  it("names the button of a row that has no claim yet by its place in the list", async () => {
    await openWith([DEPARTMENT]);

    fireEvent.click(screen.getByRole("button", { name: "Add claim" }));

    expect(screen.getByRole("button", { name: "Remove extra claim 2" })).toBeTruthy();
  });

  it("keeps Save off until the list changes, and off again when the change is undone", async () => {
    await openWith([DEPARTMENT]);
    expect(save().getAttribute("aria-disabled")).toBe("true");

    fireEvent.change(labelFields()[0]!, { target: { value: "Dept" } });
    expect(save().getAttribute("aria-disabled")).toBeNull();

    fireEvent.change(labelFields()[0]!, { target: { value: "Department" } });
    expect(save().getAttribute("aria-disabled")).toBe("true");
  });

  it.each([
    ["the same claim twice", { claim: "department", label: "Other" }, "This claim is already in the list."],
    ["a claim with a space in it", { claim: "my claim", label: "Other" }, "Use printable ASCII characters, with no spaces."],
    ["a claim with a letter that is not ASCII", { claim: "d\u00e9partement", label: "Other" }, "Use printable ASCII characters, with no spaces."],
    ["a label with an unpaired surrogate", { claim: "other", label: "Dept\ud800" }, "Remove the characters that cannot be shown."],
    ["no claim", { claim: "  ", label: "Other" }, "Enter the name of the claim in the token."],
    ["no name for a person", { claim: "other", label: " " }, "Enter the name a person will see."],
  ])("refuses %s under the row and sends nothing", async (_name, row, message) => {
    await openWith([DEPARTMENT, COMPANY]);

    fireEvent.change(claimFields()[1]!, { target: { value: row.claim } });
    fireEvent.change(labelFields()[1]!, { target: { value: row.label } });
    fireEvent.click(save());

    expect(await screen.findByText(message)).toBeTruthy();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("takes the message away as soon as the person edits the list again", async () => {
    await openWith([DEPARTMENT, COMPANY]);
    fireEvent.change(claimFields()[1]!, { target: { value: "department" } });
    fireEvent.click(save());
    await screen.findByText("This claim is already in the list.");

    fireEvent.change(claimFields()[1]!, { target: { value: "company" } });

    expect(screen.queryByText("This claim is already in the list.")).toBeNull();
  });

  it("stops at 20 claims: the button is off, and the reason stands under it", async () => {
    await openWith(Array.from({ length: 20 }, (_, i) => ({ claim: `claim_${i}`, label: `Claim ${i}` })));

    expect((screen.getByRole("button", { name: "Add claim" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("A provider lists up to 20 extra claims.")).toBeTruthy();
  });

  it("is in the form that creates a provider, empty, and the new provider is created with its list", async () => {
    mockCreate.mockResolvedValueOnce(detail([DEPARTMENT]));
    renderEditorAt(NEW);
    expect(screen.getByText("No extra claims yet")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Google" } });
    fireEvent.change(screen.getByLabelText("Issuer URL"), { target: { value: "https://accounts.google.com" } });
    fireEvent.change(screen.getByLabelText("Client ID"), { target: { value: "client-123" } });
    fireEvent.change(screen.getByLabelText("Client secret"), { target: { value: "secret-abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Add claim" }));
    fireEvent.change(claimFields()[0]!, { target: { value: "department" } });
    fireEvent.change(labelFields()[0]!, { target: { value: "Department" } });
    fireEvent.click(screen.getByRole("button", { name: "Create provider" }));

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    expect(mockCreate.mock.calls[0]![0].extra_claims).toEqual([DEPARTMENT]);
  });
});
