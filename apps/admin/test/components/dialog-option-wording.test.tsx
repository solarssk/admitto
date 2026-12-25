// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GuestNoticeOption } from "../../src/attendees/GuestNoticeOption.js";

afterEach(cleanup);

/** The words of a label that carry meaning: four letters or more, said in the singular, so "guests" is "guest". */
function wordsOf(text: string): string[] {
  return (text.toLowerCase().match(/[a-z]{4,}/g) ?? []).map((word) => word.replace(/s$/, ""));
}

/**
 * The line under a choice in a dialog is its description: it says what the label does not, and repeats nothing of the label (a title that is
 * said again in other words tells the reader nothing), and it has no "Off: ... On: ..." in it, because the tick shows which it is.
 * The reject dialog of the requests pins its own line, word for word, in RegistrationRequestsTab.decisions.test.tsx.
 */
describe("the description under a choice in a dialog", () => {
  it.each([
    { many: false, label: "Tell the guest by email" },
    { many: true, label: "Tell the guests by email" },
  ])("repeats no word of the label '$label'", ({ many, label }) => {
    render(<GuestNoticeOption many={many} checked={false} disabled={false} onChange={vi.fn()} />);

    const box = screen.getByRole("checkbox", { name: label });
    const description = document.getElementById(box.getAttribute("aria-describedby")!)!.textContent!;
    expect(description.length).toBeGreaterThan(0);
    const repeated = wordsOf(description).filter((word) => wordsOf(label).includes(word));
    expect(repeated, `"${description}" repeats ${repeated.join(", ")}`).toEqual([]);
    expect(description).not.toMatch(/\b(off|on)\s*:/i);
  });
});
