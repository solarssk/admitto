// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveToggleButton } from "../../src/components/LiveToggleButton.js";

describe("LiveToggleButton", () => {
  afterEach(cleanup);

  it("shows a breathing antenna and says what a press does while the list is live", () => {
    const onToggle = vi.fn();
    render(<LiveToggleButton live onToggle={onToggle} />);
    const button = screen.getByRole("button", { name: "Live" });
    expect(button.querySelector(".live-toggle__pulse")).not.toBeNull();
    expect(button.getAttribute("title")).toBe("Live: the list updates by itself. Press to pause.");
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("shows a still pause icon while paused, and keeps only the icon on a phone when asked to", () => {
    render(<LiveToggleButton live={false} onToggle={() => undefined} compactOnPhone />);
    const button = screen.getByRole("button", { name: "Paused" });
    expect(button.querySelector(".live-toggle__pulse")).toBeNull();
    expect(button.querySelector(".ti-player-pause")).not.toBeNull();
    expect(button.classList.contains("live-toggle--compact")).toBe(true);
    expect(button.getAttribute("title")).toBe("Paused. Press to update the list by itself.");
  });
});
