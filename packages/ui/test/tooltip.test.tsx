import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Tooltip } from "../src/components/Tooltip.js";

/** Moves the real focus to the element. Whether the browser draws a ring for it is `stubFocusVisible`'s answer. */
function focus(element: HTMLElement) {
  act(() => element.focus());
}

// jsdom decides `:focus-visible` from the last input event it saw, and keeps that between tests, so the answer is set here instead.
const realMatches = Element.prototype.matches;

/** Makes `:focus-visible` answer `answer` (a function that throws stands for a browser that does not know the selector). */
function stubFocusVisible(answer: () => boolean) {
  vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, selector: string) {
    return selector === ":focus-visible" ? answer() : realMatches.call(this, selector);
  });
}

/** Stubs getBoundingClientRect so the trigger and the tooltip bubble each report a fixed,
 * realistic size - jsdom's real layout engine always returns all-zero rects, which would hide
 * every viewport-collision bug this suite exists to catch (everything trivially "fits" at 0x0). */
function stubRects(triggerRect: Partial<DOMRect>, bubbleRect: Partial<DOMRect>) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const rect = this.getAttribute("role") === "tooltip" ? bubbleRect : triggerRect;
    return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON() {}, ...rect };
  });
}

describe("Tooltip", () => {
  // A focus the keyboard moved, unless a test says otherwise.
  beforeEach(() => {
    stubFocusVisible(() => true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders children as-is and skips all tooltip wiring when content is empty", () => {
    render(
      <Tooltip content={undefined}>
        <button>Do thing</button>
      </Tooltip>,
    );
    expect(screen.getByRole("button", { name: "Do thing" })).toBeTruthy();
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("shows the bubble with the tooltip text on focus, hides it on blur", () => {
    render(
      <Tooltip content="Disabled because reasons">
        <button>Do thing</button>
      </Tooltip>,
    );
    const trigger = screen.getByRole("button", { name: "Do thing" });
    expect(screen.queryByRole("tooltip")).toBeNull();

    focus(trigger);
    expect(screen.getByRole("tooltip").textContent).toBe("Disabled because reasons");

    fireEvent.blur(trigger);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("shows no bubble for a focus the browser draws no ring for (a panel opened with the mouse focuses its first control by script)", () => {
    stubFocusVisible(() => false);
    render(
      <Tooltip content="Mark all as read">
        <button>Do thing</button>
      </Tooltip>,
    );
    const trigger = screen.getByRole("button", { name: "Do thing" });

    focus(trigger);
    expect(screen.queryByRole("tooltip")).toBeNull();

    // The pointer shows it where it matters.
    fireEvent.mouseEnter(trigger.parentElement as HTMLElement);
    expect(screen.getByRole("tooltip").textContent).toBe("Mark all as read");
  });

  it("shows the bubble on focus where the browser does not know :focus-visible", () => {
    stubFocusVisible(() => {
      throw new SyntaxError("'not a selector' is not a valid selector");
    });
    render(
      <Tooltip content="Mark all as read">
        <button>Do thing</button>
      </Tooltip>,
    );

    focus(screen.getByRole("button", { name: "Do thing" }));
    expect(screen.getByRole("tooltip").textContent).toBe("Mark all as read");
  });

  it("places the bubble again when the trigger moves while it is shown (a dropdown panel is placed a moment after its first control took the focus)", async () => {
    vi.stubGlobal("innerWidth", 1280);
    vi.stubGlobal("innerHeight", 720);
    // First parked at the top left of the screen, then moved to its place at the top right.
    let triggerRect: Partial<DOMRect> = { top: 0, bottom: 28, left: 0, right: 28, width: 28, height: 28 };
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const rect = this.getAttribute("role") === "tooltip" ? { width: 100, height: 30 } : triggerRect;
      return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON() {}, ...rect };
    });
    render(
      <Tooltip content="Mark all as read">
        <button>Do thing</button>
      </Tooltip>,
    );
    fireEvent.mouseEnter(screen.getByRole("button", { name: "Do thing" }).parentElement as HTMLElement);
    const bubble = screen.getByRole("tooltip");
    // No room above the parked trigger: below it, kept inside the screen.
    expect(bubble.style.top).toBe(`${28 + 5}px`);
    expect(bubble.style.left).toBe("8px");

    // A trigger that stays where it is leaves the bubble alone: two frames go by and nothing is placed again.
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    expect(bubble.style.top).toBe(`${28 + 5}px`);

    triggerRect = { top: 66, bottom: 94, left: 1114, right: 1142, width: 28, height: 28 };
    await waitFor(() => expect(bubble.style.top).toBe(`${66 - 30 - 5}px`));
    expect(bubble.style.left).toBe(`${1142 - 100}px`);
    vi.unstubAllGlobals();
  });

  it("stops looking at its trigger once the content is gone while the bubble is shown (a button that drops its hint when its delay is over)", async () => {
    const measure = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
    const { rerender } = render(
      <Tooltip content="Available in 3 seconds">
        <button>Do thing</button>
      </Tooltip>,
    );
    fireEvent.mouseEnter(screen.getByRole("button", { name: "Do thing" }).parentElement as HTMLElement);
    expect(screen.getByRole("tooltip")).toBeTruthy();

    rerender(
      <Tooltip content={undefined}>
        <button>Do thing</button>
      </Tooltip>,
    );
    expect(screen.queryByRole("tooltip")).toBeNull();
    const measured = measure.mock.calls.length;

    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    expect(measure.mock.calls).toHaveLength(measured);
  });

  it("shows the bubble on mouse hover too", () => {
    render(
      <Tooltip content="Hover reason">
        <button>Do thing</button>
      </Tooltip>,
    );
    const trigger = screen.getByRole("button", { name: "Do thing" });
    fireEvent.mouseEnter(trigger.parentElement as HTMLElement);
    expect(screen.getByRole("tooltip").textContent).toBe("Hover reason");
  });

  it("shows the bubble on hover even when the trigger is disabled (the real-world case: explaining why a control is disabled)", () => {
    render(
      <Tooltip content="Disabled because reasons">
        <button disabled>Do thing</button>
      </Tooltip>,
    );
    // A disabled element is never focusable in a real browser - only hover reaches it. Firing
    // focus() on the trigger itself here would be a false positive: jsdom doesn't enforce that
    // restriction the way a real browser does.
    const trigger = screen.getByRole("button", { name: "Do thing" });
    fireEvent.mouseEnter(trigger.parentElement as HTMLElement);
    expect(screen.getByRole("tooltip").textContent).toBe("Disabled because reasons");
  });

  it("puts the wrapper in the tab order when the trigger has no focusable child (e.g. a plain icon hint)", () => {
    const { container } = render(
      <Tooltip content="OpenID Connect">
        <i aria-hidden="true" />
      </Tooltip>,
    );
    const wrapper = container.querySelector(".at-tooltip-trigger");
    expect(wrapper?.getAttribute("tabindex")).toBe("0");

    focus(wrapper as HTMLElement);
    expect(screen.getByRole("tooltip").textContent).toBe("OpenID Connect");
  });

  it("does not add a redundant tab stop when the trigger is already focusable (a live button)", () => {
    const { container } = render(
      <Tooltip content="Do the thing">
        <button>Do thing</button>
      </Tooltip>,
    );
    expect(container.querySelector(".at-tooltip-trigger")?.getAttribute("tabindex")).toBeNull();
  });

  it("reaches through nested markup to find a focusable descendant (Switch's <label><input/></label>)", () => {
    const { container } = render(
      <Tooltip content="Allow sign-in through this provider">
        <label>
          <input type="checkbox" />
        </label>
      </Tooltip>,
    );
    expect(container.querySelector(".at-tooltip-trigger")?.getAttribute("tabindex")).toBeNull();
  });

  it("picks up the tab stop once the only child goes from enabled to disabled (ArchivedGuard's pattern)", () => {
    function Example({ disabled }: Readonly<{ disabled: boolean }>) {
      return (
        <Tooltip content="This event is archived. Editing is disabled.">
          <button disabled={disabled}>Do thing</button>
        </Tooltip>
      );
    }
    const { container, rerender } = render(<Example disabled={false} />);
    const wrapper = () => container.querySelector(".at-tooltip-trigger");
    expect(wrapper()?.getAttribute("tabindex")).toBeNull();

    rerender(<Example disabled={true} />);
    expect(wrapper()?.getAttribute("tabindex")).toBe("0");
  });

  it("picks up the tab stop when the child is only disabled via an ancestor <fieldset disabled> (CommunicationPage/ImportPage/AttendeeDetailPage's archived-event pattern)", () => {
    function Example({ archived }: Readonly<{ archived: boolean }>) {
      return (
        <Tooltip content={archived ? "This event is archived. Editing is disabled." : undefined}>
          <fieldset disabled={archived}>
            <input aria-label="Subject" />
          </fieldset>
        </Tooltip>
      );
    }
    const { container, rerender } = render(<Example archived={false} />);
    const wrapper = () => container.querySelector(".at-tooltip-trigger");
    // Fieldset-inherited disabling never sets the `disabled` attribute on the input itself -
    // only `:disabled` (not `[disabled]`) sees through it, which is exactly what's under test.
    expect(wrapper()?.getAttribute("tabindex")).toBeNull();

    rerender(<Example archived={true} />);
    expect(wrapper()?.getAttribute("tabindex")).toBe("0");
  });

  it("adds no tab stop of its own around a contenteditable child (a read-only code editor is already one), but does around one that is not editable", () => {
    function Example({ editable }: Readonly<{ editable: boolean }>) {
      return (
        <Tooltip content="This event is archived. Editing is disabled.">
          <div contentEditable={editable} suppressContentEditableWarning>
            body
          </div>
        </Tooltip>
      );
    }
    const { container, rerender } = render(<Example editable={true} />);
    const wrapper = () => container.querySelector(".at-tooltip-trigger");
    expect(wrapper()?.getAttribute("tabindex")).toBeNull();

    rerender(<Example editable={false} />);
    expect(wrapper()?.getAttribute("tabindex")).toBe("0");
  });

  it("never adds a tab stop when there is no content to show, regardless of the child", () => {
    const { container } = render(
      <Tooltip content={undefined}>
        <i aria-hidden="true" />
      </Tooltip>,
    );
    expect(container.querySelector(".at-tooltip-trigger")?.getAttribute("tabindex")).toBeNull();
  });

  it("renders the bubble into document.body (portal), not inside the trigger's own subtree", () => {
    const { container } = render(
      <Tooltip content="Portal check">
        <button>Do thing</button>
      </Tooltip>,
    );
    focus(screen.getByRole("button", { name: "Do thing" }));
    const bubble = screen.getByRole("tooltip");
    expect(container.contains(bubble)).toBe(false);
    expect(document.body.contains(bubble)).toBe(true);
  });

  it('axis="horizontal" grows to whichever side has room, vertically centered on the trigger', () => {
    vi.stubGlobal("innerWidth", 1280);
    vi.stubGlobal("innerHeight", 720);
    // Plenty of room on both sides - room to the right of a left-hand trigger.
    stubRects({ top: 300, bottom: 340, left: 20, right: 60, width: 40, height: 40 }, { width: 220, height: 36 });
    render(
      <Tooltip axis="horizontal" content="Side reason">
        <button>Do thing</button>
      </Tooltip>,
    );
    fireEvent.mouseEnter(screen.getByRole("button", { name: "Do thing" }).parentElement as HTMLElement);
    const bubble = screen.getByRole("tooltip");
    // Grows right (more room there than to the left of a trigger sitting at x=20).
    expect(bubble.style.left).toBe(`${60 + 5}px`);
    expect(bubble.style.top).toBe(`${300 + 40 / 2 - 36 / 2}px`);
    vi.unstubAllGlobals();
  });

  it("places the bubble against the anchored control, not the label above it in the same trigger", () => {
    vi.stubGlobal("innerWidth", 1280);
    vi.stubGlobal("innerHeight", 720);
    // The trigger holds a label (y 300-324) above the input (y 324-360): without `anchor` the bubble
    // would sit above the label, 24px further from the input than from the label.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const rect = this.matches("[role='tooltip']")
        ? { top: 0, bottom: 36, left: 0, right: 220, width: 220, height: 36 }
        : this.matches("input")
          ? { top: 324, bottom: 360, left: 100, right: 500, width: 400, height: 36 }
          : { top: 300, bottom: 360, left: 100, right: 500, width: 400, height: 60 };
      return { x: rect.left, y: rect.top, toJSON() {}, ...rect };
    });
    render(
      <Tooltip content="Locked" anchor="input">
        <label>
          Subject
          <input />
        </label>
      </Tooltip>,
    );
    fireEvent.mouseEnter(screen.getByLabelText("Subject").closest(".at-tooltip-trigger") as HTMLElement);
    const bubble = screen.getByRole("tooltip");
    // Above the input (324), 5px clear of it: 324 - 36 - 5.
    expect(bubble.style.top).toBe(`${324 - 36 - 5}px`);
    expect(bubble.style.left).toBe(`${500 - 220}px`);
    vi.unstubAllGlobals();
  });

  it("falls back to the whole trigger when the anchor selector matches nothing", () => {
    vi.stubGlobal("innerWidth", 1280);
    vi.stubGlobal("innerHeight", 720);
    stubRects({ top: 300, bottom: 360, left: 100, right: 500, width: 400, height: 60 }, { width: 220, height: 36 });
    render(
      <Tooltip content="Locked" anchor=".not-there">
        <button>Do thing</button>
      </Tooltip>,
    );
    fireEvent.mouseEnter(screen.getByRole("button", { name: "Do thing" }).parentElement as HTMLElement);
    expect(screen.getByRole("tooltip").style.top).toBe(`${300 - 36 - 5}px`);
    vi.unstubAllGlobals();
  });

  it("hides immediately if the trigger's own panel is already expanded by the time the tooltip would show", () => {
    render(
      <Tooltip content="Filter by role">
        <button aria-expanded="true">Filters</button>
      </Tooltip>,
    );
    fireEvent.mouseEnter(screen.getByRole("button", { name: "Filters" }).parentElement as HTMLElement);

    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("hides the bubble the instant the trigger's own panel opens (aria-expanded flips to true) while hovered", async () => {
    render(
      <Tooltip content="Filter by role">
        <button aria-expanded="false">Filters</button>
      </Tooltip>,
    );
    const trigger = screen.getByRole("button", { name: "Filters" });
    fireEvent.mouseEnter(trigger.parentElement as HTMLElement);
    expect(screen.getByRole("tooltip").textContent).toBe("Filter by role");

    trigger.setAttribute("aria-expanded", "true");

    await waitFor(() => {
      expect(screen.queryByRole("tooltip")).toBeNull();
    });
  });

  it('axis="horizontal" falls back to vertical placement, never off-screen, when neither side has room (the mobile "More" menu case)', () => {
    // A narrow mobile viewport where the disabled menu item itself spans nearly the full width -
    // the exact layout that shipped with `left: -87px` (PO review): neither side has the ~225px
    // a wrapped 220px-wide bubble needs, so a naive left-or-right choice runs off-screen.
    vi.stubGlobal("innerWidth", 375);
    vi.stubGlobal("innerHeight", 812);
    stubRects(
      { top: 400, bottom: 440, left: 10, right: 365, width: 355, height: 40 },
      { width: 220, height: 36 },
    );
    render(
      <Tooltip axis="horizontal" content="None of the selected attendees are checked in.">
        <button>Revoke check-in</button>
      </Tooltip>,
    );
    fireEvent.mouseEnter(
      screen.getByRole("button", { name: "Revoke check-in" }).parentElement as HTMLElement,
    );
    const bubble = screen.getByRole("tooltip");
    const left = parseFloat(bubble.style.left);
    const top = parseFloat(bubble.style.top);
    expect(left).toBeGreaterThanOrEqual(8);
    expect(left + 220).toBeLessThanOrEqual(375 - 8);
    expect(top).toBeGreaterThanOrEqual(8);
    expect(top + 36).toBeLessThanOrEqual(812 - 8);
    // Vertical fallback: sits directly above or below the trigger, not beside it.
    expect([400 - 36 - 5, 440 + 5]).toContain(top);
    vi.unstubAllGlobals();
  });

  describe("shrinking to the text", () => {
    const rects = (widths: number[]) => () => widths.map((width) => ({ width })) as unknown as DOMRectList;

    afterEach(() => {
      delete (Range.prototype as unknown as { getClientRects?: unknown }).getClientRects;
    });

    function showTooltip() {
      render(
        <Tooltip content="This event is archived. Editing is disabled.">
          <button>Do thing</button>
        </Tooltip>,
      );
      focus(screen.getByRole("button", { name: "Do thing" }));
      return screen.getByRole("tooltip");
    }

    it("narrows a bubble to its longest line, so wrapped text leaves no empty strip on the right", () => {
      stubRects({ top: 200, bottom: 230, left: 100, right: 160 }, { width: 220, height: 40 });
      Range.prototype.getClientRects = rects([120, 96]);
      expect(showTooltip().style.width).toBe("121px");
    });

    it("adds the padding of a border-box bubble to its longest line", () => {
      stubRects({ top: 200, bottom: 230, left: 100, right: 160 }, { width: 220, height: 40 });
      Range.prototype.getClientRects = rects([120]);
      const real = window.getComputedStyle.bind(window);
      vi.spyOn(window, "getComputedStyle").mockImplementation((el) => {
        const style = real(el);
        return el.getAttribute("role") === "tooltip" ? ({ boxSizing: "border-box", paddingLeft: "8px", paddingRight: "8px" } as CSSStyleDeclaration) : style;
      });
      expect(showTooltip().style.width).toBe("137px");
    });

    it("does nothing for a bubble with no text to measure", () => {
      stubRects({ top: 200, bottom: 230, left: 100, right: 160 }, { width: 220, height: 40 });
      Range.prototype.getClientRects = rects([]);
      expect(showTooltip().style.width).toBe("");
    });

    it("leaves a bubble whose text fills it as it is", () => {
      stubRects({ top: 200, bottom: 230, left: 100, right: 160 }, { width: 100, height: 40 });
      Range.prototype.getClientRects = rects([100]);
      expect(showTooltip().style.width).toBe("");
    });

    it("leaves the width to the stylesheet where a range cannot be measured", () => {
      stubRects({ top: 200, bottom: 230, left: 100, right: 160 }, { width: 220, height: 40 });
      expect(showTooltip().style.width).toBe("");
    });
  });
});
