// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../src/api/client.js";
import { isOff } from "../test-utils.js";
import { api } from "./accessApiMocks.js";
import { settings } from "./accessData.js";
import { card, resetApi, saveButton } from "./accessFixtures.js";
import { renderPanel, resetPanelApi } from "./panelFixtures.js";

vi.mock("../../src/api/client.js", async (importOriginal) => {
  const { api: mocks } = await import("./accessApiMocks.js");
  return {
    ...(await importOriginal<typeof import("../../src/api/client.js")>()),
    fetchRegistrationSettings: (...args: unknown[]) => mocks.fetchRegistrationSettings(...args),
    fetchLegalDocuments: (...args: unknown[]) => mocks.fetchLegalDocuments(...args),
    saveRegistrationSettings: (...args: unknown[]) => mocks.saveRegistrationSettings(...args),
    fetchRegistrationReturnAddresses: (...args: unknown[]) => mocks.fetchRegistrationReturnAddresses(...args),
  };
});
vi.mock("../../src/connection/ConnectionStateProvider.js");
vi.mock("../../src/auth/login-navigation.js", () => ({ goToLogin: vi.fn() }));
vi.mock("@admitto/ui", async (importOriginal) => {
  const { addToast: toast } = await import("./accessApiMocks.js");
  return { ...(await importOriginal<typeof import("@admitto/ui")>()), useToast: () => ({ addToast: toast }) };
});

const TITLE = "Guest page footer";
const ORGANISATION_CHOICE = "Use the organisation’s footer";
const OWN_CHOICE = "Write my own";
const OWN = { text: "Questions about parking? Write to {contact_email}.", powered_by: false };

const footerCard = () => card(TITLE);
const choose = (name: string) => fireEvent.click(within(footerCard()).getByRole("radio", { name }));
const field = () => within(footerCard()).queryByLabelText("Contact line") as HTMLTextAreaElement | null;
const type = (text: string) => fireEvent.change(field() as HTMLTextAreaElement, { target: { value: text } });
const titles = () => [...document.querySelectorAll(".at-card__title")].map((title) => title.textContent?.trim());

beforeEach(() => {
  resetApi();
  resetPanelApi();
});

afterEach(() => {
  cleanup();
});

describe("the footer of the guest pages, in Event settings, Registration", () => {
  it("is a card after Form and before Handling requests, and follows the organisation for an event that wrote none", async () => {
    await renderPanel(settings({ organisation_footer: { text: "Write to {contact_email}.", powered_by: true } }));

    expect(titles()).toEqual(["Access method", "Company SSO", "Form", TITLE, "Handling requests"]);
    expect(within(footerCard()).getByRole("radio", { name: ORGANISATION_CHOICE }).getAttribute("aria-checked")).toBe("true");
    expect(field()).toBeNull();
    expect(footerCard().querySelector("output")?.textContent).toContain("Write to organizer@example.com.");
  });

  it("shows the own footer of an event that wrote one, in the field, with its switch", async () => {
    await renderPanel(settings({ guest_footer: OWN }));

    expect(within(footerCard()).getByRole("radio", { name: OWN_CHOICE }).getAttribute("aria-checked")).toBe("true");
    expect(field()?.value).toBe(OWN.text);
    expect((within(footerCard()).getByRole("switch", { name: "Show “Powered by Admitto”" }) as HTMLInputElement).checked).toBe(false);
  });

  it("has nothing to save until the footer changes, and then sends the footer with the save and nothing else", async () => {
    await renderPanel(settings());
    api.saveRegistrationSettings.mockResolvedValue(settings({ guest_footer: OWN }));
    expect(isOff(saveButton())).toBe(true);

    choose(OWN_CHOICE);
    type(OWN.text);
    fireEvent.click(within(footerCard()).getByRole("switch", { name: "Show “Powered by Admitto”" }));
    fireEvent.click(saveButton());

    await waitFor(() => expect(api.saveRegistrationSettings).toHaveBeenCalledWith("evt-1", { guest_footer: OWN }));
    await waitFor(() => expect(isOff(saveButton())).toBe(true));
    expect(field()?.value).toBe(OWN.text);
  });

  it("starts the own footer from the organisation's words, so choosing it and saving sends them as the event's own", async () => {
    await renderPanel(settings({ organisation_footer: { text: "Write to {contact_email}.", powered_by: false } }));
    api.saveRegistrationSettings.mockResolvedValue(settings({ guest_footer: { text: "Write to {contact_email}.", powered_by: false } }));

    choose(OWN_CHOICE);
    fireEvent.click(saveButton());

    await waitFor(() => expect(api.saveRegistrationSettings).toHaveBeenCalledWith("evt-1", { guest_footer: { text: "Write to {contact_email}.", powered_by: false } }));
  });

  it("is something the administrator of the event changes, who is not a superadmin, since it belongs to the pages of the event", async () => {
    await renderPanel(settings(), { superadmin: false });
    api.saveRegistrationSettings.mockResolvedValue(settings({ guest_footer: OWN }));

    choose(OWN_CHOICE);
    type(OWN.text);
    fireEvent.click(saveButton());

    await waitFor(() => expect(api.saveRegistrationSettings).toHaveBeenCalledWith("evt-1", { guest_footer: { text: OWN.text, powered_by: true } }));
  });

  it("goes back to the organisation's footer with a null, and then has nothing to save again if it goes back to the own one", async () => {
    await renderPanel(settings({ guest_footer: OWN }));
    api.saveRegistrationSettings.mockResolvedValue(settings({ guest_footer: null }));

    choose(ORGANISATION_CHOICE);
    expect(isOff(saveButton())).toBe(false);
    choose(OWN_CHOICE);
    expect(isOff(saveButton())).toBe(true);
    choose(ORGANISATION_CHOICE);
    fireEvent.click(saveButton());

    await waitFor(() => expect(api.saveRegistrationSettings).toHaveBeenCalledWith("evt-1", { guest_footer: null }));
  });

  it("sends nothing for the footer when it is changed and changed back, and Reset takes the saved footer back", async () => {
    await renderPanel(settings({ guest_footer: OWN }));

    type("Something else.");
    expect(isOff(saveButton())).toBe(false);
    type(OWN.text);
    expect(isOff(saveButton())).toBe(true);

    type("Something else.");
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(field()?.value).toBe(OWN.text);
    expect(api.saveRegistrationSettings).not.toHaveBeenCalled();
  });

  it("forgets the words typed for an own footer when Reset throws the edits away, so choosing it again starts from the organisation's words", async () => {
    await renderPanel(settings({ organisation_footer: { text: "Write to {contact_email}.", powered_by: true } }));

    choose(OWN_CHOICE);
    type("Words that Reset throws away.");
    choose(ORGANISATION_CHOICE);
    fireEvent.click(screen.getByRole("switch", { name: "Waiting list" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    choose(OWN_CHOICE);

    expect(field()?.value).toBe("Write to {contact_email}.");
  });

  it("keeps the other changes of the save with the footer, each sent once", async () => {
    await renderPanel(settings());
    api.saveRegistrationSettings.mockResolvedValue(settings({ waitlist_enabled: false, guest_footer: OWN }));

    fireEvent.click(screen.getByRole("switch", { name: "Waiting list" }));
    choose(OWN_CHOICE);
    type(OWN.text);
    fireEvent.click(within(footerCard()).getByRole("switch", { name: "Show “Powered by Admitto”" }));
    fireEvent.click(saveButton());

    await waitFor(() => expect(api.saveRegistrationSettings).toHaveBeenCalledWith("evt-1", { waitlist_enabled: false, guest_footer: OWN }));
  });

  it("refuses words that break the rules under the field before anything is sent, and lets go of the refusal when the words change", async () => {
    await renderPanel(settings());

    choose(OWN_CHOICE);
    type("a".repeat(161));
    fireEvent.click(saveButton());

    await waitFor(() => expect(within(footerCard()).getByText("The contact line is too long. Use 160 characters or fewer.")).toBeTruthy());
    expect(field()?.getAttribute("aria-invalid")).toBe("true");
    expect(api.saveRegistrationSettings).not.toHaveBeenCalled();

    type("Write to {contact_email}.");
    expect(within(footerCard()).queryByText("The contact line is too long. Use 160 characters or fewer.")).toBeNull();
    expect(field()?.getAttribute("aria-invalid")).toBeNull();
  });

  it("refuses a variable that does not exist and a character that cannot be shown, in the words of the rules", async () => {
    await renderPanel(settings({ guest_footer: OWN }));

    type("Write to {phone}.");
    fireEvent.click(saveButton());
    await waitFor(() => expect(within(footerCard()).getByText(/uses a variable that does not exist/)).toBeTruthy());

    type("Write\u200bto us.");
    fireEvent.click(saveButton());
    await waitFor(() => expect(within(footerCard()).getByText(/has a character that cannot be shown/)).toBeTruthy());
    expect(api.saveRegistrationSettings).not.toHaveBeenCalled();
  });

  it("lets the save of the organisation's footer go while the words of an own footer are not in the draft: going back to it is always possible", async () => {
    await renderPanel(settings({ guest_footer: OWN }));
    api.saveRegistrationSettings.mockResolvedValue(settings({ guest_footer: null }));

    type("a".repeat(161));
    choose(ORGANISATION_CHOICE);
    fireEvent.click(saveButton());

    await waitFor(() => expect(api.saveRegistrationSettings).toHaveBeenCalledWith("evt-1", { guest_footer: null }));
  });

  it("tells what the server refused in the words of its code, at the buttons, and keeps the draft", async () => {
    await renderPanel(settings());
    api.saveRegistrationSettings.mockRejectedValue(new ApiError(422, "guest_footer_too_long", "guest_footer_too_long"));

    choose(OWN_CHOICE);
    type("Write to {contact_email}.");
    fireEvent.click(saveButton());

    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("The contact line is too long"));
    expect(field()?.value).toBe("Write to {contact_email}.");
  });

  it("shows the words as the server kept them: white space collapsed", async () => {
    await renderPanel(settings());
    api.saveRegistrationSettings.mockResolvedValue(settings({ guest_footer: { text: "Write to us.", powered_by: true } }));

    choose(OWN_CHOICE);
    type("  Write   to\nus.  ");
    fireEvent.click(saveButton());

    await waitFor(() => expect(field()?.value).toBe("Write to us."));
  });

  it("is off while the event is archived, with the choice, the field and the switch", async () => {
    await renderPanel(settings({ guest_footer: OWN }), { archived: true });

    expect((within(footerCard()).getByRole("radio", { name: OWN_CHOICE }) as HTMLButtonElement).disabled).toBe(true);
    expect(field()?.disabled).toBe(true);
    expect((within(footerCard()).getByRole("switch", { name: "Show “Powered by Admitto”" }) as HTMLInputElement).disabled).toBe(true);
  });
});
