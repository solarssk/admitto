// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Reveal } from "../../src/components/Reveal.js";

afterEach(() => {
  cleanup();
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
});

describe("Reveal", () => {
  it("puts the block in and takes it out at once where nothing can play a slide", () => {
    const { rerender } = render(<Reveal open={false}>Options</Reveal>);
    expect(screen.queryByText("Options")).toBeNull();
    rerender(<Reveal open>Options</Reveal>);
    expect(screen.getByText("Options")).toBeTruthy();
    rerender(<Reveal open={false}>Options</Reveal>);
    expect(screen.queryByText("Options")).toBeNull();
  });

  it("keeps showing what the block showed while it closes, and takes it out when the slide is done", () => {
    const runs: { onfinish: (() => void) | null; cancel: () => void }[] = [];
    (HTMLElement.prototype as { animate?: unknown }).animate = vi.fn(() => {
      const run = { onfinish: null, cancel: vi.fn() };
      runs.push(run);
      return run;
    });
    const { rerender } = render(<Reveal open>Old text</Reveal>);
    rerender(<Reveal open={false}>New text</Reveal>);
    expect(screen.getByText("Old text")).toBeTruthy();
    act(() => runs.at(-1)!.onfinish?.());
    expect(screen.queryByText("Old text")).toBeNull();
  });

  it("takes no input from what is left of the block while it closes", () => {
    (HTMLElement.prototype as { animate?: unknown }).animate = vi.fn(() => ({ onfinish: null, cancel: vi.fn() }));
    const { rerender } = render(<Reveal open>Old text</Reveal>);
    expect(screen.getByText("Old text").hasAttribute("inert")).toBe(false);
    rerender(<Reveal open={false}>Old text</Reveal>);
    expect(screen.getByText("Old text").hasAttribute("inert")).toBe(true);
  });

  it("lets go of the slide once a block that came in has finished", () => {
    const run = { onfinish: null as (() => void) | null, cancel: vi.fn() };
    (HTMLElement.prototype as { animate?: unknown }).animate = vi.fn(() => run);
    const { rerender } = render(<Reveal open={false}>Options</Reveal>);
    rerender(<Reveal open>Options</Reveal>);

    act(() => run.onfinish?.());

    expect(run.cancel).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Options")).toBeTruthy();
  });
});
