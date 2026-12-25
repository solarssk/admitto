import { useEffect, useRef, type RefObject } from "react";

/** Why `onOutside` fired — callers that restore focus to their own trigger on close (most
 * of them do) must skip that specifically for `"focus"` and `"scroll"`: `"focus"` means the
 * user already moved focus somewhere else on purpose (e.g. Tab to the next control), and
 * `"scroll"` means an ancestor scroll closed a fixed overlay — restoring focus would scroll
 * the page/modal back to the trigger and undo that scroll. `"pointer"` (or calling the
 * callback directly, e.g. after selecting a value, or Escape) is unaffected. */
export type OutsideInteraction = "pointer" | "focus" | "scroll";

/** True when `target` is inside `container`, or is a `<label for="...">` whose labelled control
 * lives inside `container` (a `showLabel={false}` caller's own external caption for this exact
 * trigger, e.g. AuditLogPanel's "Action" filter). A plain `container.contains()` check treats a
 * mousedown on that label as outside (it's a DOM sibling of the trigger, not a descendant) and
 * closes the panel - but a `<label for>` click also natively re-dispatches a click at its
 * labelled control a moment later, which for an open trigger's own toggle button reopens what
 * this very listener just closed, flickering closed-then-open on every click near the label
 * (PO report). Recognizing the label's target as "inside" skips that close, leaving the single
 * native forwarded click as the only thing toggling the trigger - the same clean open/close a
 * direct click on the trigger itself already gets. */
export function resolvesInsideContainer(target: EventTarget | null, container: HTMLElement | null): boolean {
  if (!container || !(target instanceof Node)) return false;
  if (container.contains(target)) return true;
  // A mousedown on non-focusable content inside the container (e.g. this field's own <label>,
  // which isn't itself focusable) makes the browser fall back to focusing the nearest focusable
  // ancestor - every modal in this app is a native <dialog> (21 call sites), which is itself
  // focusable - firing a focusin whose target is the enclosing <dialog>, an ancestor of this
  // container, rather than a sibling control the user actually chose. That fallback focus is not
  // a real "click away": treating it as outside closed the panel mid-press, and the label's own
  // forwarded click then reopened it on release, flickering closed-then-open on every held click
  // near the label inside a modal (PO report, Attendee/Event edit modals). Scoped to <dialog>
  // specifically, not any ancestor - document.body contains every container on the page, so a
  // blanket ancestor check would silently disable outside-click detection everywhere.
  if (target instanceof HTMLDialogElement && target.contains(container)) return true;
  const forId = target instanceof Element ? target.closest("label")?.htmlFor : undefined;
  const labelled = forId ? document.getElementById(forId) : null;
  return !!labelled && container.contains(labelled);
}

/**
 * Calls onOutside on any pointerdown outside the given container while open, or when
 * focus itself moves outside it (e.g. Tab from this trigger straight to another
 * dropdown's trigger, with no pointerdown in between — two independent dropdowns on the
 * same page would otherwise both stay open at once, since neither ever "clicks away"
 * from the other for a keyboard-only user). `onOutside` also gets what was pressed or focused,
 * for a panel that stays open for one particular place outside it.
 * Was three independent copies of this same pattern (DatePicker,
 * TimezoneSelect, the Revoke menu on Attendee Detail) before being
 * extracted here.
 */
export function useClickOutside(
  containerRef: RefObject<HTMLElement | null>,
  open: boolean,
  onOutside: (reason: OutsideInteraction, target: EventTarget | null) => void,
  additionalInsideRefs: readonly RefObject<HTMLElement | null>[] = [],
): void {
  const onOutsideRef = useRef(onOutside);
  useEffect(() => {
    onOutsideRef.current = onOutside;
  });

  useEffect(() => {
    if (!open) return;
    const onOutsideInteraction = (event: PointerEvent | FocusEvent) => {
      const isInside = [containerRef, ...additionalInsideRefs].some((ref) =>
        resolvesInsideContainer(event.target, ref.current),
      );
      if (!isInside) {
        onOutsideRef.current(event.type === "focusin" ? "focus" : "pointer", event.target);
      }
    };
    document.addEventListener("pointerdown", onOutsideInteraction);
    document.addEventListener("focusin", onOutsideInteraction);
    return () => {
      document.removeEventListener("pointerdown", onOutsideInteraction);
      document.removeEventListener("focusin", onOutsideInteraction);
    };
  }, [open, containerRef, additionalInsideRefs]);
}
