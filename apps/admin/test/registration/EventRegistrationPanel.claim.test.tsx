// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../src/api/client.js";
import type { RegistrationSettingsDto } from "../../src/api/types.js";
import { EventRegistrationPanel } from "../../src/registration/EventRegistrationPanel.js";
import { isOff, plain } from "../test-utils.js";
import { reportApiError } from "../../src/connection/__mocks__/ConnectionStateProvider.js";
import { addToast, api, refreshEvent } from "./accessApiMocks.js";
import { settings, ssoChecks, ssoEventSettings } from "./accessData.js";
import { dialogOf, openDetails, openWho, pressCancel, pressDone, resetApi, restrictionShown, setRestriction, ssoCard } from "./accessFixtures.js";
import { onDirtyChange, onSavingChange, renderPanel, resetPanelApi, save } from "./panelFixtures.js";

const goToLogin = vi.fn();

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
vi.mock("../../src/auth/login-navigation.js", () => ({ goToLogin: (...args: unknown[]) => goToLogin(...args) }));
vi.mock("@admitto/ui", async (importOriginal) => {
  const { addToast: toast } = await import("./accessApiMocks.js");
  return { ...(await importOriginal<typeof import("@admitto/ui")>()), useToast: () => ({ addToast: toast }) };
});

const ssoSettings = (overrides: Partial<RegistrationSettingsDto> = {}) => ssoEventSettings(overrides);
const restricted = (overrides: Partial<RegistrationSettingsDto> = {}) => ssoSettings({ sso_claim_name: "tid", sso_claim_values: ["aaa-111"], ...overrides });
const whoButton = () => within(ssoCard()).getByRole("button", { name: /: Who can register$/ }) as HTMLButtonElement;
const detailsButton = () => within(ssoCard()).getByRole("button", { name: /: Details from the account$/ }) as HTMLButtonElement;
const rowText = (title: string) => plain((within(ssoCard()).getByText(title, { selector: "strong" }).closest(".settings-row") as HTMLElement).querySelector("p")?.textContent);
const type = (control: HTMLElement | null, value: string) => fireEvent.change(control as HTMLElement, { target: { value } });
const saveButton = () => screen.getByRole("button", { name: "Save" });

beforeEach(() => {
  resetApi();
  goToLogin.mockReset();
  resetPanelApi();
});

afterEach(() => {
  cleanup();
});

describe("the Company SSO card", () => {
  it("lets a superadmin choose the identity provider of the event, with the icon of its kind, in the first row", async () => {
    await renderPanel(ssoSettings());

    const trigger = within(ssoCard()).getByRole("button", { name: "Identity provider, Cavelmoor Entra" }) as HTMLButtonElement;
    expect(trigger.disabled).toBe(false);
    expect(trigger.querySelector("i")?.className).toContain("ti-brand-azure");
    expect(within(ssoCard()).getByText("Guests sign in with this provider. Providers are set up under Identity.", { normalizer: plain })).toBeTruthy();
    // The provider is the first row of the card, and the two windows have their rows after it.
    const rows = [...(ssoCard().querySelector(".access-form-group__rows") as HTMLElement).children];
    expect(rows[0]?.contains(trigger)).toBe(true);
    expect(rows.slice(1).map((row) => row.querySelector("strong")?.textContent)).toEqual(["Who can register", "Details from the account"]);
  });

  it("shows two made-up GUIDs as the placeholder of the allowed values, not as a value", async () => {
    await renderPanel(ssoSettings());

    const values = within(openWho()).getByLabelText("Allowed values") as HTMLTextAreaElement;
    expect(values.value).toBe("");
    expect(values.placeholder).toBe("3f2c1a9e-5b7d-4c1e-9a2f-0123456789ab\n7b0e4d21-8a3c-4f6d-b1e5-9876543210fe");
  });

  it("says that no identity provider is chosen yet when the event has none, and shows the way to Identity when none is turned on", async () => {
    await renderPanel(ssoSettings({ sso_provider_id: null, sso_provider: null }));
    expect(within(ssoCard()).getByRole("button", { name: "Identity provider, none selected" })).toBeTruthy();
    expect(plain(ssoCard().querySelector("#access-sso-provider-note")?.textContent)).toBe("Choose an identity provider. Until you do, the form stays closed.");
    cleanup();

    await renderPanel(ssoSettings({ sso_provider_id: null, sso_provider: null, sso_providers: [] }));
    expect(within(ssoCard()).getByRole("link", { name: "Add one under Identity." }).getAttribute("href")).toBe("/admin/settings/identity/providers");
    expect((within(ssoCard()).getByRole("button", { name: "Identity provider, none selected" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("marks a provider that is turned off, and is not there at all for an event that does not use Company SSO", async () => {
    await renderPanel(ssoSettings({ sso_providers: [{ id: "idp-google", display_name: "Cavelmoor Google", kind: "google" }], sso_provider: { id: "idp-entra", state: "disabled", display_name: "Cavelmoor Entra", kind: "entra" } }));
    expect(within(ssoCard()).getByRole("button", { name: "Identity provider, Cavelmoor Entra (turned off)" })).toBeTruthy();
    cleanup();

    await renderPanel(settings({ access_methods: ["link"] }));
    expect(screen.queryByText("Company SSO", { selector: ".at-card__title" })).toBeNull();
  });

  it("takes the list of providers from the answer of a save of the claim, so a provider turned off meanwhile is marked and the form is said to be closed", async () => {
    await renderPanel(ssoSettings());
    api.saveRegistrationSettings.mockResolvedValue(
      ssoSettings({
        sso_claim_name: "tid",
        sso_claim_values: ["aaa-111"],
        sso_providers: [{ id: "idp-google", display_name: "Cavelmoor Google", kind: "google" }],
        sso_provider: { id: "idp-entra", state: "disabled", display_name: "Cavelmoor Entra", kind: "entra" },
      }),
    );
    setRestriction("tid", "aaa-111");

    await save();

    await waitFor(() => expect(within(ssoCard()).getByRole("button", { name: "Identity provider, Cavelmoor Entra (turned off)" })).toBeTruthy());
    expect(plain(ssoCard().querySelector("#access-sso-provider-note")?.textContent)).toMatch(/^Cavelmoor Entra is turned off, so the form stays closed\./);
  });

  it("reads the provider from the settings of the event, and still works, when the return addresses cannot be read", async () => {
    api.fetchRegistrationReturnAddresses.mockRejectedValue(new ApiError(500, "internal_error"));
    await renderPanel(ssoSettings());

    expect(within(ssoCard()).getByRole("button", { name: "Identity provider, Cavelmoor Entra" })).toBeTruthy();
    expect(whoButton()).toBeTruthy();
  });

  it("says that the return addresses could not be read, with a Retry that reads them again, and never says that the instance has no address", async () => {
    api.fetchRegistrationReturnAddresses.mockRejectedValueOnce(new ApiError(500, "internal_error"));
    await renderPanel(ssoSettings());
    fireEvent.click(within(ssoCard()).getByRole("button", { name: "Setup for your IT team" }));

    expect(within(ssoCard()).getByText("Could not read the return addresses.")).toBeTruthy();
    expect(within(ssoCard()).queryByText(/has no return address|not set/)).toBeNull();
    expect(within(ssoCard()).queryByLabelText("Return address")).toBeNull();
    api.fetchRegistrationReturnAddresses.mockResolvedValue({
      provider_id: "idp-1",
      state: "ready",
      providers: [{ id: "idp-1", display_name: "Acme Entra ID", kind: "entra" }],
      redirect_uri: null,
      redirect_uris: [{ uri: "https://admitto.example.com/sso/callback", host: "instance", verified: true }],
    });

    fireEvent.click(within(ssoCard()).getByRole("button", { name: "Retry reading the return addresses" }));

    await waitFor(() => expect((within(ssoCard()).getByLabelText("Return address") as HTMLInputElement).value).toBe("https://admitto.example.com/sso/callback"));
    expect(within(ssoCard()).queryByText("Could not read the return addresses.")).toBeNull();
    expect(api.fetchRegistrationReturnAddresses).toHaveBeenCalledTimes(2);
  });

  it("keeps the failure, and the Retry, when the Retry fails too, and sends a lost session to the sign-in", async () => {
    api.fetchRegistrationReturnAddresses.mockRejectedValue(new ApiError(500, "internal_error"));
    await renderPanel(ssoSettings());
    fireEvent.click(within(ssoCard()).getByRole("button", { name: "Setup for your IT team" }));

    fireEvent.click(within(ssoCard()).getByRole("button", { name: "Retry reading the return addresses" }));
    await waitFor(() => expect(api.fetchRegistrationReturnAddresses).toHaveBeenCalledTimes(2));
    expect(within(ssoCard()).getByText("Could not read the return addresses.")).toBeTruthy();

    api.fetchRegistrationReturnAddresses.mockRejectedValue(new ApiError(401, "unauthorized"));
    fireEvent.click(within(ssoCard()).getByRole("button", { name: "Retry reading the return addresses" }));
    await waitFor(() => expect(goToLogin).toHaveBeenCalled());
  });

  it("explains the restriction in its window: what a claim is, the claim and its values, tid, exact matching, never an address, and empty for none", async () => {
    await renderPanel(ssoSettings());
    const text = plain(openWho().textContent);

    expect(text).toMatch(/Only guests whose sign-in data matches can register\./);
    expect(text).toMatch(/A change counts at once, also for guests who are already signed in\./);
    expect(text).toMatch(/Leave both fields empty for no limit\./);
    expect(text).toMatch(/The field to check, such as tid, the ID of your company\./);
    expect(text).toMatch(/A field that holds a list, such as groups, matches when any item is allowed\./);
    expect(text).toMatch(/They must match exactly, capital letters too\./);
    expect(text).toMatch(/Do not use the end of an email address/);
    expect(text).not.toMatch(/[–—]/);
  });

  it("is not on the tab for an event whose way is not the company SSO, and Save is off", async () => {
    await renderPanel(settings({ access_methods: ["link"] }));

    expect(screen.queryByText("Company SSO", { selector: ".at-card__title" })).toBeNull();
    expect(screen.queryByRole("button", { name: /: Who can register$/ })).toBeNull();
    expect(isOff(saveButton())).toBe(true);
  });

  it("says in a sentence who can register: any guest who signs in, or the claim and how many values, with the same Edit button for both", async () => {
    await renderPanel(ssoSettings());
    expect(rowText("Who can register")).toBe("Any guest who signs in can register. It can be limited to the people of one company.");
    expect(whoButton().textContent).toBe("Edit");
    cleanup();

    await renderPanel(restricted());
    expect(rowText("Who can register")).toBe("Only guests whose tid is the value you listed can register.");
    expect(whoButton().textContent).toBe("Edit");
    cleanup();

    await renderPanel(restricted({ sso_claim_values: ["aaa-111", "bbb-222"] }));
    expect(rowText("Who can register")).toBe("Only guests whose tid is one of 2 listed values can register.");
  });

  it("has the same secondary Edit button at the right of each row, of the normal size, as the Open of the Form card", async () => {
    await renderPanel(ssoSettings());

    for (const button of [whoButton(), detailsButton()]) {
      expect(button.textContent).toBe("Edit");
      // The normal size on a wide screen, as the buttons of the other rows of the app: the phone makes it small in CSS, not in the markup.
      expect(button.classList.contains("at-btn--sm")).toBe(false);
      expect(button.classList.contains("at-btn--secondary")).toBe(true);
      // A row that opens another place keeps its button at the right on a phone: the class that the Form card's Open row has.
      expect(button.closest(".settings-row")?.classList.contains("settings-row--go")).toBe(true);
    }
  });

  it("shows the restriction that is saved, the name and one value on each line, with Save off", async () => {
    await renderPanel(restricted({ sso_claim_values: ["aaa-111", "bbb-222"] }));

    expect(restrictionShown()).toEqual({ name: "tid", values: "aaa-111\nbbb-222" });
    expect(isOff(saveButton())).toBe(true);
  });

  it("sends the name and the values, and nothing else, in one save, and shows what was saved", async () => {
    await renderPanel(ssoSettings());
    api.saveRegistrationSettings.mockResolvedValue(restricted({ sso_claim_values: ["aaa-111", "bbb-222"] }));

    setRestriction("tid", "aaa-111\n\nbbb-222\n");
    await save();

    expect(api.saveRegistrationSettings).toHaveBeenCalledWith("evt-1", { sso_claim_name: "tid", sso_claim_values: ["aaa-111", "bbb-222"], expected_sso_provider_id: "idp-entra" });
    await waitFor(() => expect(restrictionShown().values).toBe("aaa-111\nbbb-222"));
    expect(addToast).toHaveBeenCalledWith("Registration settings saved.", "success");
    expect(isOff(saveButton())).toBe(true);
  });

  it("sends the name too when only the values changed, since the server takes the two together", async () => {
    await renderPanel(restricted());
    api.saveRegistrationSettings.mockResolvedValue(restricted({ sso_claim_values: ["aaa-111", "ccc-333"] }));

    setRestriction(undefined, "aaa-111\nccc-333");
    await save();

    expect(api.saveRegistrationSettings).toHaveBeenCalledWith("evt-1", { sso_claim_name: "tid", sso_claim_values: ["aaa-111", "ccc-333"], expected_sso_provider_id: "idp-entra" });
  });

  it("takes the restriction away with null and an empty list when both fields are cleared", async () => {
    await renderPanel(restricted());
    api.saveRegistrationSettings.mockResolvedValue(ssoSettings());

    setRestriction("", "");
    await save();

    expect(api.saveRegistrationSettings).toHaveBeenCalledWith("evt-1", { sso_claim_name: null, sso_claim_values: [], expected_sso_provider_id: "idp-entra" });
    await waitFor(() => expect(restrictionShown().name).toBe(""));
  });

  it("does not count spaces or an empty line as a change", async () => {
    await renderPanel(restricted());

    setRestriction(" tid ", "\naaa-111 \n\n");

    expect(isOff(saveButton())).toBe(true);
  });

  it("locks the buttons of both windows and Save for an archived event", async () => {
    await renderPanel(restricted(), { archived: true });

    expect(whoButton().disabled).toBe(true);
    expect(detailsButton().disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
  });

  it("hands a lost session to the sign-in", async () => {
    await renderPanel(ssoSettings());
    api.saveRegistrationSettings.mockRejectedValue(new ApiError(401, "unauthorized"));

    setRestriction("tid", "aaa-111");
    await save();

    await waitFor(() => expect(goToLogin).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("reads the event again when the save is refused because the event is archived", async () => {
    await renderPanel(ssoSettings());
    api.saveRegistrationSettings.mockRejectedValue(new ApiError(403, "event_archived", "event_archived"));

    setRestriction("tid", "aaa-111");
    await save();

    await screen.findByRole("alert");
    expect(refreshEvent).toHaveBeenCalled();
  });

  it("says in its own words when the server refuses the restriction for another way, and never shows the code", async () => {
    await renderPanel(ssoSettings());
    api.saveRegistrationSettings.mockRejectedValue(new ApiError(422, "sso_claim_needs_sso", "sso_claim_needs_sso"));

    setRestriction("tid", "aaa-111");
    await save();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("The restriction to one company works with Company SSO only.");
    expect(alert.textContent).not.toContain("sso_claim_needs_sso");
  });
});

describe("reading the tab", () => {
  it("is an error with a Retry when the settings cannot be read, tells the connection state, and loads when the Retry works", async () => {
    api.fetchRegistrationSettings.mockRejectedValueOnce(new ApiError(500, "internal_error", "internal_error"));
    api.fetchRegistrationSettings.mockResolvedValue(ssoSettings());
    render(
    <MemoryRouter>
      <EventRegistrationPanel eventId="evt-1" archived={false} superadmin refreshEvent={refreshEvent} />
    </MemoryRouter>,
  );

    expect((await screen.findByRole("alert")).textContent).toMatch(/Could not load the registration settings|Something went wrong/);
    expect(reportApiError).toHaveBeenCalledWith(500);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("switch", { name: "Waiting list" })).toBeTruthy();
    expect(whoButton()).toBeTruthy();
  });

  it("hands a lost session to the sign-in when the name of the provider cannot be read for want of one", async () => {
    api.fetchRegistrationReturnAddresses.mockRejectedValue(new ApiError(401, "unauthorized"));
    api.fetchRegistrationSettings.mockResolvedValue(ssoSettings());
    render(
    <MemoryRouter>
      <EventRegistrationPanel eventId="evt-1" archived={false} superadmin refreshEvent={refreshEvent} />
    </MemoryRouter>,
  );

    await waitFor(() => expect(goToLogin).toHaveBeenCalled());
  });

  it("keeps what the cards show when the settings cannot be read again after the event turned out to be archived", async () => {
    await renderPanel(ssoSettings());
    api.saveRegistrationSettings.mockRejectedValue(new ApiError(403, "event_archived", "event_archived"));
    api.fetchRegistrationSettings.mockRejectedValue(new ApiError(500, "internal_error"));

    setRestriction("tid", "aaa-111");
    await save();

    await screen.findByRole("alert");
    await waitFor(() => expect(api.fetchRegistrationSettings).toHaveBeenCalledTimes(2));
    expect(restrictionShown().name).toBe("tid");
  });
});

describe("the Save and Reset of the tab", () => {
  it("shows Unsaved changes with the first edit, tells the page, and takes the edit back with Reset", async () => {
    await renderPanel(restricted());
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);

    setRestriction(undefined, "aaa-111\nbbb-222");

    expect(screen.getByText("Unsaved changes")).toBeTruthy();
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(restrictionShown().values).toBe("aaa-111");
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    expect(api.saveRegistrationSettings).not.toHaveBeenCalled();
  });

  it("tells the page that a save is running, and that it is over", async () => {
    await renderPanel(restricted());
    let finish: (answer: RegistrationSettingsDto) => void = () => undefined;
    api.saveRegistrationSettings.mockReturnValue(new Promise<RegistrationSettingsDto>((resolve) => (finish = resolve)));

    setRestriction(undefined, "aaa-111\nbbb-222");
    fireEvent.click(saveButton());
    await waitFor(() => expect(onSavingChange).toHaveBeenLastCalledWith(true));
    finish(restricted({ sso_claim_values: ["aaa-111", "bbb-222"] }));

    await waitFor(() => expect(onSavingChange).toHaveBeenLastCalledWith(false));
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });

  it("keeps the text of an edit and says why when the save fails", async () => {
    await renderPanel(restricted());
    api.saveRegistrationSettings.mockRejectedValue(new ApiError(500, "internal_error", "internal_error"));

    setRestriction(undefined, "aaa-111\nbbb-222");
    await save();

    expect((await screen.findByRole("alert")).textContent).toMatch(/Something went wrong/);
    expect(restrictionShown().values).toBe("aaa-111\nbbb-222");
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
  });

  it("works without a way to read the event again when the save is refused because the event is archived", async () => {
    await renderPanel(ssoSettings(), { withRefresh: false });
    api.saveRegistrationSettings.mockRejectedValue(new ApiError(403, "event_archived", "event_archived"));

    setRestriction("tid", "aaa-111");
    await save();

    await screen.findByRole("alert");
    expect(refreshEvent).not.toHaveBeenCalled();
  });
});

describe("what is wrong with the restriction, in its window", () => {
  const nameOf = (window: HTMLElement) => within(window).getByLabelText("Claim name") as HTMLInputElement;
  const valuesOf = (window: HTMLElement) => within(window).getByLabelText("Allowed values") as HTMLTextAreaElement;
  const doneOf = (window: HTMLElement) => within(window).getByRole("button", { name: "Done" }) as HTMLButtonElement;

  it("names the missing value when only the name is typed, in the field, and keeps Done off until it is put right", async () => {
    await renderPanel(ssoSettings());
    const window = openWho();

    type(nameOf(window), "tid");
    expect(within(window).getByText("Enter at least one value, or clear the name.")).toBeTruthy();
    expect(valuesOf(window).getAttribute("aria-invalid")).toBe("true");
    expect(isOff(doneOf(window))).toBe(true);
    // A window that cannot keep what is typed keeps nothing: the form of the tab has no half restriction to refuse.
    fireEvent.submit(window.querySelector("form") as HTMLFormElement);
    expect(screen.queryByRole("dialog", { name: "Who can register" })).not.toBeNull();

    type(valuesOf(window), "aaa-111");
    expect(isOff(doneOf(window))).toBe(false);
    pressDone(window);
    expect(screen.queryByRole("dialog", { name: "Who can register" })).toBeNull();
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
  });

  it("names the missing claim when only values are typed", async () => {
    await renderPanel(ssoSettings());
    const window = openWho();

    type(valuesOf(window), "aaa-111");

    expect(within(window).getByText("Enter the name of the claim these values belong to.")).toBeTruthy();
    expect(nameOf(window).getAttribute("aria-invalid")).toBe("true");
  });

  it("refuses a name with a space and says what a name may hold", async () => {
    await renderPanel(ssoSettings());
    const window = openWho();

    type(nameOf(window), "my claim");
    type(valuesOf(window), "aaa-111");

    expect(within(window).getByText("The name has letters, digits and signs only, with no spaces.")).toBeTruthy();
    expect(isOff(doneOf(window))).toBe(true);
  });

  it("refuses more values than the server takes, and values that are too long", async () => {
    await renderPanel(ssoSettings());
    const window = openWho();
    type(nameOf(window), "tid");

    type(valuesOf(window), Array.from({ length: 21 }, (_, index) => `v${index}`).join("\n"));
    expect(within(window).getByText("List at most 20 values.")).toBeTruthy();

    type(valuesOf(window), "v".repeat(129));
    expect(within(window).getByText("A value can have at most 128 characters.")).toBeTruthy();
  });

  it("takes the error of a field away when it is put right", async () => {
    await renderPanel(ssoSettings());
    const window = openWho();
    type(nameOf(window), "tid");

    type(valuesOf(window), "aaa-111");

    expect(within(window).queryByText("Enter at least one value, or clear the name.")).toBeNull();
    expect(valuesOf(window).getAttribute("aria-invalid")).toBeNull();
  });

  it("throws away what was typed with Cancel and with Escape, and the tab has no change to save", async () => {
    await renderPanel(restricted());
    let window = openWho();
    type(nameOf(window), "oid");
    type(valuesOf(window), "zzz");

    pressCancel(window);

    expect(screen.queryByRole("dialog", { name: "Who can register" })).toBeNull();
    expect(rowText("Who can register")).toBe("Only guests whose tid is the value you listed can register.");
    expect(screen.queryByText("Unsaved changes")).toBeNull();

    window = openWho();
    type(nameOf(window), "oid");
    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByRole("dialog", { name: "Who can register" })).toBeNull();
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    expect(restrictionShown()).toEqual({ name: "tid", values: "aaa-111" });
  });
});

describe("the Company SSO card, for a screen reader", () => {
  async function violations(): Promise<string[]> {
    // The colours are drawn by the stylesheet that jsdom does not load, so contrast is left to the check in a real browser.
    const result = await axe.run(ssoCard(), { rules: { "color-contrast": { enabled: false } } });
    return result.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`);
  }

  it("has no violation in the card, and in the window of the restriction with its fields empty, filled in or in error", async () => {
    await renderPanel(ssoSettings());
    expect(await violations()).toEqual([]);

    const window = openWho();
    const inWindow = async () => (await axe.run(window, { rules: { "color-contrast": { enabled: false } } })).violations.map((violation) => violation.id);
    expect(await inWindow()).toEqual([]);

    type(within(window).getByLabelText("Claim name"), "tid");
    expect(await inWindow()).toEqual([]);

    type(within(window).getByLabelText("Allowed values"), "aaa-111");
    expect(await inWindow()).toEqual([]);
  });
});
