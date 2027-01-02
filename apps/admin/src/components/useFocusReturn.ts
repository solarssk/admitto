import { useEffect, useInsertionEffect, useRef, type RefObject } from "react";

/** The control that opened the panel, and the panel as it was last seen on the page. */
type Held = { opener: HTMLElement | null; panel: HTMLElement | null };

/** The control that holds the keyboard focus, or null when focus is on the page itself (`<body>`). */
function controlHoldingFocus(): HTMLElement | null {
  const active = document.activeElement;
  return active instanceof HTMLElement && active !== document.body ? active : null;
}

/**
 * The panel has left the page: the opener gets focus, unless focus went somewhere on purpose (it is not on `<body>`) or the opener is gone
 * too. This waits for the end of the effects of the commit that closed the panel: a page that hands focus on when an action is done
 * (`useFocusHandover`) does it in them, and only moves focus that has fallen to `<body>`, so it must go first.
 */
function giveBack(held: Held): void {
  const { opener } = held;
  held.opener = null;
  held.panel = null;
  queueMicrotask(() => {
    if (document.activeElement && document.activeElement !== document.body) return;
    // Without scrolling, as `useDropdownMenu` does: a panel that closed on a scroll must not undo that scroll.
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  });
}

/**
 * Gives the keyboard focus back to the control that opened a modal panel once the panel has left the page. A browser drops focus on
 * `<body>` when the control that holds it is removed, and the next Tab would start from the top of the page.
 * - The opener is what held focus when the panel came up. It is read in an insertion effect, which runs while React applies the
 *   commit, before anything in it can move focus: `autoFocus` on a control of the panel, a field that an effect of the dialog focuses
 *   (the day of the date picker), or the focus into the first control in `useModalFocusTrap`.
 * - The panel being gone from the page is what says that the modal closed, not `open` turning off: the trap is also suspended while a
 *   confirmation stands over the panel, and then nothing is given back. The confirmation can close the dialog too, with `open` still
 *   off, so the panel is looked at after every render of the dialog, and once more when the dialog goes away with its host.
 * - Focus that is not on `<body>` by then was moved on purpose (the scan field of check-in, the next request of a queue, the date
 *   picker's text field): it stays. An opener that is no longer on the page is not given focus.
 */
export function useFocusReturn(panelRef: RefObject<HTMLElement | null>, open: boolean): void {
  const heldRef = useRef<Held>({ opener: null, panel: null });

  useInsertionEffect(() => {
    // A panel that is on the page already is one whose trap resumes after a confirmation stood over it: it keeps its opener.
    if (open && !panelRef.current?.isConnected) heldRef.current.opener = controlHoldingFocus();
  }, [open, panelRef]);

  useEffect(() => {
    const held = heldRef.current;
    const now = panelRef.current;
    if (now?.isConnected) held.panel = now;
    else if (held.panel) giveBack(held);
  });

  // The host goes away with its panel, and no render follows that could see it.
  useEffect(() => {
    const held = heldRef.current;
    return () => {
      if (held.panel && !held.panel.isConnected) giveBack(held);
    };
  }, []);
}
