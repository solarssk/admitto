// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../src/api/client.js";
import type { RegistrationSettingsDto } from "../../src/api/types.js";
import { isOff, plain } from "../test-utils.js";
import { api } from "./accessApiMocks.js";
import { PROVIDER_CLAIMS, PROVIDERS, settings, ssoEventSettings } from "./accessData.js";
import { dialogOf, openDetails, pressCancel, pressDone, radio, resetApi, saveButton, ssoCard, toggle } from "./accessFixtures.js";
import { renderPanel, resetPanelApi } from "./panelFixtures.js";

vi.mock("../../src/api/client.js", async (importOriginal) => {
  const { api: mocks } = await import("./accessApiMocks.js");
  return {
    ...(await importOriginal<typeof import("../../src/api/client.js")>()),
    fetchRegistrationSettings: (...args: unknown[]) => mocks.fetchRegistrationSettings(...args),
    fetchLegalDocuments: (...args: unknown[]) => mocks.fetchLegalDocuments(...args),
    saveRegistrationSettings: (...args: unknown[]) => mocks.saveRegistrationSettings(...args),
    fetchRegistrationReturnAddresses: (...args: unknown[]) => mocks.fetchRegistrationReturnAddresses(...args),
    saveCustomDomain: (...args: unknown[]) => mocks.saveCustomDomain(...args),
    checkCustomDomain: (...args: unknown[]) => mocks.checkCustomDomain(...args),
  };
});
vi.mock("../../src/connection/ConnectionStateProvider.js");
vi.mock("../../src/auth/login-navigation.js", () => ({ goToLogin: vi.fn() }));
vi.mock("@admitto/ui", async (importOriginal) => {
  const { addToast: toast } = await import("./accessApiMocks.js");
  return { ...(await importOriginal<typeof import("@admitto/ui")>()), useToast: () => ({ addToast: toast }) };
});

const TITLE = "Details from the company account";
const NOT_FILLED = "Not filled: the guest types it";

/** The window of the details, open: the one that is open, or a new one from its row in the card of Company SSO. */
const windowOf = () => (screen.queryByRole("dialog", { name: TITLE }) as HTMLElement | null) ?? openDetails();
const closeWindow = () => pressCancel(dialogOf(TITLE));
const trigger = (field: string) => within(windowOf()).getByRole("button", { name: new RegExp(`^${field}, `) }) as HTMLButtonElement;
const choose = (field: string, option: string) => {
  fireEvent.click(trigger(field));
  fireEvent.click(screen.getByRole("button", { name: option }));
};
/** Picks a claim for a field and keeps it: Done, so that it is in the form of the tab. */
const pick = (field: string, option: string) => {
  choose(field, option);
  pressDone(windowOf());
};
const titlesOnScreen = () => [...document.querySelectorAll(".at-card__title")].map((title) => title.textContent?.trim());
const rowOf = (field: string) => within(windowOf()).getByText(field, { selector: "strong" }).closest(".settings-row") as HTMLElement;

beforeEach(() => {
  resetApi();
  resetPanelApi();
});

afterEach(() => {
  cleanup();
});

describe("Details from the company account, a window of the card of Company SSO", () => {
  it("has no card of its own: the card of Company SSO, after Access method and before Form, has its row, and only while the event uses Company SSO", async () => {
    await renderPanel(ssoEventSettings());
    expect(titlesOnScreen()).toEqual(["Access method", "Company SSO", "Form", "Guest page footer", "Handling requests"]);
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();

    await renderPanel(settings());
    expect(titlesOnScreen()).not.toContain("Company SSO");
  });

  it("opens as soon as a superadmin chooses Company SSO, and closes with the way in", async () => {
    await renderPanel(settings());

    fireEvent.click(radio("Company SSO"));
    expect(titlesOnScreen()).toContain("Company SSO");
    fireEvent.click(radio("Link"));
    await waitFor(() => expect(titlesOnScreen()).not.toContain("Company SSO"));
  });

  it("says in the window what a guest gets, and lists the fields with the address as always locked, and no question of the event", async () => {
    await renderPanel(ssoEventSettings({ ask_company: true, ask_department: true }));

    const window = openDetails();

    expect(within(window).getByText("A guest who signs in sees these fields filled from the account and locked. If the account has no value, they type it.")).toBeTruthy();
    expect([...window.querySelectorAll(".settings-row__text strong")].map((title) => title.textContent)).toEqual(["First name", "Last name", "Email", "Company", "Department"]);
    // The address is a grey box with a lock in the column of the pickers, not a picker: nothing in it can be chosen.
    expect(within(rowOf("Email")).getByText("Always locked.")).toBeTruthy();
    const fixed = rowOf("Email").querySelector(".access-claim-fixed");
    expect(plain(fixed?.textContent)).toBe("From the sign-in");
    expect(fixed?.querySelector("i.ti-lock")).not.toBeNull();
    expect(within(rowOf("Email")).queryByRole("button")).toBeNull();
    // The questions of the event take their claim where the question is edited: the window says so, with the way there.
    expect(plain(window.querySelector(".at-hint")?.textContent)).toBe("Your own questions are filled from the account in the question, on the Fields tab.");
    expect(within(window).getByRole("link", { name: "Fields tab" }).getAttribute("href")).toBe("/admin/events/evt-1/registration?tab=fields");
  });

  it("says in the card, in one line, which fields are filled from the account, and keeps the window out of the card", async () => {
    await renderPanel(ssoEventSettings());
    const summary = () => plain((within(ssoCard()).getByText("Details from the account", { selector: "strong" }).closest(".settings-row") as HTMLElement).querySelector("p")?.textContent);

    expect(summary()).toBe("Guests type every field. Some can be filled from the company account and locked.");
    pick("First name", "Given name (given_name)");
    expect(summary()).toBe("First name is filled from the account and locked.");
    pick("Last name", "Family name (family_name)");
    expect(summary()).toBe("First name and last name are filled from the account and locked.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("counts Company and Department only when the form asks for them", async () => {
    await renderPanel(ssoEventSettings({ sso_company_claim: "company_name", sso_department_claim: "department" }));
    const summary = () => plain((within(ssoCard()).getByText("Details from the account", { selector: "strong" }).closest(".settings-row") as HTMLElement).querySelector("p")?.textContent);

    expect(summary()).toBe("Guests type every field. Some can be filled from the company account and locked.");
    cleanup();

    await renderPanel(ssoEventSettings({ ask_company: true, ask_department: true, sso_company_claim: "company_name", sso_department_claim: "department" }));
    expect(summary()).toBe("Company and department are filled from the account and locked.");
  });

  it("keeps the picks with Done, and throws them away with Cancel and with Escape, so the tab has no change to save", async () => {
    await renderPanel(ssoEventSettings());

    choose("First name", "Given name (given_name)");
    closeWindow();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    expect(trigger("First name").textContent).toContain(NOT_FILLED);

    choose("First name", "Given name (given_name)");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Unsaved changes")).toBeNull();

    choose("First name", "Given name (given_name)");
    pressDone(dialogOf(TITLE));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
    expect(trigger("First name").textContent).toContain("Given name (given_name)");
  });

  it("offers a field none, then the claims the provider lists, and says which are extra claims", async () => {
    await renderPanel(ssoEventSettings());

    fireEvent.click(trigger("First name"));
    const list = screen.getByRole("list", { name: "First name" });

    expect(within(list).getAllByRole("button").map((option) => option.getAttribute("aria-label"))).toEqual([
      NOT_FILLED,
      ...PROVIDER_CLAIMS.map((claim) => `${claim.label} (${claim.claim})`),
    ]);
    expect(within(list).getAllByText("Extra claim of the provider")).toHaveLength(2);
  });

  it("shows no claim picked for a field that has none: the field says it is not filled", async () => {
    await renderPanel(ssoEventSettings());

    expect(trigger("First name").textContent).toContain(NOT_FILLED);
  });

  it("sends the claim picked for a field with the save, and nothing more once it is saved", async () => {
    await renderPanel(ssoEventSettings());
    api.saveRegistrationSettings.mockResolvedValue(ssoEventSettings({ sso_first_name_claim: "given_name" }));

    pick("First name", "Given name (given_name)");
    fireEvent.click(saveButton());

    await waitFor(() => expect(api.saveRegistrationSettings).toHaveBeenCalledWith("evt-1", { sso_first_name_claim: "given_name", expected_sso_provider_id: "idp-entra" }));
    await waitFor(() => expect(trigger("First name").textContent).toContain("Given name (given_name)"));
    expect(saveButton().getAttribute("aria-disabled")).toBe("true");
  });

  it("is something an administrator who is not a superadmin picks, since it is part of the form and the provider is the superadmin's", async () => {
    await renderPanel(ssoEventSettings(), { superadmin: false });
    api.saveRegistrationSettings.mockResolvedValue(ssoEventSettings({ sso_last_name_claim: "family_name" }));

    pick("Last name", "Family name (family_name)");
    fireEvent.click(saveButton());

    await waitFor(() => expect(api.saveRegistrationSettings).toHaveBeenCalledWith("evt-1", { sso_last_name_claim: "family_name", expected_sso_provider_id: "idp-entra" }));
  });

  it("clears a field by choosing that it is not filled, which sends null", async () => {
    await renderPanel(ssoEventSettings({ sso_last_name_claim: "family_name" }));
    api.saveRegistrationSettings.mockResolvedValue(ssoEventSettings());

    pick("Last name", NOT_FILLED);
    fireEvent.click(saveButton());

    await waitFor(() => expect(api.saveRegistrationSettings).toHaveBeenCalledWith("evt-1", { sso_last_name_claim: null, expected_sso_provider_id: "idp-entra" }));
  });

  it("has no row for Company and Department while the form does not ask for them, says where they come from, and shows each one once its switch is on", async () => {
    await renderPanel(ssoEventSettings());
    const titles = () => [...windowOf().querySelectorAll(".settings-row__text strong")].map((title) => title.textContent);
    const hint = () => plain(windowOf().querySelector(".at-hint")?.textContent);
    const FIELDS_HINT = "Your own questions are filled from the account in the question, on the Fields tab.";

    expect(titles()).toEqual(["First name", "Last name", "Email"]);
    expect(hint()).toBe(`${FIELDS_HINT} Company and department appear when the form asks for them.`);
    // The switches are in the Form card, behind the window: the window is closed, a switch is turned on, and the window is opened again.
    closeWindow();
    fireEvent.click(toggle("Ask for the company"));
    expect(titles()).toEqual(["First name", "Last name", "Email", "Company"]);
    expect(trigger("Company").disabled).toBe(false);
    expect(hint()).toBe(`${FIELDS_HINT} Company and department appear when the form asks for them.`);
    closeWindow();
    fireEvent.click(toggle("Ask for the department"));
    expect(titles()).toEqual(["First name", "Last name", "Email", "Company", "Department"]);
    expect(trigger("Department").disabled).toBe(false);
    expect(hint()).toBe(FIELDS_HINT);
  });

  it("keeps the claim of a field that the form stopped asking for, and gives it back when the form asks for it again", async () => {
    await renderPanel(ssoEventSettings({ ask_company: true, sso_company_claim: "company_name" }));

    fireEvent.click(toggle("Ask for the company"));
    // Done with no row of Company in the window hands the claim back as it was.
    pressDone(windowOf());
    fireEvent.click(toggle("Ask for the company"));

    expect(trigger("Company").textContent).toContain("Company (company_name)");
  });

  it("sends the claims picked for Company and Department with the two switches that add those fields to the form", async () => {
    await renderPanel(ssoEventSettings());
    api.saveRegistrationSettings.mockResolvedValue(
      ssoEventSettings({ ask_company: true, ask_department: true, sso_company_claim: "company_name", sso_department_claim: "department" }),
    );

    fireEvent.click(toggle("Ask for the company"));
    fireEvent.click(toggle("Ask for the department"));
    pick("Company", "Company (company_name)");
    pick("Department", "Department (department)");
    fireEvent.click(saveButton());

    await waitFor(() =>
      expect(api.saveRegistrationSettings).toHaveBeenCalledWith(
        "evt-1",
        expect.objectContaining({ ask_company: true, ask_department: true, sso_company_claim: "company_name", sso_department_claim: "department" }),
      ),
    );
  });

  it("carries the provider the screen was made from with a save that changes a claim, so a provider changed meanwhile by somebody else refuses it", async () => {
    await renderPanel(ssoEventSettings(), { superadmin: false });
    api.saveRegistrationSettings.mockRejectedValue(new ApiError(409, "sso_provider_changed", "sso_provider_changed"));
    api.fetchRegistrationSettings.mockResolvedValue(ssoEventSettings({ sso_provider_id: "idp-other", sso_provider: { id: "idp-other", state: "ready", display_name: "Other", kind: "generic", claims: [] } }));

    pick("First name", "Given name (given_name)");
    fireEvent.click(saveButton());

    await waitFor(() => expect(api.saveRegistrationSettings).toHaveBeenCalledWith("evt-1", { sso_first_name_claim: "given_name", expected_sso_provider_id: "idp-entra" }));
    // The form starts again from what is saved: the claim that was picked from the old provider's list is gone.
    await waitFor(() => expect(trigger("First name").textContent).toContain(NOT_FILLED));
    expect(isOff(saveButton())).toBe(true);
  });

  it("sends no provider with a save that changes no claim and no technical setting", async () => {
    await renderPanel(ssoEventSettings());
    api.saveRegistrationSettings.mockResolvedValue(ssoEventSettings({ waitlist_enabled: false }));

    fireEvent.click(screen.getByRole("switch", { name: "Waiting list" }));
    fireEvent.click(saveButton());

    await waitFor(() => expect(api.saveRegistrationSettings).toHaveBeenCalledWith("evt-1", { waitlist_enabled: false }));
  });

  it("keeps the claims that were picked when the provider that is chosen is chosen again, since that is no change of provider", async () => {
    await renderPanel(ssoEventSettings());

    pick("First name", "Given name (given_name)");
    fireEvent.click(within(ssoCard()).getByRole("button", { name: /^Identity provider, / }));
    fireEvent.click(screen.getByRole("button", { name: PROVIDERS[0]?.display_name }));

    expect(trigger("First name").textContent).toContain("Given name (given_name)");
    expect(isOff(saveButton())).toBe(false);
  });

  it("shows a claim the provider does not list any more as it is, marked, and says the form ignores it", async () => {
    await renderPanel(ssoEventSettings({ ask_company: true, sso_company_claim: "dropped_claim" }));

    expect(trigger("Company").textContent).toContain("dropped_claim (not listed)");
    expect(within(rowOf("Company")).getByText("The provider does not list this claim any more, so the form ignores it.")).toBeTruthy();
  });

  it("is grey, with the reason, when the provider lists no claims and none is picked", async () => {
    await renderPanel(ssoEventSettings({ sso_provider: { id: "idp-entra", state: "ready", display_name: "Cavelmoor Entra", kind: "entra", claims: [] } }));

    expect(plain(windowOf().querySelector(".at-notice")?.textContent)).toBe("The provider lists no claims. A superadmin can list them in Organisation settings, under Identity.");
    expect(trigger("First name").disabled).toBe(true);
    expect(trigger("Last name").disabled).toBe(true);
  });

  it("keeps a picker open that holds a claim when the provider lists no claims, so the claim can be cleared and saved", async () => {
    await renderPanel(
      ssoEventSettings({ sso_first_name_claim: "given_name", sso_provider: { id: "idp-entra", state: "ready", display_name: "Cavelmoor Entra", kind: "entra", claims: [] } }),
    );
    api.saveRegistrationSettings.mockResolvedValue(ssoEventSettings({ sso_provider: { id: "idp-entra", state: "ready", display_name: "Cavelmoor Entra", kind: "entra", claims: [] } }));

    expect(trigger("First name").disabled).toBe(false);
    expect(trigger("Last name").disabled).toBe(true);
    pick("First name", NOT_FILLED);
    fireEvent.click(saveButton());

    await waitFor(() => expect(api.saveRegistrationSettings).toHaveBeenCalledWith("evt-1", expect.objectContaining({ sso_first_name_claim: null })));
  });

  it("is grey, with the reason, while no provider is chosen in the form", async () => {
    await renderPanel(ssoEventSettings({ sso_provider_id: null, sso_provider: null }));

    expect(plain(windowOf().querySelector(".at-notice")?.textContent)).toBe("Choose an identity provider first. The claims you can pick come from it.");
    expect(trigger("First name").disabled).toBe(true);
  });

  it("is grey, with the reason, while the provider in the form is not the saved one, and gives the saved claims back when it is again", async () => {
    await renderPanel(ssoEventSettings({ sso_first_name_claim: "given_name" }));

    fireEvent.click(within(ssoCard()).getByRole("button", { name: /^Identity provider, / }));
    fireEvent.click(screen.getByRole("button", { name: PROVIDERS[1]?.display_name }));
    expect(plain(windowOf().querySelector(".at-notice")?.textContent)).toBe("Save the identity provider first. The claims you can pick come from the saved one.");
    expect(trigger("First name").disabled).toBe(true);
    expect(trigger("First name").textContent).toContain(NOT_FILLED);
    closeWindow();

    fireEvent.click(within(ssoCard()).getByRole("button", { name: /^Identity provider, / }));
    fireEvent.click(screen.getByRole("button", { name: PROVIDERS[0]?.display_name }));
    expect(trigger("First name").disabled).toBe(false);
    expect(trigger("First name").textContent).toContain("Given name (given_name)");
  });

  it("sends a null for each claim a change of the provider takes away, with the provider", async () => {
    await renderPanel(ssoEventSettings({ sso_first_name_claim: "given_name", sso_last_name_claim: "family_name" }));
    api.saveRegistrationSettings.mockResolvedValue(ssoEventSettings({ sso_provider_id: "idp-google", sso_provider: { id: "idp-google", state: "ready", display_name: "Cavelmoor Google", kind: "google", claims: [] } }));

    fireEvent.click(within(ssoCard()).getByRole("button", { name: /^Identity provider, / }));
    fireEvent.click(screen.getByRole("button", { name: PROVIDERS[1]?.display_name }));
    fireEvent.click(saveButton());

    await waitFor(() =>
      expect(api.saveRegistrationSettings).toHaveBeenCalledWith("evt-1", {
        sso_first_name_claim: null,
        sso_last_name_claim: null,
        sso_provider_id: "idp-google",
        expected_sso_provider_id: "idp-entra",
      }),
    );
  });

  it("has a grey button, and no window, while the event is archived", async () => {
    await renderPanel(ssoEventSettings(), { archived: true });

    expect((within(ssoCard()).getByRole("button", { name: /: Details from the account$/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says in a sentence that the provider does not list a claim, reads the settings again, and keeps what was picked, when the save is refused with a 422", async () => {
    await renderPanel(ssoEventSettings());
    api.saveRegistrationSettings.mockRejectedValue(new ApiError(422, "sso_field_claim_not_available"));
    api.fetchRegistrationSettings.mockClear();

    pick("First name", "Given name (given_name)");
    fireEvent.click(saveButton());

    expect(await screen.findByText("The identity provider does not list one of these claims. Choose again.")).toBeTruthy();
    await waitFor(() => expect(api.fetchRegistrationSettings).toHaveBeenCalled());
    expect(trigger("First name").textContent).toContain("Given name (given_name)");
  });

  it("is taken from what is saved again after somebody else changed the provider, and the claims picked here are dropped with it", async () => {
    await renderPanel(ssoEventSettings({ ask_department: true }));
    api.saveRegistrationSettings.mockRejectedValue(new ApiError(409, "sso_provider_changed"));
    const elsewhere: RegistrationSettingsDto = ssoEventSettings({
      sso_provider_id: "idp-google",
      sso_provider: { id: "idp-google", state: "ready", display_name: "Cavelmoor Google", kind: "google", claims: [{ claim: "division", label: "Division", kind: "extra" }] },
      sso_department_claim: "division",
      ask_department: true,
    });
    api.fetchRegistrationSettings.mockResolvedValue(elsewhere);

    pick("First name", "Given name (given_name)");
    fireEvent.click(saveButton());

    await waitFor(() => expect(trigger("First name").textContent).toContain(NOT_FILLED));
    await waitFor(() => expect(trigger("Department").textContent).toContain("Division (division)"));
  });
});

describe("the window of the details from the company account, for a screen reader", () => {
  const violations = async (window: HTMLElement) => (await axe.run(window, { rules: { "color-contrast": { enabled: false } } })).violations.map((violation) => violation.id);

  it("has no violation with claims picked, with a notice in place of the pickers, and when a picker is open", async () => {
    await renderPanel(ssoEventSettings({ sso_first_name_claim: "given_name" }));
    const window = openDetails();
    expect(await violations(window)).toEqual([]);
    fireEvent.click(trigger("Last name"));
    expect(await violations(window)).toEqual([]);
    cleanup();

    await renderPanel(ssoEventSettings({ sso_provider: { id: "idp-entra", state: "ready", display_name: "Cavelmoor Entra", kind: "entra", claims: [] } }));
    expect(await violations(openDetails())).toEqual([]);
  });
});
