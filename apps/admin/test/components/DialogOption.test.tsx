// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DialogOption } from "../../src/components/DialogOption.js";

afterEach(cleanup);

describe("DialogOption", () => {
  it("names the tick by its label only, and gives the explanation as its description", () => {
    render(<DialogOption label="Send a message" hint="They get an email." checked={false} disabled={false} onChange={vi.fn()} />);

    const box = screen.getByRole("checkbox", { name: "Send a message" }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    const hint = screen.getByText("They get an email.");
    expect(box.getAttribute("aria-describedby")).toBe(hint.id);
    expect(hint.id).not.toBe("");
  });

  it("reports the value it is changed to, and shows the value it is given", () => {
    const onChange = vi.fn();
    const { rerender } = render(<DialogOption label="Send a message" hint="Hint" checked={false} disabled={false} onChange={onChange} />);

    fireEvent.click(screen.getByRole("checkbox", { name: "Send a message" }));
    expect(onChange).toHaveBeenCalledWith(true);

    rerender(<DialogOption label="Send a message" hint="Hint" checked disabled={false} onChange={onChange} />);
    expect((screen.getByRole("checkbox", { name: "Send a message" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Send a message" }));
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it("is disabled while a request runs", () => {
    render(<DialogOption label="Send a message" hint="Hint" checked disabled onChange={vi.fn()} />);

    // A real browser lets no click through a disabled tick (jsdom does, so no click is sent here).
    expect((screen.getByRole("checkbox", { name: "Send a message" }) as HTMLInputElement).disabled).toBe(true);
  });

  it("gives two blocks on one page their own descriptions", () => {
    render(
      <>
        <DialogOption label="First" hint="One" checked={false} disabled={false} onChange={vi.fn()} />
        <DialogOption label="Second" hint="Two" checked={false} disabled={false} onChange={vi.fn()} />
      </>,
    );

    expect(screen.getByRole("checkbox", { name: "First" }).getAttribute("aria-describedby")).toBe(screen.getByText("One").id);
    expect(screen.getByRole("checkbox", { name: "Second" }).getAttribute("aria-describedby")).toBe(screen.getByText("Two").id);
    expect(screen.getByText("One").id).not.toBe(screen.getByText("Two").id);
  });
});
