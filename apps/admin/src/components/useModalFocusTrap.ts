import { useEffect, useRef, type RefObject } from "react";
import { FOCUSABLE_SELECTOR } from "./focusable.js";
import { useFocusRecovery } from "./useFocusRecovery.js";
import { useFocusReturn } from "./useFocusReturn.js";
import { isAnyDropdownMenuOpen } from "./useDropdownMenu.js";

/** The focus traps that are open, in the order they opened. A panel that traps focus and opens over another (a date picker's
 * calendar over a dialog) opens after it, so it is the last one: Escape is its alone, and the dialog under it stays open. */
const openTraps: symbol[] = [];

/** Trap focus inside a modal panel, close on Escape, lock body scroll while open. It also keeps focus in the
 * panel when the control that holds it goes away or is only disabled while it works (`useFocusRecovery`), and
 * gives focus back to the control that opened the panel once the panel has left the page (`useFocusReturn`),
 * so a dialog needs no `.focus()` of its own for that.
 *
 * `focusWhenReady` is for a panel whose real content loads asynchronously after the
 * modal itself mounts (e.g. an always-routed editor showing a spinner first, unlike
 * a conditionally-opened dialog that already has its content at mount) — pass the
 * value that changes once that content exists (e.g. a `view`/`loadState` variable)
 * so initial focus is re-attempted then, instead of finding nothing focusable and
 * never trying again. Most callers don't need this and can omit it. */
export function useModalFocusTrap(
  panelRef: RefObject<HTMLElement | null>,
  open: boolean,
  onCancel: () => void,
  focusWhenReady: unknown = null,
): void {
  const onCancelRef = useRef(onCancel);
  useEffect(() => {
    onCancelRef.current = onCancel;
  });

  useEffect(() => {
    if (!open) return;
    panelRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)?.focus();
  }, [open, panelRef, focusWhenReady]);

  useFocusRecovery(panelRef, open);
  useFocusReturn(panelRef, open);

  useEffect(() => {
    if (!open) return;

    const self = Symbol("focus trap");
    openTraps.push(self);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const panel = panelRef.current;
    const queryFocusables = (): HTMLElement[] =>
      panel ? Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)) : [];

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // A nested SearchableSelect/PhoneCountrySelect panel handles its own Escape on the
        // bubble phase, but this listener runs on the capture phase and would otherwise always
        // win the race, closing the whole modal (or opening its discard-confirmation) instead of
        // just the picker sitting open on top of it (bot review finding, #755). Step aside and
        // let the event continue to that bubble-phase handler when one is open.
        if (isAnyDropdownMenuOpen()) return;
        // A trap that opened after this one is on top of it: Escape is that one's, so this one stays.
        if (openTraps.at(-1) !== self) return;
        event.preventDefault();
        event.stopPropagation();
        onCancelRef.current();
        return;
      }
      if (event.key !== "Tab") return;

      // Re-queried on every Tab press, not snapshotted once at mount: a confirm button
      // that starts disabled (e.g. `ConfirmDialog`'s `disableConfirm`/typed-confirmation)
      // is excluded from `:not([disabled])` at that point, so a stale snapshot would trap
      // keyboard focus between the remaining elements even after the button becomes enabled.
      const focusables = queryFocusables();
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables.at(-1);

      if (event.shiftKey) {
        if (document.activeElement === first) {
          event.preventDefault();
          event.stopPropagation();
          last?.focus();
        }
      } else if (document.activeElement === last) {
        event.preventDefault();
        event.stopPropagation();
        first?.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      openTraps.splice(openTraps.indexOf(self), 1);
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, panelRef]);
}
