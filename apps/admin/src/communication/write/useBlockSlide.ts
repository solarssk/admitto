import { useEffect, type RefObject } from "react";
import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { prefersReducedMotion, SLIDE_MS, slideRow } from "../../hooks/useRowSlide.js";
import { BLOCK_SLIDE } from "./mailWriteCommands.js";

/** Where something stood in the column: what it is (a block's node, which is the same object while the block is only moved), its element and its layout top. */
interface Place {
  key: object;
  element: HTMLElement;
  top: number;
}

/** The blocks of the template in order, then the row that adds a block, which stands where the blocks end. */
function placesOf(editor: Editor, root: HTMLElement | null): Place[] {
  const places: Place[] = [];
  editor.state.doc.forEach((node, offset) => {
    // A block is always drawn as an element of its own.
    const element = editor.view.nodeDOM(offset) as HTMLElement;
    places.push({ key: node, element, top: element.offsetTop });
  });
  const add = root?.querySelector<HTMLElement>(".mail-write__add");
  if (add) places.push({ key: add, element: add, top: add.offsetTop });
  return places;
}

/** What was there before slides to its place now, and what was not there before fades in. */
function slide(before: readonly Place[], after: readonly Place[]): void {
  const left = [...before];
  for (const place of after) {
    const index = left.findIndex((old) => old.key === place.key);
    if (index < 0) {
      if (typeof place.element.animate === "function") place.element.animate({ opacity: [0, 1] }, { duration: SLIDE_MS, easing: "ease-out" });
      continue;
    }
    const [old] = left.splice(index, 1) as [Place];
    // Layout tops are whole pixels: a block that did not move can differ by one.
    if (Math.abs(old.top - place.top) > 1) slideRow(place.element, old.top - place.top);
  }
}

/**
 * Slides the blocks of the Write view to their new places when one is moved, added or taken out with the buttons made for it (a
 * transaction with the `BLOCK_SLIDE` meta), the way the rows of the registration fields slide: the places are measured before
 * the editor draws the change and after, and each block plays the way from the one to the other. The new places are read in the
 * frame that shows them, just before it is painted: the editor changes its document at once, but React draws the views of the
 * blocks a moment later, and read before that the places would be those of blocks without their frames.
 */
export function useBlockSlide(editor: Editor, rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    let before: Place[] | null = null;
    const frames = new Set<number>();
    const remember = ({ transaction }: { transaction: Transaction }) => {
      before = transaction.getMeta(BLOCK_SLIDE) === true && !prefersReducedMotion() ? placesOf(editor, rootRef.current) : null;
    };
    // The slide is kept apart from what the editor does in the meantime: it takes the focus a frame after a button was pressed.
    const play = () => {
      if (before === null) return;
      const from = before;
      before = null;
      const frame = requestAnimationFrame(() => {
        frames.delete(frame);
        slide(from, placesOf(editor, rootRef.current));
      });
      frames.add(frame);
    };
    editor.on("beforeTransaction", remember);
    editor.on("transaction", play);
    return () => {
      for (const frame of frames) cancelAnimationFrame(frame);
      editor.off("beforeTransaction", remember);
      editor.off("transaction", play);
    };
  }, [editor, rootRef]);
}
