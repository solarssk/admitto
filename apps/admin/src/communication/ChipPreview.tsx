import { useLayoutEffect, useRef, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useFloatingPlacement } from "../components/useFloatingPlacement.js";

/** The larger picture of an image chip, drawn in the page body next to the chip while the chip is hovered or focused, and
 * placed by `useFloatingPlacement` like any floating panel (below the chip, above it when there is no room below). It is
 * not a child of the chip: the Insert variable panel scrolls, and a scroll area clips whatever sticks out of it, so the
 * picture of a chip in the first row (a search leaves one there, right under the search box) was cut off at the top of the
 * panel. `onClose` is called when the list scrolls and moves the chip out from under the picture. */
export function ChipPreview({
  anchorRef,
  src,
  onClose,
}: Readonly<{ anchorRef: RefObject<HTMLElement | null>; src: string; onClose: () => void }>) {
  const previewRef = useRef<HTMLSpanElement>(null);
  // Where the chip stood when the picture opened. Focusing a chip scrolls it into view before the picture opens, and the
  // scroll event that follows arrives after: only a scroll that moves the chip closes the picture, not that one.
  const openedAt = useRef<DOMRect | null>(null);
  useLayoutEffect(() => {
    openedAt.current = anchorRef.current!.getBoundingClientRect();
  }, [anchorRef]);

  const { panelStyle } = useFloatingPlacement({
    open: true,
    anchorRef,
    panelRef: previewRef,
    onScrollClose: () => {
      const now = anchorRef.current!.getBoundingClientRect();
      if (now.top !== openedAt.current!.top || now.left !== openedAt.current!.left) onClose();
    },
    followOnScroll: false,
    gap: 6,
  });

  return createPortal(
    <span ref={previewRef} className="communication-chip-preview" style={panelStyle} aria-hidden="true">
      <img src={src} alt="" width={100} height={100} />
    </span>,
    document.body,
  );
}
