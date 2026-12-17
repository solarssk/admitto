import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import "./reveal.css";

/** How long a block takes to open or close. */
const REVEAL_MS = 180;

/**
 * Opens and closes a block of a form with a slide, instead of putting it in or taking it out at once (an answer type that brings its
 * own boxes, for one). While it closes, the block still shows what it showed, so the children are kept as they were when `open` was last true.
 * Skipped where there is nothing to play it with (jsdom has no Web Animations) and under `prefers-reduced-motion`: then the block is simply in or out.
 */
export function Reveal({ open, children }: Readonly<{ open: boolean; children: ReactNode }>) {
  const ref = useRef<HTMLDivElement>(null);
  const animation = useRef<Animation | null>(null);
  const kept = useRef(children);
  const first = useRef(true);
  const [mounted, setMounted] = useState(open);
  if (open) {
    kept.current = children;
    if (!mounted) setMounted(true);
  }

  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const el = ref.current;
    animation.current?.cancel();
    animation.current = null;
    const still = !el || typeof el.animate !== "function" || globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (still) {
      if (!open) setMounted(false);
      return;
    }
    const full = el.scrollHeight;
    el.style.overflow = "hidden";
    const run = el.animate(
      { height: open ? ["0px", `${full}px`] : [`${full}px`, "0px"], opacity: open ? [0, 1] : [1, 0] },
      // The end state is held until the block is out: without it the block would be back at full size for one frame before React took it away.
      { duration: REVEAL_MS, easing: "ease-out", fill: "forwards" },
    );
    animation.current = run;
    run.onfinish = () => {
      el.style.overflow = "";
      animation.current = null;
      if (open) run.cancel();
      else setMounted(false);
    };
  }, [open]);

  if (!mounted) return null;
  return <div ref={ref} data-reveal="" inert={!open}>{open ? children : kept.current}</div>;
}
