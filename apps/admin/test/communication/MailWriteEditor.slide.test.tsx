// @vitest-environment jsdom
import type { Editor } from "@tiptap/core";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { parseMailMjml } from "../../src/communication/mailDoc.js";
import { MailWriteEditor } from "../../src/communication/write/MailWriteEditor.js";
import { BLOCK_SLIDE } from "../../src/communication/write/mailWriteCommands.js";
import { stubProseMirrorLayout } from "../registration/proseMirrorJsdom.js";
import { DIVIDER, IMAGE_ATTRS, SMALL_ATTRS, TITLE_ATTRS, buttonBlock, frame, imageBlock, textBlock } from "./mailFixtures.js";

// Six blocks: a title, a text, a button, an image, a divider and a small text.
const MIXED = frame(
  [textBlock("Welcome", TITLE_ATTRS), textBlock("Your ticket is ready."), buttonBlock("View ticket"), imageBlock(IMAGE_ATTRS), DIVIDER, textBlock("See you soon", SMALL_ATTRS)].join("\n"),
);

const animate = vi.fn();
const originalOffsetTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop");
/** How high a block is: jsdom has no layout, so the blocks stack by this, in the order they are drawn, with the row that adds one below them. */
const BLOCK_HEIGHT = 100;

beforeAll(() => {
  stubProseMirrorLayout();
});

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, writable: true, value: animate });
  Object.defineProperty(HTMLElement.prototype, "offsetTop", {
    configurable: true,
    get(this: HTMLElement) {
      if (this.classList.contains("mail-write__add")) return document.querySelectorAll(".ProseMirror > .react-renderer").length * BLOCK_HEIGHT;
      const column = this.parentElement;
      return column?.classList.contains("ProseMirror") ? [...column.children].indexOf(this) * BLOCK_HEIGHT : 0;
    },
  });
});

afterEach(() => {
  cleanup();
  animate.mockReset();
  vi.unstubAllGlobals();
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
  if (originalOffsetTop) Object.defineProperty(HTMLElement.prototype, "offsetTop", originalOffsetTop);
});

async function renderWrite(mjml: string) {
  const parsed = parseMailMjml(mjml);
  if (!parsed.ok) throw new Error(parsed.reason);
  const view = render(
    <MailWriteEditor
      body={mjml}
      doc={parsed.doc}
      onChange={vi.fn()}
      readOnly={false}
      ariaLabel="Mail body"
      imagePlaceholders={["qr_image_url", "logo_url"]}
      imagePreviews={{}}
      barEnd={<button type="button">Insert variable</button>}
      onWork={vi.fn()}
    />,
  );
  await act(async () => {
    await Promise.resolve();
  });
  // The first drawing of the blocks is not a move.
  animate.mockClear();
  return view;
}

const tiptap = () => (screen.getByRole("textbox", { name: "Mail body" }) as HTMLElement & { editor: Editor }).editor;

const blocks = () => [...document.querySelectorAll<HTMLElement>(".ProseMirror > .react-renderer")];
/** The new places are read in the next frame (see useBlockSlide), so a test that looks at the slides waits for it. */
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const press = (block: HTMLElement, name: string) =>
  act(async () => {
    fireEvent.click(within(block).getByRole("button", { name }));
    await nextFrame();
  });
const pressTile = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
    await nextFrame();
  });

/** What each slide or fade started from, by the element it was played on: a block by its place in the column, the row that adds one by "add". */
const played = () =>
  animate.mock.calls.map(([frames], call) => {
    const element = animate.mock.contexts[call] as HTMLElement;
    const kind = element.classList.contains("mail-write__add") ? "add" : `block ${blocks().indexOf(element)}`;
    const keyframes = frames as { transform?: string[]; opacity?: number[] };
    return `${kind}: ${keyframes.transform?.[0] ?? `opacity ${keyframes.opacity?.join("→")}`}`;
  });

describe("MailWriteEditor: the blocks slide to their new places", () => {
  it("slides the block that is moved down, and the one it changed places with, from where each stood, the way the registration fields slide", async () => {
    await renderWrite(MIXED);

    await press(blocks()[0] as HTMLElement, "Move down");

    expect(played().sort()).toEqual(["block 0: translateY(100px)", "block 1: translateY(-100px)"]);
    for (const [, options] of animate.mock.calls) expect(options).toEqual({ duration: 180, easing: "ease-out", composite: "add" });
  });

  it("slides the block that is moved up, and the one it changed places with", async () => {
    await renderWrite(MIXED);

    await press(blocks()[3] as HTMLElement, "Move up");

    expect(played().sort()).toEqual(["block 2: translateY(100px)", "block 3: translateY(-100px)"]);
  });

  it("slides the blocks under a block that is taken out, and the row that adds one, up into the room it leaves", async () => {
    await renderWrite(MIXED);

    await press(blocks()[1] as HTMLElement, "Delete block");

    expect(played().sort()).toEqual(["add: translateY(100px)", "block 1: translateY(100px)", "block 2: translateY(100px)", "block 3: translateY(100px)", "block 4: translateY(100px)"]);
  });

  it("fades in a block that is added, and slides the row that adds one down", async () => {
    await renderWrite(MIXED);

    await pressTile("Divider");

    expect(played().sort()).toEqual(["add: translateY(-100px)", "block 6: opacity 0→1"]);
    expect(animate).toHaveBeenCalledWith({ opacity: [0, 1] }, { duration: 180, easing: "ease-out" });
  });

  it("still slides when the editor makes a transaction of its own before the frame that shows the move (it takes the focus a frame after a button was pressed)", async () => {
    await renderWrite(MIXED);

    await act(async () => {
      fireEvent.click(within(blocks()[0] as HTMLElement).getByRole("button", { name: "Move down" }));
      tiptap().view.dispatch(tiptap().state.tr.setMeta("focus", true));
      await nextFrame();
    });

    expect(played().sort()).toEqual(["block 0: translateY(100px)", "block 1: translateY(-100px)"]);
  });

  it("plays nothing when the editor is gone before the frame that shows the move", async () => {
    const view = await renderWrite(MIXED);

    await act(async () => {
      fireEvent.click(within(blocks()[0] as HTMLElement).getByRole("button", { name: "Move down" }));
      view.unmount();
      await nextFrame();
    });

    expect(animate).not.toHaveBeenCalled();
  });

  it("slides nothing for what is typed, or for a block that is changed", async () => {
    await renderWrite(MIXED);

    act(() => {
      tiptap().commands.insertContentAt(2, "Dear ");
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Title" }));
    });

    expect(animate).not.toHaveBeenCalled();
  });

  it("slides nothing for a person who asked for less motion", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" }));
    await renderWrite(MIXED);

    await press(blocks()[0] as HTMLElement, "Move down");
    await pressTile("Divider");

    expect(animate).not.toHaveBeenCalled();
  });

  it("plays nothing, and does not fail, when the row that adds a block is not shown", async () => {
    const { rerender } = await renderWrite(MIXED);
    const parsed = parseMailMjml(MIXED);
    if (!parsed.ok) throw new Error(parsed.reason);
    rerender(
      <MailWriteEditor body={MIXED} doc={parsed.doc} onChange={vi.fn()} readOnly ariaLabel="Mail body" imagePlaceholders={[]} imagePreviews={{}} barEnd={null} onWork={vi.fn()} />,
    );
    expect(document.querySelector(".mail-write__add")).toBeNull();

    await act(async () => {
      tiptap().view.dispatch(tiptap().state.tr.setMeta(BLOCK_SLIDE, true));
      await nextFrame();
    });

    expect(animate).not.toHaveBeenCalled();
  });

  it("does not fail where the browser cannot animate", async () => {
    delete (HTMLElement.prototype as { animate?: unknown }).animate;
    await renderWrite(MIXED);

    await press(blocks()[0] as HTMLElement, "Move down");
    await pressTile("Divider");

    expect(blocks()).toHaveLength(7);
  });
});
