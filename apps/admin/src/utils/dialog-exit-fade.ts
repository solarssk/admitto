/** How long a dialog that has just closed takes to fade away. A little shorter than it takes to come in (150ms): a
 * person who has decided is waiting for the page, not for the dialog. */
const EXIT_MS = 120;

/** Set on the copy, so that removing the copy is not taken for a dialog closing (which would copy it again, for ever). */
const COPY_MARK = "data-dialog-exit-copy";

/** Set on a dialog that fades itself out before it is taken away: a copy of it would fade it a second time. */
const OWN_FADE_MARK = "data-no-exit-fade";

/**
 * Every dialog here is taken out of the page the moment it closes, so CSS has nothing left to animate. This watches for
 * a `<dialog>` that has just been removed and leaves a still copy of it behind for `EXIT_MS`, fading out: the dimmed
 * backdrop and the panel, which also sinks a few pixels. The copy cannot be reached (inert, no ids, no pointer events),
 * so it never takes focus or a click from the page underneath, and it is not announced twice.
 *
 * Skipped where there is nothing to play it with (jsdom has no Web Animations) and under `prefers-reduced-motion`.
 */
export function installDialogExitFade(): () => void {
  // Where each scrolled panel was scrolled to: a copy of a node starts at the top, and a node that is already out of the page has
  // forgotten where it was, so it is kept while it is still in the page.
  const scrolled = new WeakMap<Element, number>();
  const onScroll = (event: Event) => {
    if (event.target instanceof Element) scrolled.set(event.target, event.target.scrollTop);
  };
  document.addEventListener("scroll", onScroll, true);
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.removedNodes) {
        // A dialog is also taken out with the page that holds it (a removal that navigates away while its dialog is
        // still open), and then the record names the page, not the dialog.
        if (!(node instanceof Element)) continue;
        for (const dialog of openDialogsIn(node)) fadeOutCopy(dialog, record.target, scrolled);
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return () => {
    observer.disconnect();
    document.removeEventListener("scroll", onScroll, true);
  };
}

function openDialogsIn(node: Element): HTMLDialogElement[] {
  const open = `dialog[open]:not([${COPY_MARK}])`;
  const found = [...node.querySelectorAll<HTMLDialogElement>(open)];
  // What sits in a dialog that fades itself is part of that fade, so it is left out too.
  const all = (node.matches(open) ? [node as HTMLDialogElement, ...found] : found).filter((dialog) => dialog.closest(`[${OWN_FADE_MARK}]`) === null);
  // A dialog inside another (the question "Discard your changes?" sits in the window it asks about) leaves with it, and the copy of the
  // outer one already holds it: copying both would show it twice, and the page would flash twice.
  return all.filter((dialog) => !all.some((other) => other !== dialog && other.contains(dialog)));
}

function fadeOutCopy(dialog: HTMLDialogElement, parent: Node, scrolled: WeakMap<Element, number>): void {
  if (!(parent instanceof Element) || !parent.isConnected) return;
  if (typeof dialog.animate !== "function") return;
  if (globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

  const copy = dialog.cloneNode(true) as HTMLDialogElement;
  copy.setAttribute(COPY_MARK, "");
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  copy.removeAttribute("id");
  for (const el of copy.querySelectorAll("[id]")) el.removeAttribute("id");
  copy.style.pointerEvents = "none";
  // The entrance animations in loader.css would play again on a node that is newly in the page.
  copy.style.animation = "none";
  for (const el of copy.querySelectorAll<HTMLElement>("*")) el.style.animation = "none";
  parent.append(copy);
  // The copy shows what the person saw: a window that was scrolled down does not jump back to its top as it fades.
  const copied = copy.querySelectorAll("*");
  dialog.querySelectorAll("*").forEach((original, index) => {
    const top = scrolled.get(original);
    // The copy has the same elements in the same order as the dialog it was made from.
    if (top) (copied[index] as Element).scrollTop = top;
  });

  // A window with a question in it fades as one piece. Sinking its panel alone would take the window away before the question, and
  // the two would be seen leaving one after the other.
  const panel = copy.querySelector("dialog") ? undefined : [...copy.children].find((el) => !/backdrop/.test(el.className));
  panel?.animate(
    [
      { opacity: 1, transform: "none" },
      { opacity: 0, transform: "translateY(6px)" },
    ],
    { duration: EXIT_MS, easing: "ease-in", fill: "forwards" },
  );
  const fade = copy.animate([{ opacity: 1 }, { opacity: 0 }], { duration: EXIT_MS, easing: "ease-in", fill: "forwards" });
  const done = () => copy.remove();
  fade.addEventListener("finish", done);
  fade.addEventListener("cancel", done);
}
