// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useRef, useState } from "react";
import { DatePicker } from "../../src/components/DatePicker.js";
import { useModalFocusTrap } from "../../src/components/useModalFocusTrap.js";
import * as eventDates from "../../src/utils/event-dates.js";
import { mockVisualViewport, mockPlacementLayout } from "./panelPlacementMocks.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mockOpenCalendarBasics() {
  vi.spyOn(eventDates, "todayIsoDate").mockReturnValue("2026-07-02");
  vi.spyOn(eventDates, "formatCalendarMonth").mockReturnValue("July 2026");
  vi.spyOn(eventDates, "getWeekdayLabelsShort").mockReturnValue([
    "Mon",
    "Tue",
    "Wed",
    "Thu",
    "Fri",
    "Sat",
    "Sun",
  ]);
  vi.spyOn(eventDates, "formatIsoCalendarDate").mockImplementation((iso) => iso);
  vi.spyOn(eventDates, "localeDateInputPattern").mockReturnValue("dd.mm.yyyy");
}

describe("DatePicker", () => {
  it("shows placeholder when empty", () => {
    vi.spyOn(eventDates, "localeDateInputPattern").mockReturnValue("dd.mm.yyyy");
    render(<DatePicker value="" onChange={() => {}} label="Date" />);
    expect(screen.getByPlaceholderText("dd.mm.yyyy")).toBeTruthy();
  });

  it("shows formatted selected date in the input", () => {
    vi.spyOn(eventDates, "formatIsoCalendarDate").mockReturnValue("2 Jul 2026");
    render(<DatePicker value="2026-07-02" onChange={() => {}} label="Date" />);
    expect(screen.getByDisplayValue("2 Jul 2026")).toBeTruthy();
  });

  it("shows an optional hint when there is no validation error", () => {
    render(
      <DatePicker
        value=""
        onChange={() => {}}
        label="Date"
        hint="Use the event's local date."
      />,
    );

    expect(screen.getByText("Use the event's local date.")).toBeTruthy();
  });

  it("opens a calendar panel and selects a day", () => {
    const onChange = vi.fn();
    mockOpenCalendarBasics();

    render(<DatePicker value="" onChange={onChange} label="Date" />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    expect(screen.getByRole("dialog", { name: "Choose date" })).toBeTruthy();
    fireEvent.click(screen.getByRole("gridcell", { name: "2026-07-15" }));
    expect(onChange).toHaveBeenCalledWith("2026-07-15");
  });

  it("parses typed ISO dates on blur", () => {
    const onChange = vi.fn();
    vi.spyOn(eventDates, "localeDateInputPattern").mockReturnValue("dd.mm.yyyy");
    vi.spyOn(eventDates, "parseFlexibleCalendarDate").mockReturnValue("2026-08-20");
    vi.spyOn(eventDates, "formatIsoCalendarDate").mockReturnValue("20 Aug 2026");

    render(<DatePicker value="" onChange={onChange} label="Date" />);
    const input = screen.getByLabelText(/date/i);
    fireEvent.change(input, { target: { value: "2026-08-20" } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledWith("2026-08-20");
  });

  it("clears parent value when typed date is invalid on blur", async () => {
    function Harness() {
      const [value, setValue] = useState("2026-07-02");
      return <DatePicker value={value} onChange={setValue} label="Date" />;
    }
    vi.spyOn(eventDates, "localeDateInputPattern").mockReturnValue("dd.mm.yyyy");
    vi.spyOn(eventDates, "formatIsoCalendarDate").mockReturnValue("2 Jul 2026");
    vi.spyOn(eventDates, "parseFlexibleCalendarDate").mockReturnValue(null);

    render(<Harness />);
    const input = screen.getByLabelText(/date/i);
    fireEvent.change(input, { target: { value: "not-a-date" } });
    await waitFor(() => {
      expect((input as HTMLInputElement).value).toBe("not-a-date");
    });
    fireEvent.blur(input);
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toMatch(/valid date/i);
    });
    expect((input as HTMLInputElement).value).toBe("not-a-date");
  });

  it("keeps invalid typed text and error after blur without clearing the message", async () => {
    function Harness() {
      const [value, setValue] = useState("");
      return <DatePicker value={value} onChange={setValue} label="Date" />;
    }
    vi.spyOn(eventDates, "localeDateInputPattern").mockReturnValue("dd.mm.yyyy");
    vi.spyOn(eventDates, "parseFlexibleCalendarDate").mockReturnValue(null);

    render(<Harness />);
    const input = screen.getByLabelText(/date/i);
    fireEvent.change(input, { target: { value: "3." } });
    await waitFor(() => {
      expect((input as HTMLInputElement).value).toBe("3.");
    });
    fireEvent.blur(input);
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toMatch(/valid date/i);
    });
    expect((input as HTMLInputElement).value).toBe("3.");
  });

  it("does not clear value when Enter is pressed on an unchanged display date", () => {
    const onChange = vi.fn();
    vi.spyOn(eventDates, "localeDateInputPattern").mockReturnValue("dd.mm.yyyy");
    vi.spyOn(eventDates, "formatIsoCalendarDate").mockReturnValue("2 Jul 2026");

    render(<DatePicker value="2026-07-02" onChange={onChange} label="Date" />);
    const input = screen.getByLabelText(/date/i);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps parent value when blurring unchanged localized display text", () => {
    const onChange = vi.fn();
    vi.spyOn(eventDates, "localeDateInputPattern").mockReturnValue("dd.mm.yyyy");
    vi.spyOn(eventDates, "formatIsoCalendarDate").mockReturnValue("2 Jul 2026");
    vi.spyOn(eventDates, "parseFlexibleCalendarDate").mockReturnValue(null);

    render(<DatePicker value="2026-07-02" onChange={onChange} label="Date" />);
    const input = screen.getByLabelText(/date/i);
    fireEvent.change(input, { target: { value: "2 Jul 2026" } });
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("sets today from the footer action", () => {
    const onChange = vi.fn();
    mockOpenCalendarBasics();
    vi.spyOn(eventDates, "formatIsoCalendarDate").mockReturnValue("2 Jul 2026");

    render(<DatePicker value="" onChange={onChange} label="Date" />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(onChange).toHaveBeenCalledWith("2026-07-02");
  });

  it("closes on Escape and returns focus to the input", async () => {
    mockOpenCalendarBasics();

    render(<DatePicker value="" onChange={() => {}} label="Date" />);
    const input = screen.getByLabelText(/date/i);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    const panel = screen.getByRole("dialog", { name: "Choose date" });
    fireEvent.keyDown(panel, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Choose date" })).toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(input);
    });
  });

  it("closes without stealing focus back when the user tabs to a control outside the panel", async () => {
    mockOpenCalendarBasics();

    render(
      <div>
        <DatePicker value="" onChange={() => {}} label="Date" />
        <button type="button">Next field</button>
      </div>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    expect(screen.getByRole("dialog", { name: "Choose date" })).toBeTruthy();

    const nextField = screen.getByRole("button", { name: "Next field" });
    // Real focus transfer (not just a synthetic focusin dispatch) — this is what actually
    // lands `document.activeElement` on the next control, the way a real Tab keypress would.
    // act()-wrapped so the resulting setOpen(false) flushes before the assertions below.
    act(() => nextField.focus());

    expect(screen.queryByRole("dialog", { name: "Choose date" })).toBeNull();
    // Unlike Escape, a Tab-driven close must not pull focus back to the input — that would
    // trap keyboard navigation instead of letting it continue to the next field.
    await waitFor(() => {
      expect(document.activeElement).toBe(nextField);
    });
  });

  it("moves highlight with arrow keys and selects with Enter", () => {
    const onChange = vi.fn();
    mockOpenCalendarBasics();

    render(<DatePicker value="2026-07-02" onChange={onChange} label="Date" />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    const panel = screen.getByRole("dialog", { name: "Choose date" });
    fireEvent.keyDown(panel, { key: "ArrowRight" });
    fireEvent.keyDown(panel, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("2026-07-03");
  });

  it("allows navigating to another month when editing an existing date", () => {
    const onChange = vi.fn();
    mockOpenCalendarBasics();
    vi.spyOn(eventDates, "formatCalendarMonth").mockImplementation((year, month) => `${year}-${month}`);

    render(<DatePicker value="2026-07-15" onChange={onChange} label="Date" />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    expect(screen.getByText("2026-7")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(screen.getByText("2026-8")).toBeTruthy();

    fireEvent.click(screen.getByRole("gridcell", { name: "2026-08-20" }));
    expect(onChange).toHaveBeenCalledWith("2026-08-20");
  });

  it("keeps the year of a date before the year 1000 as written: a day picked in it is written with four digits, and the next month is of that year", () => {
    const onChange = vi.fn();
    mockOpenCalendarBasics();
    vi.spyOn(eventDates, "formatCalendarMonth").mockImplementation((year, month) => `${year}-${month}`);

    render(<DatePicker value="0050-03-15" onChange={onChange} label="Date" />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    expect(screen.getByText("50-3")).toBeTruthy();

    fireEvent.click(screen.getByRole("gridcell", { name: "0050-03-20" }));
    expect(onChange).toHaveBeenLastCalledWith("0050-03-20");

    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(screen.getByText("50-4")).toBeTruthy();
    fireEvent.click(screen.getByRole("gridcell", { name: "0050-04-02" }));
    expect(onChange).toHaveBeenLastCalledWith("0050-04-02");
  });

  it("threads ariaLabel to both the input and the calendar toggle button when there's no visible label", () => {
    vi.spyOn(eventDates, "localeDateInputPattern").mockReturnValue("dd.mm.yyyy");
    render(<DatePicker value="" onChange={() => {}} ariaLabel="From" placeholder="From (dd/mm/yyyy)" />);

    expect(screen.getByLabelText("From")).toBeTruthy();
    expect(screen.getByRole("button", { name: "From: Open calendar" })).toBeTruthy();
  });

  it("right-aligns the calendar panel when the field sits close to the viewport's right edge", async () => {
    mockOpenCalendarBasics();
    mockPlacementLayout({
      rect: { top: 100, bottom: 140, left: 900 },
      panelHeight: 300,
      panelWidth: 296,
      innerWidth: 1024,
      innerHeight: 768,
    });

    render(<DatePicker value="" onChange={() => {}} label="Date" />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));

    const dialog = await screen.findByRole("dialog", { name: "Choose date" });
    expect(dialog.className).toContain("date-picker__panel--right");
  });

  it("does not right-align when there's room to the field's right", async () => {
    mockOpenCalendarBasics();
    mockPlacementLayout({
      rect: { top: 100, bottom: 140, left: 50 },
      panelHeight: 300,
      panelWidth: 296,
      innerWidth: 1024,
      innerHeight: 768,
    });

    render(<DatePicker value="" onChange={() => {}} label="Date" />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));

    const dialog = await screen.findByRole("dialog", { name: "Choose date" });
    expect(dialog.className).not.toContain("date-picker__panel--right");
  });

  it("clamps the calendar panel's height when neither above nor below has room for it", async () => {
    mockOpenCalendarBasics();
    mockPlacementLayout({
      rect: { top: 50, bottom: 90, left: 50 },
      panelHeight: 500,
      panelWidth: 296,
      innerWidth: 1024,
      innerHeight: 200,
    });

    render(<DatePicker value="" onChange={() => {}} label="Date" />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));

    const dialog = await screen.findByRole("dialog", { name: "Choose date" });
    expect(dialog.style.maxHeight).toBe("96px");
    expect(dialog.style.overflowY).toBe("auto");
  });

  it("never raises a calendar above less than 160px of available viewport space", async () => {
    mockOpenCalendarBasics();
    mockPlacementLayout({
      rect: { top: 50, bottom: 60, left: 50 },
      panelHeight: 500,
      panelWidth: 296,
      innerWidth: 1024,
      innerHeight: 120,
    });

    render(<DatePicker value="" onChange={() => {}} label="Date" />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));

    const dialog = await screen.findByRole("dialog", { name: "Choose date" });
    expect(dialog.style.maxHeight).toBe("46px");
    expect(dialog.style.overflowY).toBe("auto");
  });

  it("repositions and clamps for Safari's visual viewport when the keyboard opens", async () => {
    mockOpenCalendarBasics();
    mockPlacementLayout({
      rect: { top: 350, bottom: 390, left: 50 },
      panelHeight: 300,
      panelWidth: 296,
      innerWidth: 1024,
      innerHeight: 768,
    });
    let visualHeight = 768;
    const visualViewport = mockVisualViewport(390, () => visualHeight);

    render(<DatePicker value="" onChange={() => {}} label="Date" />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    const dialog = await screen.findByRole("dialog", { name: "Choose date" });
    expect(dialog.className).not.toContain("date-picker__panel--above");

    visualHeight = 440;
    await act(async () => {
      visualViewport.dispatchEvent(new Event("resize"));
    });
    await waitFor(() => expect(dialog.className).toContain("date-picker__panel--above"));
    expect(dialog.style.maxHeight).toBe("");
  });

  it("keeps the calendar within the panned visual viewport", async () => {
    mockOpenCalendarBasics();
    mockPlacementLayout({
      rect: { top: 500, bottom: 540, left: 50 },
      panelHeight: 300,
      panelWidth: 296,
      innerWidth: 1024,
      innerHeight: 768,
    });
    mockVisualViewport(390, () => 400, () => 300);

    render(<DatePicker value="" onChange={() => {}} label="Date" />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));

    const dialog = await screen.findByRole("dialog", { name: "Choose date" });
    await waitFor(() => expect(dialog.className).toContain("date-picker__panel--above"));
    expect(dialog.style.transform).toBe("translate(50px, 308px)");
    expect(dialog.style.maxHeight).toBe("186px");
  });

  it("does not clamp the panel's height when it fits in the available space", async () => {
    mockOpenCalendarBasics();
    mockPlacementLayout({
      rect: { top: 100, bottom: 140, left: 50 },
      panelHeight: 300,
      panelWidth: 296,
      innerWidth: 1024,
      innerHeight: 768,
    });

    render(<DatePicker value="" onChange={() => {}} label="Date" />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));

    const dialog = await screen.findByRole("dialog", { name: "Choose date" });
    expect(dialog.style.maxHeight).toBe("");
  });

  it("places the panel above the field when there is more room above", async () => {
    mockOpenCalendarBasics();
    mockPlacementLayout({
      rect: { top: 500, bottom: 540, left: 50 },
      panelHeight: 300,
      panelWidth: 296,
      innerWidth: 1024,
      innerHeight: 600,
    });

    render(<DatePicker value="" onChange={() => {}} label="Date" />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));

    const dialog = await screen.findByRole("dialog", { name: "Choose date" });
    expect(dialog.className).toContain("date-picker__panel--above");
  });

  it("closes an open calendar when the toggle is clicked again", async () => {
    mockOpenCalendarBasics();
    mockPlacementLayout({
      rect: { top: 100, bottom: 140, left: 50 },
      panelHeight: 300,
      panelWidth: 296,
      innerWidth: 1024,
      innerHeight: 768,
    });

    render(<DatePicker value="" onChange={() => {}} label="Date" />);
    const toggle = screen.getByRole("button", { name: "Open calendar" });
    fireEvent.click(toggle);
    expect(await screen.findByRole("dialog", { name: "Choose date" })).toBeTruthy();
    fireEvent.click(toggle);
    expect(screen.queryByRole("dialog", { name: "Choose date" })).toBeNull();
  });

  it("clears the value from the calendar footer", async () => {
    mockOpenCalendarBasics();
    mockPlacementLayout({
      rect: { top: 100, bottom: 140, left: 50 },
      panelHeight: 300,
      panelWidth: 296,
      innerWidth: 1024,
      innerHeight: 768,
    });
    const onChange = vi.fn();
    render(<DatePicker value="2026-07-02" onChange={onChange} label="Date" />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    await screen.findByRole("dialog", { name: "Choose date" });
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(onChange).toHaveBeenCalledWith("");
    expect(screen.queryByRole("dialog", { name: "Choose date" })).toBeNull();
  });

  it("closes once an ancestor scroll takes the field off the screen, without refocusing the input", async () => {
    mockOpenCalendarBasics();
    const rect = { top: 100, bottom: 140, left: 50 };
    mockPlacementLayout({
      rect,
      panelHeight: 300,
      panelWidth: 296,
      innerWidth: 1024,
      innerHeight: 768,
    });
    render(<DatePicker value="" onChange={() => {}} label="Date" />);
    const input = screen.getByLabelText("Date") as HTMLInputElement;
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    await screen.findByRole("dialog", { name: "Choose date" });

    const focusSpy = vi.spyOn(input, "focus");
    rect.top = -300;
    rect.bottom = -260;
    const scrollEvent = new Event("scroll", { bubbles: true });
    Object.defineProperty(scrollEvent, "target", { value: document.body });
    act(() => {
      window.dispatchEvent(scrollEvent);
    });
    expect(screen.queryByRole("dialog", { name: "Choose date" })).toBeNull();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(focusSpy).not.toHaveBeenCalled();
  });

  it("navigates to the previous month from the calendar header", async () => {
    mockOpenCalendarBasics();
    vi.spyOn(eventDates, "formatCalendarMonth").mockImplementation((y, m) => `${y}-${m}`);
    mockPlacementLayout({
      rect: { top: 100, bottom: 140, left: 50 },
      panelHeight: 300,
      panelWidth: 296,
      innerWidth: 1024,
      innerHeight: 768,
    });
    render(<DatePicker value="2026-07-15" onChange={() => {}} label="Date" />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    expect(await screen.findByText("2026-7")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    expect(screen.getByText("2026-6")).toBeTruthy();
  });

  it("does nothing when the calendar toggle is clicked while disabled", () => {
    mockOpenCalendarBasics();
    render(<DatePicker value="" onChange={() => {}} label="Date" disabled />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    expect(screen.queryByRole("dialog", { name: "Choose date" })).toBeNull();
  });

  it("opens the calendar with ArrowDown from the text field", async () => {
    mockOpenCalendarBasics();
    mockPlacementLayout({
      rect: { top: 100, bottom: 140, left: 50 },
      panelHeight: 300,
      panelWidth: 296,
      innerWidth: 1024,
      innerHeight: 768,
    });
    render(<DatePicker value="" onChange={() => {}} label="Date" />);
    const input = screen.getByLabelText("Date");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(await screen.findByRole("dialog", { name: "Choose date" })).toBeTruthy();
  });

  it("commits a typed date on Enter and closes the panel", async () => {
    mockOpenCalendarBasics();
    vi.spyOn(eventDates, "parseFlexibleCalendarDate").mockReturnValue("2026-07-09");
    mockPlacementLayout({
      rect: { top: 100, bottom: 140, left: 50 },
      panelHeight: 300,
      panelWidth: 296,
      innerWidth: 1024,
      innerHeight: 768,
    });
    const onChange = vi.fn();
    render(<DatePicker value="" onChange={onChange} label="Date" />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    await screen.findByRole("dialog", { name: "Choose date" });
    const input = screen.getByLabelText("Date");
    fireEvent.change(input, { target: { value: "09.07.2026" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("2026-07-09");
    expect(screen.queryByRole("dialog", { name: "Choose date" })).toBeNull();
  });

  it("highlights a day on mouse enter", async () => {
    mockOpenCalendarBasics();
    mockPlacementLayout({
      rect: { top: 100, bottom: 140, left: 50 },
      panelHeight: 300,
      panelWidth: 296,
      innerWidth: 1024,
      innerHeight: 768,
    });
    render(<DatePicker value="2026-07-02" onChange={() => {}} label="Date" />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    const day = await screen.findByRole("gridcell", { name: "2026-07-10" });
    fireEvent.mouseEnter(day);
    expect(day.className).toContain("date-picker__day--highlighted");
  });

  it("clears the hover highlight when the pointer leaves the grid, falling back to the selected day", async () => {
    mockOpenCalendarBasics();
    mockPlacementLayout({
      rect: { top: 100, bottom: 140, left: 50 },
      panelHeight: 300,
      panelWidth: 296,
      innerWidth: 1024,
      innerHeight: 768,
    });
    render(<DatePicker value="2026-07-02" onChange={() => {}} label="Date" />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    const hovered = await screen.findByRole("gridcell", { name: "2026-07-10" });
    fireEvent.mouseEnter(hovered);
    expect(hovered.className).toContain("date-picker__day--highlighted");

    fireEvent.mouseLeave(hovered.closest('[role="grid"]')!);

    expect(hovered.className).not.toContain("date-picker__day--highlighted");
    const selected = screen.getByRole("gridcell", { name: "2026-07-02" });
    expect(selected.className).toContain("date-picker__day--highlighted");
  });

  it("falls back to today when the pointer leaves the grid with no date selected", async () => {
    mockOpenCalendarBasics();
    mockPlacementLayout({
      rect: { top: 100, bottom: 140, left: 50 },
      panelHeight: 300,
      panelWidth: 296,
      innerWidth: 1024,
      innerHeight: 768,
    });
    render(<DatePicker value="" onChange={() => {}} label="Date" />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    const hovered = await screen.findByRole("gridcell", { name: "2026-07-10" });
    fireEvent.mouseEnter(hovered);

    fireEvent.mouseLeave(hovered.closest('[role="grid"]')!);

    expect(hovered.className).not.toContain("date-picker__day--highlighted");
    const today = screen.getByRole("gridcell", { name: "2026-07-02" });
    expect(today.className).toContain("date-picker__day--highlighted");
  });
});

describe("DatePicker in a dialog", () => {
  function Dialog({ onCancel }: Readonly<{ onCancel: () => void }>) {
    const panelRef = useRef<HTMLDivElement>(null);
    useModalFocusTrap(panelRef, true, onCancel);
    return (
      <div ref={panelRef}>
        <DatePicker value="" onChange={() => {}} label="Arrival" />
      </div>
    );
  }

  it("closes its calendar on Escape and leaves the dialog open, so that what was typed in it is not lost; the next Escape is the dialog's", () => {
    mockOpenCalendarBasics();
    const onCancel = vi.fn();
    render(<Dialog onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    expect(screen.getByRole("dialog", { name: "Choose date" })).toBeTruthy();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Choose date" })).toBeNull();
    expect(onCancel).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
