import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { siblingBlocks, type FieldTreeRow } from "./fieldTree.js";

/** The classes of the rows while a drag is on: the dragged one, and the ones that make room for it (requirements.css). */
const DRAGGING = "requirements-row--dragging";
const MAKING_ROOM = "requirements-row--making-room";

interface FieldDragOptions {
  /** The card: its rows are the `tr[data-row-id]` in it. */
  readonly rootRef: RefObject<HTMLElement | null>;
  /** The rows as the list draws them, to tell which rows a question takes with what hangs under it. */
  readonly rows: readonly FieldTreeRow[];
  /** The question was dropped at place `to` among those that hang under the same one. */
  readonly onPlace: (fieldId: string, to: number) => void;
}

/**
 * Drag to reorder the questions of the list with a handle (Pointer Events, so a mouse, a finger and a pen go the same way, as
 * in the options editor). A question is dragged with the questions that hang under it, and only among those that hang under the same
 * one: it cannot be dropped under another question, because that would change the condition it is shown for.
 *
 * The rows are moved with a transform while the pointer is down, the others make room for the dragged one, and the order is asked
 * for once, when it is let go. Escape or a cancelled pointer puts everything back. Returns the handler of the handle's `pointerdown`,
 * and a flag that is raised when a drop is about to change the order, so that the slide of the rows (`useRowSlide`) does not play
 * what the drag has already shown.
 */
export function useFieldDrag({ rootRef, rows, onPlace }: FieldDragOptions) {
  const droppedRef = useRef(false);
  // The drop goes through the callback of the latest render, not the one the drag started with: a move made meanwhile (a key on another
  // handle) has changed the order the callback places the question in, and an old one would put that move back.
  const onPlaceRef = useRef(onPlace);
  onPlaceRef.current = onPlace;
  // Puts a drag that is on back as it was: the card can go (Back, a shortcut) while a pointer is held, and a drag that is not ended would leave
  // the text of every later screen unselectable and its Escape listener on the document.
  const cancelRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelRef.current?.(), []);

  function start(event: ReactPointerEvent<HTMLElement>, fieldId: string): void {
    if (event.button !== 0 || event.isPrimary === false) return;
    const root = rootRef.current;
    const layout = siblingBlocks(rows, fieldId);
    if (!root || !layout || layout.blocks.length < 2) return;
    const trs = Array.from(root.querySelectorAll<HTMLElement>("tr[data-row-id]"));
    const { blocks, index } = layout;
    const area = blocks.map(({ start, end }) => {
      const top = trs[start]!.getBoundingClientRect().top;
      const bottom = trs[end - 1]!.getBoundingClientRect().bottom;
      return { top, bottom, height: bottom - top, rows: trs.slice(start, end) };
    });
    const dragged = area[index]!;
    const handle = event.currentTarget;
    const startY = event.clientY;
    const minShift = area[0]!.top - dragged.top;
    const maxShift = area.at(-1)!.bottom - dragged.bottom;
    let target = index;
    const previousSelect = document.body.style.userSelect;
    event.preventDefault();
    handle.setPointerCapture?.(event.pointerId);
    document.body.style.userSelect = "none";
    for (const row of dragged.rows) row.classList.add(DRAGGING);

    const set = (el: HTMLElement, shift: number) => {
      el.style.transform = shift === 0 ? "" : `translateY(${shift}px)`;
    };

    // How far a block moves to make room: up when the dragged one has passed it going down, down when it has passed it going up.
    const roomFor = (place: number) => {
      if (place > index && place <= target) return -dragged.height;
      if (place < index && place >= target) return dragged.height;
      return 0;
    };

    const onMove = (move: PointerEvent) => {
      if (move.pointerId !== event.pointerId) return;
      const shift = Math.min(maxShift, Math.max(minShift, move.clientY - startY));
      for (const row of dragged.rows) set(row, shift);
      // The dragged question passes another when its leading edge passes the middle of that one: the bottom edge going down, the top
      // edge going up. Its own middle would never reach the last place, or the first, when the questions are of one height.
      const topEdge = dragged.top + shift;
      const bottomEdge = topEdge + dragged.height;
      const middle = (block: (typeof area)[number]) => block.top + block.height / 2;
      const passedBelow = area.filter((block, place) => place > index && middle(block) < bottomEdge).length;
      const passedAbove = area.filter((block, place) => place < index && middle(block) > topEdge).length;
      target = index + passedBelow - passedAbove;
      area.forEach((block, place) => {
        if (place === index) return;
        for (const row of block.rows) {
          row.classList.add(MAKING_ROOM);
          set(row, roomFor(place));
        }
      });
    };

    const finish = (drop: boolean) => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onCancel);
      document.removeEventListener("keydown", onKey, true);
      cancelRef.current = null;
      document.body.style.userSelect = previousSelect;
      for (const block of area) {
        for (const row of block.rows) {
          row.classList.remove(DRAGGING, MAKING_ROOM);
          row.style.transform = "";
        }
      }
      if (drop && target !== index) {
        // Lowered again soon, for a drop that changes nothing (a move that is already out) would leave it raised for the next one.
        droppedRef.current = true;
        window.setTimeout(() => {
          droppedRef.current = false;
        }, 200);
        onPlaceRef.current(fieldId, target);
      }
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId === event.pointerId) finish(true);
    };
    const onCancel = (cancel: PointerEvent) => {
      if (cancel.pointerId === event.pointerId) finish(false);
    };
    cancelRef.current = () => finish(false);
    const onKey = (key: KeyboardEvent) => {
      if (key.key === "Escape") {
        key.stopPropagation();
        finish(false);
      }
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onCancel);
    // On the document: a mouse press with preventDefault does not focus the handle, so Escape goes to whatever had the focus before.
    document.addEventListener("keydown", onKey, true);
  }

  return { start, droppedRef };
}
