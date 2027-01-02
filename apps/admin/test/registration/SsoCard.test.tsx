// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import type { RegistrationSettingsDto } from "../../src/api/types.js";
import { draftFromSettings } from "../../src/registration/accessSettings.js";
import { SsoCard } from "../../src/registration/SsoCard.js";
import { PROVIDER_CLAIMS, ssoEventSettings } from "./accessData.js";

afterEach(cleanup);

const saved = ssoEventSettings({ sso_first_name_claim: "given_name", sso_company_claim: "company_name", ask_company: true });

/** The card with the form of the tab behind it: what a window hands back with Done is kept in the draft, as the tab keeps it. */
function Harness({ settings = saved, providerId = "idp-entra" }: Readonly<{ settings?: RegistrationSettingsDto; providerId?: string | null }>) {
  const [draft, setDraft] = useState(() => draftFromSettings(settings));
  return (
    <MemoryRouter>
      <SsoCard
        eventId="evt-1"
        draft={draft}
        settings={settings}
        savedProviderId={providerId}
        savedMethod="sso"
        archived={false}
        saving={false}
        readOnly={false}
        setup={null}
        onChange={(change) => setDraft((current) => ({ ...current, ...change }))}
      />
    </MemoryRouter>
  );
}

const editButton = (row: string) => screen.getByRole("button", { name: `Edit: ${row}` }) as HTMLButtonElement;

/** Opens a window as a keyboard user does: the button holds the focus when it is pressed. */
function openFrom(row: string, title: string): HTMLElement {
  editButton(row).focus();
  fireEvent.click(editButton(row));
  return screen.getByRole("dialog", { name: title });
}

const WINDOWS: ReadonlyArray<readonly [row: string, title: string]> = [
  ["Who can register", "Who can register"],
  ["Details from the account", "Details from the company account"],
];

const WAYS_TO_CLOSE: ReadonlyArray<readonly [way: string, close: (window: HTMLElement) => void]> = [
  ["Escape", () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })],
  ["Cancel", (window) => fireEvent.click(within(window).getByRole("button", { name: "Cancel" }))],
  ["Done", (window) => fireEvent.click(within(window).getByRole("button", { name: "Done" }))],
];

describe.each(WINDOWS)("the window of the row %s", (row, title) => {
  it.each(WAYS_TO_CLOSE)("gives the keyboard back to its Edit button when it closes with %s", async (_way, close) => {
    render(<Harness />);
    const window = openFrom(row, title);
    expect(window.contains(document.activeElement)).toBe(true);

    close(window);

    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(editButton(row)));
  });

  it("closes when the provider of the event changes under it, and does not come back", async () => {
    const { rerender } = render(<Harness />);
    openFrom(row, title);

    rerender(<Harness providerId="idp-google" />);
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(editButton(row)));

    rerender(<Harness providerId="idp-entra" />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("stays open while the provider is the one it opened for", () => {
    const { rerender } = render(<Harness />);
    openFrom(row, title);

    rerender(<Harness />);

    expect(screen.getByRole("dialog", { name: title })).toBeTruthy();
  });
});

describe("the row Details from the account", () => {
  it("says which fields are filled, and leaves out a claim that the provider has withdrawn", () => {
    render(<Harness />);
    expect(screen.getByText("First name and company are filled from the account and locked.")).toBeTruthy();

    const withdrawn = ssoEventSettings({
      sso_first_name_claim: "given_name",
      sso_company_claim: "company_name",
      ask_company: true,
      sso_provider: { id: "idp-entra", state: "ready", display_name: "Cavelmoor Entra", kind: "entra", claims: PROVIDER_CLAIMS.filter((claim) => claim.claim !== "company_name") },
    });
    render(<Harness settings={withdrawn} />);
    expect(screen.getAllByText("First name is filled from the account and locked.")).toHaveLength(1);
  });
});
