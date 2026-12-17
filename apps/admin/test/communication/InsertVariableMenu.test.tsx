// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { InsertVariableMenu } from "../../src/communication/InsertVariableMenu.js";

afterEach(cleanup);

function renderMenu(requiredPlaceholders: readonly string[] = []) {
  return render(
    <InsertVariableMenu requiredPlaceholders={requiredPlaceholders}>
      {({ query, close }) => (
        <button type="button" onClick={close}>
          {`Showing ${query || "everything"}`}
        </button>
      )}
    </InsertVariableMenu>,
  );
}

const trigger = () => screen.getByRole("button", { name: "Insert variable" });
const panel = () => screen.queryByRole("group", { name: "Insert variable" });
const searchBox = () => screen.getByRole("textbox", { name: "Search variables" }) as HTMLInputElement;

describe("InsertVariableMenu", () => {
  it("is a small button, in scale with the hint and the toolbar it stands beside", () => {
    renderMenu();

    expect(trigger().classList.contains("at-btn--sm")).toBe(true);
  });

  it("keeps its list out of the page until the button is pressed", () => {
    renderMenu();
    expect(panel()).toBeNull();
    expect(trigger().getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(trigger());

    expect(panel()).not.toBeNull();
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: "Showing everything" })).toBeTruthy();
  });

  it("hands what is typed in the search box to its list", () => {
    renderMenu();
    fireEvent.click(trigger());

    fireEvent.change(searchBox(), { target: { value: "url" } });

    expect(screen.getByRole("button", { name: "Showing url" })).toBeTruthy();
  });

  it("forgets the search when it closes, so the next opening shows the whole list", () => {
    renderMenu();
    fireEvent.click(trigger());
    fireEvent.change(searchBox(), { target: { value: "url" } });

    fireEvent.click(trigger());
    expect(panel()).toBeNull();
    fireEvent.click(trigger());

    expect(searchBox().value).toBe("");
    expect(screen.getByRole("button", { name: "Showing everything" })).toBeTruthy();
  });

  it("lets its list close it, and gives the focus back to the button on Escape", () => {
    renderMenu();
    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole("button", { name: "Showing everything" }));
    expect(panel()).toBeNull();

    fireEvent.click(trigger());
    fireEvent.keyDown(document, { key: "Escape" });

    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it("names what the template requires under the list, and says nothing when it requires nothing", () => {
    const { unmount } = renderMenu(["ticket_url", "qr_image_url"]);
    fireEvent.click(trigger());
    expect(within(panel()!).getByText(/Required in this template/)).toBeTruthy();
    expect(within(panel()!).getByText("ticket_url, qr_image_url")).toBeTruthy();
    unmount();

    renderMenu();
    fireEvent.click(trigger());
    expect(within(panel()!).queryByText(/Required in this template/)).toBeNull();
  });
});
