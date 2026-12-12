// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Segmented } from "../../src/components/Segmented.js";

afterEach(cleanup);

const OPTIONS = [
  { value: "write", label: "Write" },
  { value: "mjml", label: "MJML" },
] as const;

function renderToggle(props: { size?: "sm" | "md"; className?: string; onChange?: (value: string) => void } = {}) {
  render(<Segmented ariaLabel="Template editor" value="write" options={OPTIONS} onChange={props.onChange ?? vi.fn()} {...props} />);
  return screen.getByRole("radiogroup", { name: "Template editor" });
}

describe("Segmented: size", () => {
  // jsdom does no layout: what `seg-control--sm` does to the height is pinned in test/styles/mail-write-css.test.ts and was measured in Chrome.
  it("is the medium toggle that stands over a form unless it is told it is small", () => {
    expect(renderToggle().className).toBe("seg-control");
    cleanup();
    expect(renderToggle({ size: "md" }).className).toBe("seg-control");
  });

  it("is marked small for the actions row of a card header, and keeps the class of the page that uses it", () => {
    expect(renderToggle({ size: "sm" }).className).toBe("seg-control seg-control--sm");
    cleanup();
    expect(renderToggle({ size: "sm", className: "audit-log-view-toggle" }).className).toBe("seg-control seg-control--sm audit-log-view-toggle");
    cleanup();
    expect(renderToggle({ className: "audit-log-view-toggle" }).className).toBe("seg-control audit-log-view-toggle");
  });

  it("works the same at either size: names the chosen option and reports a click on the other", () => {
    const onChange = vi.fn();
    renderToggle({ size: "sm", onChange });

    expect(screen.getByRole("radio", { name: "Write" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "MJML" }).getAttribute("aria-checked")).toBe("false");
    fireEvent.click(screen.getByRole("radio", { name: "MJML" }));
    expect(onChange).toHaveBeenCalledWith("mjml");
  });
});
