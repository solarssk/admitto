// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveIndicator, LiveToggleButton } from "../../src/components/LiveToggleButton.js";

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

  it("shows a still pause icon while paused", () => {
    render(<LiveToggleButton live={false} onToggle={() => undefined} />);
    const button = screen.getByRole("button", { name: "Paused" });
    expect(button.querySelector(".live-toggle__pulse")).toBeNull();
    expect(button.querySelector(".ti-player-pause")).not.toBeNull();
    expect(button.getAttribute("title")).toBe("Paused. Press to update the list by itself.");
  });

  it("has an indicator for a view that cannot be paused: the same breathing antenna, a chip that is not a button", () => {
    render(<LiveIndicator />);
    const chip = screen.getByRole("status", { name: "Live" });
    expect(chip.querySelector(".ti-broadcast.live-toggle__pulse")).not.toBeNull();
    expect(chip.className).toContain("live-indicator");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
