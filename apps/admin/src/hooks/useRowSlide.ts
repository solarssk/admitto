import { useLayoutEffect, useRef, type RefObject } from "react";

/** How long a row takes to slide to its new place. */
export const SLIDE_MS = 180;

/** Whether the person asked for less movement: nothing slides then. */
export function prefersReducedMotion(): boolean {
  return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

/**
 * Runs one row from where it was to where it is: `distance` is how far above (negative) or below (positive) its new place it
 * started, in px. A slide that is still running is added to, not cut short (`composite: "add"`), so a row that is moved again
 * carries on from where it is on the screen. Skipped where there is nothing to play it with (jsdom has no Web Animations).
 */
export function slideRow(row: HTMLElement, distance: number): void {
  if (typeof row.animate !== "function") return;
  row.animate({ transform: [`translateY(${distance}px)`, "translateY(0)"] }, { duration: SLIDE_MS, easing: "ease-out", composite: "add" });
}

/**
 * Slides the rows of a list to their new places when their order changes, so that a row that is moved does not jump: each row
 * that is now somewhere else starts at the place it had and runs to the place it has. The rows are the elements with a
 * `data-row-id` under `rootRef`, and `order` is their ids as they are drawn, which is how the hook knows that the order
 * changed (a row that is added or deleted slides nothing itself, but the rows under it follow it). The places are read after
 * every render, so a row that grew or shrank meanwhile is not taken for a move later. A row that is moved again while it is still
 * sliding adds its new slide to the one that is running (`composite: "add"`), so it carries on from where it is on the screen
 * instead of jumping to the place it was going to.
 *
 * `skipRef`, when it is raised as the order changes, says that the move was shown already, and is lowered again.
 *
 * Skipped where there is nothing to play it with (jsdom has no Web Animations) and under `prefers-reduced-motion`. The slide itself
 * (`slideRow`) is shared with the Write view of the mail templates, so that a block that is moved there moves the same way.
 */
export function useRowSlide(rootRef: RefObject<HTMLElement | null>, order: readonly string[], skipRef?: RefObject<boolean>): void {
  const orderRef = useRef(order);
  const topsRef = useRef(new Map<HTMLElement, number>());

  // No list of dependencies on purpose: the places are read after every render, not only after a change of order.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const tops = new Map(Array.from(root.querySelectorAll<HTMLElement>("[data-row-id]"), (row) => [row, row.offsetTop]));
    const before = topsRef.current;
    const reordered = orderRef.current.join("\n") !== order.join("\n");
    topsRef.current = tops;
    orderRef.current = order;
    // The order was shown already (a drag that was dropped): the rows are where they were put, there is nothing to slide.
    if (reordered && skipRef?.current) {
      skipRef.current = false;
      return;
    }
    if (!reordered || prefersReducedMotion()) return;
    for (const [row, to] of tops) {
      const from = before.get(row);
      if (from === undefined || from === to) continue;
      slideRow(row, from - to);
    }
  });
}
