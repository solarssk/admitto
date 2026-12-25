// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GuestNoticeOption } from "../../src/attendees/GuestNoticeOption.js";

afterEach(cleanup);

describe("GuestNoticeOption", () => {
  it("names one guest, and says what the message says", () => {
    render(<GuestNoticeOption many={false} checked={false} disabled={false} onChange={vi.fn()} />);

    expect((screen.getByRole("checkbox", { name: "Tell the guest by email" }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText("The message says the ticket was cancelled.")).toBeTruthy();
  });

  it("names the guests of a selection", () => {
    render(<GuestNoticeOption many checked disabled={false} onChange={vi.fn()} />);

    expect((screen.getByRole("checkbox", { name: "Tell the guests by email" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText("The message says the ticket was cancelled.")).toBeTruthy();
  });

  it("reports the new value when it is clicked, and cannot be clicked while a request runs", () => {
    const onChange = vi.fn();
    const { rerender } = render(<GuestNoticeOption many={false} checked={false} disabled={false} onChange={onChange} />);

    fireEvent.click(screen.getByRole("checkbox", { name: "Tell the guest by email" }));
    expect(onChange).toHaveBeenCalledWith(true);

    rerender(<GuestNoticeOption many={false} checked disabled onChange={onChange} />);
    expect((screen.getByRole("checkbox", { name: "Tell the guest by email" }) as HTMLInputElement).disabled).toBe(true);
  });
});
