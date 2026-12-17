// @vitest-environment jsdom
import type { Editor } from "@tiptap/core";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Slice } from "@tiptap/pm/model";
import { mailTextKind, parseMailMjml } from "../../src/communication/mailDoc.js";
import { MailWriteEditor, type MailWriteHandle } from "../../src/communication/write/MailWriteEditor.js";
import { imageSourceLabel } from "../../src/communication/write/mailWriteNodes.js";
import { stubProseMirrorLayout } from "../registration/proseMirrorJsdom.js";
import { openBlockSettings } from "./mailWriteHelpers.js";
import { BUTTON_ATTRS, DIVIDER, IMAGE_ATTRS, SMALL_ATTRS, TITLE_ATTRS, buttonBlock, frame, imageBlock, textBlock } from "./mailFixtures.js";

beforeAll(() => {
  stubProseMirrorLayout();
});

afterEach(cleanup);

const GREETING = frame(textBlock("Hello {{first_name}}, welcome."));
const MIXED = frame(
  [
    textBlock("Welcome", TITLE_ATTRS),
    textBlock("Your ticket is ready."),
    buttonBlock("View ticket"),
    imageBlock(IMAGE_ATTRS),
    DIVIDER,
    textBlock("See you soon", SMALL_ATTRS),
  ].join("\n"),
);

interface Options {
  readOnly?: boolean;
  imagePlaceholders?: readonly string[];
  imagePreviews?: Readonly<Record<string, string>>;
}

function propsFor(mjml: string, options: Options = {}) {
  const parsed = parseMailMjml(mjml);
  if (!parsed.ok) throw new Error(`Write refused: ${parsed.reason}`);
  return {
    body: mjml,
    doc: parsed.doc,
    onChange: vi.fn(),
    readOnly: options.readOnly ?? false,
    ariaLabel: "Mail body",
    imagePlaceholders: options.imagePlaceholders ?? ["qr_image_url", "logo_url"],
    imagePreviews: options.imagePreviews ?? { logo_url: "/logo.png" },
    barEnd: <button type="button">Insert variable</button>,
    onWork: vi.fn(),
  };
}

/** Renders the editor and waits for the views of its blocks, which Tiptap puts into the page a moment after it has made the editor. */
async function renderWrite(mjml: string, options: Options = {}) {
  const props = propsFor(mjml, options);
  const handle = createRef<MailWriteHandle>();
  const view = render(<MailWriteEditor ref={handle} {...props} />);
  await act(async () => {
    await Promise.resolve();
  });
  return { ...props, handle, view };
}

/** The Tiptap editor behind the writing surface (Tiptap keeps it on the element). */
function tiptap(): Editor {
  return (screen.getByRole("textbox", { name: "Mail body" }) as HTMLElement & { editor: Editor }).editor;
}

const lastMjml = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.calls.at(-1)?.[0] as string;

/** What each block of a template is: a text block by its kind (title, text or small), the others by their type. */
function kindsOf(mjml: string): string[] {
  const parsed = parseMailMjml(mjml);
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.doc.content.map((block) => (block.type === "mailText" ? mailTextKind(block.attrs.mj) : block.type));
}

/** How each text block of a template is aligned, read back by the model (so the order of the attributes in the MJML does not matter). */
function alignments(mjml: string): (string | undefined)[] {
  const parsed = parseMailMjml(mjml);
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.doc.content.flatMap((block) => (block.type === "mailText" ? [block.attrs.mj["align"]] : []));
}
const button = (name: string) => screen.getByRole("button", { name });

/** Puts the caret at the end of the text that is in the `index`th block, as a person who clicked there would. */
function caretAtEndOf(index: number) {
  const editor = tiptap();
  let at = 0;
  editor.state.doc.forEach((block, offset, i) => {
    if (i === index) at = offset + block.nodeSize - 2;
  });
  act(() => {
    editor.commands.setTextSelection(at);
  });
}

/** Gives the editor the focus the way a click in it does (jsdom does not make an editable element focusable by itself). */
function focusEditor() {
  const box = screen.getByRole("textbox", { name: "Mail body" });
  box.setAttribute("tabindex", "0");
  act(() => box.focus());
}

/** Selects the text from the start of the `first`th block to the end of the `last`th, as dragging over them does. */
function selectAcross(first: number, last: number) {
  const editor = tiptap();
  let from = 0;
  let to = 0;
  editor.state.doc.forEach((block, offset, i) => {
    if (i === first) from = offset + 2;
    if (i === last) to = offset + block.nodeSize - 2;
  });
  act(() => {
    editor.commands.setTextSelection({ from, to });
  });
}

/** Selects the `index`th block as a whole (a field block, as a click on its picture does). */
function selectBlock(index: number) {
  const editor = tiptap();
  let at = 0;
  editor.state.doc.forEach((_block, offset, i) => {
    if (i === index) at = offset;
  });
  act(() => {
    editor.commands.setNodeSelection(at);
  });
}

/** What the person types: the characters go through the editor's own text input, where its input rules are. */
function typeText(text: string) {
  const { view } = tiptap();
  for (const character of text) {
    const { from, to } = view.state.selection;
    const handled = view.someProp("handleTextInput", (handle) => handle(view, from, to, character));
    if (!handled) act(() => view.dispatch(view.state.tr.insertText(character, from, to)));
  }
}

/** Sends a key to the editor the way the browser does; tells whether one of its key handlers took it. */
function pressKey(key: string, modifiers: Partial<KeyboardEventInit> = {}) {
  const { view } = tiptap();
  const event = new KeyboardEvent("keydown", { key, cancelable: true, ...modifiers });
  let handled = false;
  act(() => {
    handled = view.someProp("handleKeyDown", (handle) => handle(view, event)) === true;
  });
  return handled;
}

describe("MailWriteEditor: the surface", () => {
  it("is a multi-line textbox named by its label, showing the blocks of the template", async () => {
    await renderWrite(GREETING);

    const box = screen.getByRole("textbox", { name: "Mail body" });
    expect(box.getAttribute("aria-multiline")).toBe("true");
    expect(box.getAttribute("aria-readonly")).toBeNull();
    expect(box.textContent).toContain("Hello ");
    expect(within(box).getByText("first_name")).toBeTruthy();
  });

  it("writes nothing back until the person changes something", async () => {
    const { onChange } = await renderWrite(GREETING);

    expect(onChange).not.toHaveBeenCalled();
  });

  it("writes the MJML back after a change, in the standard frame", async () => {
    const { onChange } = await renderWrite(GREETING);

    act(() => {
      tiptap().commands.insertContentAt(2, "Dear ");
    });

    expect(lastMjml(onChange)).toBe(frame(textBlock("Dear Hello {{first_name}}, welcome.")));
  });

  it("shows the kind of each text block", async () => {
    await renderWrite(MIXED);

    const texts = [...document.querySelectorAll(".mail-text")].map((element) => element.className);
    expect(texts).toEqual([
      "mail-text mail-text--title mail-text--centre",
      "mail-text mail-text--text",
      "mail-text mail-text--small mail-text--centre",
    ]);
  });

  it("is read-only for an archived event: no way to change a block, move one or add one", async () => {
    const { onChange } = await renderWrite(MIXED, { readOnly: true });

    const box = screen.getByRole("textbox", { name: "Mail body" });
    expect(box.getAttribute("aria-readonly")).toBe("true");
    expect(box.getAttribute("contenteditable")).toBe("false");
    expect(document.querySelector(".mail-block__head")).toBeNull();
    expect(screen.queryByRole("button", { name: "Text" })).toBeNull();
    for (const name of ["Undo", "Title", "Bold", "Link", "Bulleted list", "Add button", "Add image", "Add divider"]) {
      expect((button(name) as HTMLButtonElement).disabled).toBe(true);
    }
    // The gear is in the head, which a read-only template does not have: there is no way into the fields of a block.
    expect(screen.queryByRole("button", { name: /settings$/ })).toBeNull();
    expect(document.querySelectorAll(".mail-block input, .mail-block select")).toHaveLength(0);
    // Turning it read-only reports no change (the page would take the template for edited).
    expect(onChange).not.toHaveBeenCalled();
  });

  it("takes the editing back when it stops being read-only", async () => {
    const props = propsFor(GREETING, { readOnly: true });
    const view = render(<MailWriteEditor {...props} />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole("textbox", { name: "Mail body" }).getAttribute("contenteditable")).toBe("false");

    view.rerender(<MailWriteEditor {...props} readOnly={false} />);

    expect(screen.getByRole("textbox", { name: "Mail body" }).getAttribute("contenteditable")).toBe("true");
    expect(props.onChange).not.toHaveBeenCalled();
  });

  it("tells the page that the person is working in the body when its toolbar or its text gets the focus, but not for the button at its end", async () => {
    const { onWork } = await renderWrite(GREETING);

    fireEvent.focus(button("Insert variable"));
    expect(onWork).not.toHaveBeenCalled();

    fireEvent.focus(button("Bold"));
    expect(onWork).toHaveBeenCalledTimes(1);

    fireEvent.focus(screen.getByRole("textbox", { name: "Mail body" }));
    expect(onWork).toHaveBeenCalledTimes(2);
  });
});

describe("MailWriteEditor: the bar", () => {
  // jsdom does no layout: that the bar is one row, and what it does when the row is full, is pinned in test/styles/mail-write-css.test.ts
  // and was measured in Chrome. What can be checked here is what the bar is made of.
  const bar = () => document.querySelector(".mail-write__bar") as HTMLElement;

  it("is made of five groups of buttons with a rule between each two, and the end of the bar after them as an item of its own", async () => {
    await renderWrite(GREETING);

    const parts = [...bar().children].map((part) => {
      if (part.matches("fieldset.mail-write__group")) return `group: ${part.getAttribute("aria-label")}`;
      if (part.matches(".rt-toolbar__rule")) return "rule";
      return part.className;
    });
    expect(parts).toEqual([
      "group: History",
      "rule",
      "group: Text type",
      "rule",
      "group: Text style",
      "rule",
      "group: Paragraph",
      "rule",
      "group: Add a block",
      "mail-write__end",
    ]);
    expect(within(bar().querySelector(".mail-write__end") as HTMLElement).getByRole("button", { name: "Insert variable" })).toBeTruthy();
  });

  it("has every button of the toolbar at the small size, the height of the Insert variable button and of the switch in the card header", async () => {
    await renderWrite(GREETING);

    const buttons = [...bar().querySelectorAll<HTMLElement>("button.rt-toolbar__button")];
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Undo",
      "Redo",
      "Title",
      "Small text",
      "Bold",
      "Italic",
      "Link",
      "Bulleted list",
      "Centre",
      "Add button",
      "Add image",
      "Add divider",
    ]);
    for (const b of buttons) expect(b.className, b.getAttribute("aria-label") ?? "").toContain("at-iconbtn--sm");
  });
});

describe("MailWriteEditor: the blocks", () => {
  it("edits a button's label and address in the settings behind its gear", async () => {
    const { onChange } = await renderWrite(MIXED);

    const fields = await openBlockSettings("button");
    // The view of the block is drawn a moment after the editor changed its node, so the change is awaited.
    await act(async () => {
      fireEvent.change(fields.getByLabelText("Label"), { target: { value: "Open it" } });
    });
    expect(lastMjml(onChange)).toContain(buttonBlock("Open it"));

    await act(async () => {
      fireEvent.change(fields.getByLabelText("Link"), { target: { value: "{{ticket_url}}" } });
    });
    expect(lastMjml(onChange)).toContain(buttonBlock("Open it", BUTTON_ATTRS.replace("https://example.com", "{{ticket_url}}")));
    // The face of the button follows its colours, and says what it says.
    const face = document.querySelector<HTMLElement>(".mail-button__face");
    expect(face?.textContent).toBe("Open it");
    expect(face?.style.backgroundColor).toBe("rgb(32, 107, 196)");
  });

  it("shows the picture an image variable stands for, and names the picture, not the variable, when there is none", async () => {
    await renderWrite(frame([imageBlock(IMAGE_ATTRS), imageBlock(IMAGE_ATTRS.replace("{{logo_url}}", "{{qr_image_url}}"))].join("\n")));

    const pictures = document.querySelectorAll<HTMLImageElement>(".mail-image__picture");
    expect(pictures).toHaveLength(1);
    expect(pictures[0]?.getAttribute("src")).toBe("/logo.png");
    expect(document.querySelector(".mail-image__empty")?.textContent).toContain("Ticket QR code");
    expect(document.querySelector(".mail-image__empty")?.textContent).not.toContain("qr_image_url");
  });

  it("shows an image of this site, and only names one from elsewhere (the admin loads nothing from another site)", async () => {
    await renderWrite(frame([imageBlock(IMAGE_ATTRS.replace("{{logo_url}}", "/assets/apple-wallet-badge.png")), imageBlock(IMAGE_ATTRS.replace("{{logo_url}}", "https://cdn.example.com/a.png")), imageBlock(IMAGE_ATTRS.replace("src=\"{{logo_url}}\"", 'src=""'))].join("\n")));

    expect(document.querySelector(".mail-image__picture")?.getAttribute("src")).toBe("/assets/apple-wallet-badge.png");
    const captions = [...document.querySelectorAll(".mail-image__empty")].map((element) => element.textContent?.trim());
    expect(captions).toEqual(["https://cdn.example.com/a.png", "No picture"]);
  });

  // Each of these starts with a slash, and the browser takes each to another host (it reads a backslash as a slash and drops a tab).
  it.each([
    ["a protocol-relative address", "//tracker.example.net/p.png"],
    ["a backslash for the second slash", "/\\tracker.example.net/p.png"],
    ["a tab between the slashes", "/\t/tracker.example.net/p.png"],
    ["an address that does not parse", "//"],
  ])("does not load an image from another host: %s", async (_case, src) => {
    await renderWrite(frame(imageBlock(IMAGE_ATTRS.replace("{{logo_url}}", src))));

    expect(document.querySelectorAll("img")).toHaveLength(0);
    expect(document.querySelector(".mail-image__empty")?.textContent).toContain(src);
  });

  it("changes the picture of an image block by its name, and describes it", async () => {
    const { onChange } = await renderWrite(frame(imageBlock(IMAGE_ATTRS)));

    const settings = await openBlockSettings("image");
    // The choices carry the names a person knows, not the variables behind them.
    fireEvent.click(settings.getByRole("button", { name: "Picture, Logo" }));
    expect(settings.getAllByRole("button").map((button) => button.getAttribute("aria-label")).filter((name) => name === "Ticket QR code" || name === "Logo")).toEqual(["Ticket QR code", "Logo"]);
    fireEvent.click(settings.getByRole("button", { name: "Ticket QR code" }));
    expect(lastMjml(onChange)).toContain(imageBlock(IMAGE_ATTRS.replace("{{logo_url}}", "{{qr_image_url}}")));

    fireEvent.change(settings.getByLabelText("Picture description"), { target: { value: "Our logo" } });
    expect(lastMjml(onChange)).toContain('alt="Our logo"');
  });

  it("keeps a picture that is none of the image variables as a choice of its own, so that it is not lost", async () => {
    await renderWrite(frame(imageBlock(IMAGE_ATTRS.replace("{{logo_url}}", "https://cdn.example.com/a.png"))));

    const settings = await openBlockSettings("image");
    expect(settings.getByRole("button", { name: "Picture, https://cdn.example.com/a.png" })).toBeTruthy();
    fireEvent.click(settings.getByRole("button", { name: /^Picture,/ }));
    expect(settings.getAllByRole("button").some((button) => button.getAttribute("aria-label") === "Ticket QR code")).toBe(true);
  });

  it("names an empty picture No picture", async () => {
    await renderWrite(frame(imageBlock(IMAGE_ATTRS.replace('src="{{logo_url}}"', 'src=""'))));

    expect((await openBlockSettings("image")).getByRole("button", { name: "Picture, none selected" })).toBeTruthy();
  });

  it("marks the block whose settings are open as the selected one, and keeps it marked while they are", async () => {
    await renderWrite(MIXED);
    const block = document.querySelector(".mail-block--button");
    expect(block?.classList.contains("is-selected")).toBe(false);
    expect(block?.classList.contains("has-settings")).toBe(false);

    await openBlockSettings("button");

    expect(block?.classList.contains("is-selected")).toBe(true);
    expect(block?.classList.contains("has-settings")).toBe(true);
  });

  it("shows the fields of a block only in the window of its gear, which opens and closes with it and with Escape", async () => {
    await renderWrite(MIXED);
    const block = document.querySelector<HTMLElement>(".mail-block--button") as HTMLElement;
    const gear = within(block).getByRole("button", { name: "Button settings" });
    // The block is a picture of the mail: it holds no field of its own.
    expect(block.querySelectorAll("input, select")).toHaveLength(0);
    expect(gear.getAttribute("aria-expanded")).toBe("false");

    await act(async () => {
      fireEvent.click(gear);
    });
    expect(gear.getAttribute("aria-expanded")).toBe("true");
    expect(within(block).getByRole("group", { name: "Button settings" }).querySelectorAll("input")).toHaveLength(2);

    await act(async () => {
      fireEvent.click(gear);
    });
    expect(block.querySelector(".mail-block__panel")).toBeNull();

    await act(async () => {
      fireEvent.click(gear);
    });
    await act(async () => {
      fireEvent.keyDown(document, { key: "Escape" });
    });
    expect(block.querySelector(".mail-block__panel")).toBeNull();
    expect(document.activeElement).toBe(gear);
  });

  it("gives the gear to the blocks that have settings, and not to a text or a divider", async () => {
    await renderWrite(MIXED);

    const gears = (kind: string) => within(document.querySelector<HTMLElement>(`.mail-block--${kind}`) as HTMLElement).queryAllByRole("button", { name: /settings$/ });
    expect(gears("button")).toHaveLength(1);
    expect(gears("image")).toHaveLength(1);
    expect(gears("text")).toHaveLength(0);
    expect(gears("divider")).toHaveLength(0);
  });

  it("keeps the settings open for a press on the Insert variable button, which fills a field of them, and closes them for a press elsewhere", async () => {
    await renderWrite(MIXED);
    await openBlockSettings("button");

    await act(async () => {
      fireEvent.pointerDown(screen.getByRole("button", { name: "Insert variable" }));
      fireEvent.focusIn(screen.getByRole("button", { name: "Insert variable" }));
    });
    expect(document.querySelector(".mail-block__panel")).not.toBeNull();

    await act(async () => {
      fireEvent.pointerDown(document.body);
    });
    expect(document.querySelector(".mail-block__panel")).toBeNull();
  });

  it("closes the settings of a block when the person goes to a button in the head of the block", async () => {
    await renderWrite(MIXED);
    await openBlockSettings("button");

    await act(async () => {
      fireEvent.pointerDown(within(document.querySelector<HTMLElement>(".mail-block--button") as HTMLElement).getByRole("button", { name: "Move up" }));
    });

    expect(document.querySelector(".mail-block__panel")).toBeNull();
  });

  it("draws a divider in its colour", async () => {
    await renderWrite(MIXED);

    expect(document.querySelector<HTMLElement>(".mail-divider")?.style.borderColor).toBe("rgb(229, 231, 235)");
  });
});

describe("MailWriteEditor: the toolbar", () => {
  it("makes a text a title, and a title a text again", async () => {
    const { onChange } = await renderWrite(frame(textBlock("Hello")));
    caretAtEndOf(0);

    fireEvent.click(button("Title"));
    expect(lastMjml(onChange)).toBe(frame(textBlock("Hello", TITLE_ATTRS)));
    expect(button("Title").getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(button("Title"));
    expect(lastMjml(onChange)).toBe(frame(textBlock("Hello")));
    expect(button("Title").getAttribute("aria-pressed")).toBe("false");
  });

  it("makes a text a small text, and a title a small text at once", async () => {
    const { onChange } = await renderWrite(frame(textBlock("Hello", TITLE_ATTRS)));
    caretAtEndOf(0);

    fireEvent.click(button("Small text"));

    expect(lastMjml(onChange)).toBe(frame(textBlock("Hello", SMALL_ATTRS)));
    expect(button("Small text").getAttribute("aria-pressed")).toBe("true");
  });

  it("makes every text block a selection reaches a title, and puts them all back to a text once they all are titles", async () => {
    const { onChange } = await renderWrite(frame([textBlock("One"), textBlock("Two", TITLE_ATTRS)].join("\n")));
    selectAcross(0, 1);
    expect(button("Title").getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(button("Title"));
    expect(lastMjml(onChange)).toBe(frame([textBlock("One", TITLE_ATTRS), textBlock("Two", TITLE_ATTRS)].join("\n")));
    expect(button("Title").getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(button("Title"));
    expect(lastMjml(onChange)).toBe(frame([textBlock("One"), textBlock("Two")].join("\n")));
  });

  it("centres every text block a selection reaches when not all of them are centred, and leaves the other blocks as they are", async () => {
    const { onChange } = await renderWrite(MIXED);
    selectAcross(0, 5);
    expect(button("Centre").getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(button("Centre"));

    const out = lastMjml(onChange);
    expect(alignments(out)).toEqual(["center", "center", "center"]);
    expect(out).toContain(buttonBlock("View ticket"));
    expect(out).toContain(DIVIDER);
    expect(button("Centre").getAttribute("aria-pressed")).toBe("true");
  });

  it("puts every text block a selection reaches back to the left once they all are centred", async () => {
    const { onChange } = await renderWrite(frame([textBlock("One", TITLE_ATTRS), textBlock("Two", TITLE_ATTRS)].join("\n")));
    selectAcross(0, 1);
    expect(button("Centre").getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(button("Centre"));

    expect(alignments(lastMjml(onChange))).toEqual([undefined, undefined]);
  });

  it("centres a text, and puts it back to the left", async () => {
    const { onChange } = await renderWrite(frame(textBlock("Hello")));
    caretAtEndOf(0);

    fireEvent.click(button("Centre"));
    expect(lastMjml(onChange)).toBe(frame(textBlock("Hello", 'padding-bottom="16px" align="center"')));
    expect(button("Centre").getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(button("Centre"));
    expect(lastMjml(onChange)).toBe(frame(textBlock("Hello")));
  });

  it("does nothing to a block that is not a text, and keeps the text buttons off there", async () => {
    const { onChange } = await renderWrite(MIXED);
    selectBlock(2);

    for (const name of ["Title", "Small text", "Bold", "Italic", "Link", "Bulleted list", "Centre"]) {
      expect((button(name) as HTMLButtonElement).disabled).toBe(true);
    }
    expect(onChange).not.toHaveBeenCalled();
  });

  it("makes words bold and italic, with the buttons and with Ctrl+I", async () => {
    const { onChange } = await renderWrite(frame(textBlock("Hello")));
    const editor = tiptap();
    act(() => {
      editor.commands.setTextSelection({ from: 2, to: 7 });
    });

    fireEvent.click(button("Bold"));
    expect(lastMjml(onChange)).toBe(frame(textBlock("<strong>Hello</strong>")));
    expect(button("Bold").getAttribute("aria-pressed")).toBe("true");

    expect(pressKey("i", { ctrlKey: true })).toBe(true);
    expect(lastMjml(onChange)).toBe(frame(textBlock("<strong><em>Hello</em></strong>")));

    fireEvent.click(button("Italic"));
    expect(lastMjml(onChange)).toBe(frame(textBlock("<strong>Hello</strong>")));
  });

  it("turns lines into a bulleted list and back", async () => {
    const { onChange } = await renderWrite(frame(textBlock("Bring this")));
    caretAtEndOf(0);

    fireEvent.click(button("Bulleted list"));
    expect(lastMjml(onChange)).toBe(frame(textBlock("<ul><li>Bring this</li></ul>")));
    expect(button("Bulleted list").getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(button("Bulleted list"));
    expect(lastMjml(onChange)).toBe(frame(textBlock("Bring this")));
  });

  it("keeps the bulleted list off while the selection reaches more than one text block, and says why", async () => {
    const { onChange } = await renderWrite(frame([textBlock("One"), textBlock("Two")].join("\n")));
    selectAcross(0, 1);

    const list = button("Bulleted list") as HTMLButtonElement;
    expect(list.disabled).toBe(true);
    fireEvent.mouseEnter(list.closest(".at-tooltip-trigger") as HTMLElement);
    expect(screen.getByRole("tooltip").textContent).toBe("Bulleted list: select one text block");
    fireEvent.click(list);
    expect(onChange).not.toHaveBeenCalled();
    // What a click does to each block of a selection stays on: only a list cannot be made across blocks.
    expect((button("Title") as HTMLButtonElement).disabled).toBe(false);

    caretAtEndOf(1);
    expect((button("Bulleted list") as HTMLButtonElement).disabled).toBe(false);
  });

  it("keeps the bulleted list on while the selection runs from a line of a text into its list, which is still one block", async () => {
    await renderWrite(frame(textBlock("Bring:<ul><li>Your ticket</li><li>An ID</li></ul>")));
    selectAcross(0, 0);

    expect((button("Bulleted list") as HTMLButtonElement).disabled).toBe(false);
  });

  it("keeps the bulleted list off when everything is selected, a block that is not a text included", async () => {
    await renderWrite(frame([textBlock("One"), buttonBlock("Go")].join("\n")));
    act(() => {
      tiptap().commands.selectAll();
    });

    expect((button("Bulleted list") as HTMLButtonElement).disabled).toBe(true);
    expect((button("Title") as HTMLButtonElement).disabled).toBe(false);
  });

  it("gives no reason for the bulleted list where no text is selected, nor where the editor is read-only", async () => {
    await renderWrite(MIXED);
    selectBlock(2);
    const list = button("Bulleted list") as HTMLButtonElement;
    fireEvent.mouseEnter(list.closest(".at-tooltip-trigger") as HTMLElement);
    expect(screen.getByRole("tooltip").textContent).toBe("Bulleted list");
    cleanup();

    await renderWrite(frame([textBlock("One"), textBlock("Two")].join("\n")), { readOnly: true });
    selectAcross(0, 1);
    fireEvent.mouseEnter(button("Bulleted list").closest(".at-tooltip-trigger") as HTMLElement);
    expect(screen.getByRole("tooltip").textContent).toBe("Bulleted list");
  });

  it("undoes and redoes, and has the buttons off while there is nothing to undo or redo", async () => {
    const { onChange } = await renderWrite(frame(textBlock("Hello")));
    expect((button("Undo") as HTMLButtonElement).disabled).toBe(true);
    expect((button("Redo") as HTMLButtonElement).disabled).toBe(true);
    caretAtEndOf(0);
    fireEvent.click(button("Title"));
    expect((button("Undo") as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(button("Undo"));
    expect(lastMjml(onChange)).toBe(frame(textBlock("Hello")));
    expect((button("Redo") as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(button("Redo"));
    expect(lastMjml(onChange)).toBe(frame(textBlock("Hello", TITLE_ATTRS)));
  });
});

describe("MailWriteEditor: the link", () => {
  async function withWordsSelected() {
    const rendered = await renderWrite(frame(textBlock("Read the terms")));
    act(() => {
      tiptap().commands.setTextSelection({ from: 11, to: 16 });
    });
    return rendered;
  }

  it("links the selected words, giving an address without a scheme the one it needs", async () => {
    const { onChange } = await withWordsSelected();

    fireEvent.click(button("Link"));
    fireEvent.change(screen.getByLabelText("Link address"), { target: { value: "example.com/terms" } });
    fireEvent.click(button("Apply"));

    expect(lastMjml(onChange)).toBe(frame(textBlock('Read the <a href="https://example.com/terms">terms</a>')));
    expect(screen.queryByLabelText("Link address")).toBeNull();
  });

  it("takes a variable as the address, and an email address as a mailto link", async () => {
    const { onChange } = await withWordsSelected();

    fireEvent.click(button("Link"));
    fireEvent.change(screen.getByLabelText("Link address"), { target: { value: "{{ticket_url}}" } });
    fireEvent.click(button("Apply"));
    expect(lastMjml(onChange)).toContain('<a href="{{ticket_url}}">terms</a>');

    act(() => {
      tiptap().commands.setTextSelection({ from: 11, to: 16 });
    });
    fireEvent.click(button("Link"));
    fireEvent.change(screen.getByLabelText("Link address"), { target: { value: "help@example.com" } });
    fireEvent.click(button("Apply"));
    expect(lastMjml(onChange)).toContain('<a href="mailto:help@example.com">terms</a>');
  });

  it("puts a variable into the address of the link, and leaves the selected words alone", async () => {
    const { onChange, handle } = await withWordsSelected();
    fireEvent.click(button("Link"));
    const address = screen.getByLabelText("Link address") as HTMLInputElement;
    await act(async () => {
      fireEvent.focus(address);
    });

    await act(async () => {
      handle.current?.insertVariable("ticket_url", "{{ticket_url}}");
    });

    expect(address.value).toBe("{{ticket_url}}");
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(button("Apply"));
    expect(lastMjml(onChange)).toBe(frame(textBlock('Read the <a href="{{ticket_url}}">terms</a>')));
  });

  it("tells the page that the person is working in the body when they go into the address", async () => {
    const { onWork } = await withWordsSelected();
    fireEvent.click(button("Link"));
    const address = screen.getByLabelText("Link address");
    onWork.mockClear();

    await act(async () => {
      fireEvent.focus(address);
    });

    expect(onWork).toHaveBeenCalledTimes(1);
  });

  it("keeps filling the address while a button of the form has the focus", async () => {
    const { onChange, handle } = await withWordsSelected();
    fireEvent.click(button("Link"));
    const address = screen.getByLabelText("Link address") as HTMLInputElement;
    await act(async () => {
      fireEvent.focus(address);
    });
    await act(async () => {
      fireEvent.focus(button("Apply"));
    });

    await act(async () => {
      handle.current?.insertVariable("ticket_url", "{{ticket_url}}");
    });

    expect(address.value).toBe("{{ticket_url}}");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("puts a variable into the text again once the person has gone back to it from the address", async () => {
    const { onChange, handle } = await withWordsSelected();
    fireEvent.click(button("Link"));
    const address = screen.getByLabelText("Link address") as HTMLInputElement;
    await act(async () => {
      fireEvent.focus(address);
    });
    focusEditor();

    act(() => handle.current?.insertVariable("first_name", "{{first_name}}"));

    expect(address.value).toBe("");
    expect(lastMjml(onChange)).toBe(frame(textBlock("Read the {{first_name}}")));
  });

  it("puts a variable into the text once the form of the link is closed", async () => {
    const { onChange, handle } = await withWordsSelected();
    fireEvent.click(button("Link"));
    await act(async () => {
      fireEvent.focus(screen.getByLabelText("Link address"));
    });
    fireEvent.click(button("Cancel"));
    expect(screen.queryByLabelText("Link address")).toBeNull();

    act(() => handle.current?.insertVariable("first_name", "{{first_name}}"));

    expect(lastMjml(onChange)).toBe(frame(textBlock("Read the {{first_name}}")));
  });

  it("slides the form of the link in and out, and keeps it on the page, out of reach, while it goes", async () => {
    const runs: { onfinish: (() => void) | null; cancel: () => void }[] = [];
    (HTMLElement.prototype as { animate?: unknown }).animate = vi.fn(() => {
      const run = { onfinish: null, cancel: vi.fn() };
      runs.push(run);
      return run;
    });
    try {
      await withWordsSelected();
      fireEvent.click(button("Link"));
      const address = screen.getByLabelText("Link address");
      expect(address.closest("[data-reveal]")).not.toBeNull();

      fireEvent.click(button("Cancel"));
      expect(screen.getByLabelText("Link address")).toBe(address);
      expect(address.closest("[data-reveal]")?.hasAttribute("inert")).toBe(true);
      act(() => runs.at(-1)?.onfinish?.());
      expect(screen.queryByLabelText("Link address")).toBeNull();
    } finally {
      delete (HTMLElement.prototype as { animate?: unknown }).animate;
    }
  });

  it("refuses an address a mail may not link to, and says what it may link to", async () => {
    const { onChange } = await withWordsSelected();

    fireEvent.click(button("Link"));
    fireEvent.change(screen.getByLabelText("Link address"), { target: { value: "javascript:alert(1)" } });
    fireEvent.click(button("Apply"));

    expect(screen.getByRole("alert").textContent).toContain("Use an https://, mailto: or tel: address, or a variable such as {{ticket_url}}.");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("takes a link off again, and closes the form without a change on Cancel", async () => {
    const { onChange } = await renderWrite(frame(textBlock('Read the <a href="https://example.com/terms">terms</a>')));
    act(() => {
      tiptap().commands.setTextSelection({ from: 12, to: 14 });
    });
    expect(button("Link").getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(button("Link"));
    expect((screen.getByLabelText("Link address") as HTMLInputElement).value).toBe("https://example.com/terms");
    fireEvent.click(button("Cancel"));
    expect(screen.queryByLabelText("Link address")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(button("Link"));
    fireEvent.click(button("Remove link"));
    expect(lastMjml(onChange)).toBe(frame(textBlock("Read the terms")));
  });

  it("does not link when no words are selected", async () => {
    const { onChange } = await renderWrite(frame(textBlock("Read the terms")));
    caretAtEndOf(0);

    fireEvent.click(button("Link"));
    fireEvent.change(screen.getByLabelText("Link address"), { target: { value: "example.com" } });
    fireEvent.click(button("Apply"));

    expect(screen.getByRole("alert").textContent).toContain("Select the words you want to turn into a link first.");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("closes the link form with the Link button", async () => {
    await withWordsSelected();
    fireEvent.click(button("Link"));
    expect(screen.getByLabelText("Link address")).toBeTruthy();

    fireEvent.click(button("Link"));

    expect(screen.queryByLabelText("Link address")).toBeNull();
  });

  it("has no link form while the editor is read-only", async () => {
    const { view, handle, ...props } = await withWordsSelected();
    fireEvent.click(button("Link"));
    expect(screen.getByLabelText("Link address")).toBeTruthy();

    view.rerender(<MailWriteEditor ref={handle} {...props} readOnly />);

    expect(screen.queryByLabelText("Link address")).toBeNull();
  });

  it("keeps the form open for a key that is neither Enter nor Escape", async () => {
    await withWordsSelected();
    fireEvent.click(button("Link"));

    fireEvent.keyDown(screen.getByLabelText("Link address"), { key: "a" });

    expect(screen.getByLabelText("Link address")).toBeTruthy();
  });
});

describe("MailWriteEditor: adding, moving and removing blocks", () => {
  const WALLET = '<mj-image href="{{apple_wallet_url}}" src="/assets/apple-wallet-badge.png" alt="Add to Apple Wallet" width="180px" />';

  it("adds a block of each kind with the toolbar, at the end when the person is not working in the editor", async () => {
    const { onChange } = await renderWrite(GREETING);

    fireEvent.click(button("Add button"));
    expect(lastMjml(onChange)).toBe(frame([textBlock("Hello {{first_name}}, welcome."), buttonBlock("Button")].join("\n")));

    fireEvent.click(button("Add image"));
    fireEvent.click(button("Add divider"));

    expect(lastMjml(onChange)).toBe(frame([textBlock("Hello {{first_name}}, welcome."), buttonBlock("Button"), imageBlock(IMAGE_ATTRS), DIVIDER].join("\n")));
  });

  it("adds a block with the row under the text: a text, a button, an image and a divider", async () => {
    const { onChange } = await renderWrite(GREETING);
    const row = document.querySelector<HTMLElement>(".mail-write__add") as HTMLElement;

    for (const name of ["Text", "Button", "Image", "Divider"]) fireEvent.click(within(row).getByRole("button", { name }));

    const kinds = parseMailMjml(lastMjml(onChange));
    expect(kinds.ok && kinds.doc.content.map((block) => block.type)).toEqual(["mailText", "mailText", "mailButton", "mailImage", "mailDivider"]);
  });

  it("offers the blocks to add as tiles, each with the icon of its kind, under a label that says what they are for", async () => {
    await renderWrite(GREETING);
    const row = document.querySelector<HTMLElement>(".mail-write__add") as HTMLElement;

    expect(within(row).getByText("Add a block")).toBeTruthy();
    const tiles = [...row.querySelectorAll<HTMLElement>(".mail-write__add-tile")];
    expect(tiles.map((tile) => tile.textContent)).toEqual(["Text", "Button", "Image", "Divider"]);
    expect(tiles.map((tile) => tile.querySelector("i")?.className)).toEqual(["ti ti-align-left", "ti ti-click", "ti ti-photo", "ti ti-separator-horizontal"]);
  });

  it("adds a block after the block the person is working in, when the editor has the focus", async () => {
    const { onChange } = await renderWrite(MIXED);
    focusEditor();
    caretAtEndOf(1);

    fireEvent.click(button("Add divider"));

    const kinds = parseMailMjml(lastMjml(onChange));
    expect(kinds.ok && kinds.doc.content.map((block) => block.type)).toEqual(["mailText", "mailText", "mailDivider", "mailButton", "mailImage", "mailDivider", "mailText"]);
  });

  it("adds a block after the block that is selected, when the editor has the focus", async () => {
    const { onChange } = await renderWrite(MIXED);
    focusEditor();
    selectBlock(2);

    fireEvent.click(button("Add image"));

    const kinds = parseMailMjml(lastMjml(onChange));
    expect(kinds.ok && kinds.doc.content.map((block) => block.type)).toEqual(["mailText", "mailText", "mailButton", "mailImage", "mailImage", "mailDivider", "mailText"]);
  });

  it("moves a block down and up with the buttons of its frame, and has no move for the first block up nor for the last one down", async () => {
    const { onChange } = await renderWrite(frame([textBlock("One"), textBlock("Two"), textBlock("Three")].join("\n")));
    const frames = () => [...document.querySelectorAll<HTMLElement>(".mail-block")];

    // A block that moves is drawn again a moment later, so what is clicked next is looked up after the move has settled.
    const click = async (index: number, name: string) => {
      await act(async () => {
        fireEvent.click(within(frames()[index] as HTMLElement).getByRole("button", { name }));
      });
    };

    await click(0, "Move up");
    await click(2, "Move down");
    expect(onChange).not.toHaveBeenCalled();

    await click(0, "Move down");
    expect(lastMjml(onChange)).toBe(frame([textBlock("Two"), textBlock("One"), textBlock("Three")].join("\n")));

    await click(2, "Move up");
    expect(lastMjml(onChange)).toBe(frame([textBlock("Two"), textBlock("Three"), textBlock("One")].join("\n")));
  });

  it("takes a block out with the button of its frame, and keeps one empty text when the last block is taken out", async () => {
    const { onChange } = await renderWrite(frame([textBlock("One"), textBlock("Two")].join("\n")));
    const frames = () => [...document.querySelectorAll<HTMLElement>(".mail-block")];

    await act(async () => {
      fireEvent.click(within(frames()[0] as HTMLElement).getByRole("button", { name: "Delete block" }));
    });
    expect(lastMjml(onChange)).toBe(frame(textBlock("Two")));

    await act(async () => {
      fireEvent.click(within(frames()[0] as HTMLElement).getByRole("button", { name: "Delete block" }));
    });
    const rest = parseMailMjml(lastMjml(onChange));
    expect(rest.ok && rest.doc.content).toHaveLength(1);
    expect(rest.ok && rest.doc.content[0]?.type).toBe("mailText");
  });

  it("puts a variable into the text at the caret", async () => {
    const { onChange, handle } = await renderWrite(frame(textBlock("Hello")));
    caretAtEndOf(0);

    act(() => handle.current?.insertVariable("first_name", "{{first_name}}"));

    expect(lastMjml(onChange)).toBe(frame(textBlock("Hello{{first_name}}")));
  });

  it("puts a variable at the end of the last text when the selection is not in a text", async () => {
    const { onChange, handle } = await renderWrite(MIXED);
    selectBlock(3);

    act(() => handle.current?.insertVariable("event_name", "{{event_name}}"));

    expect(lastMjml(onChange)).toContain(textBlock("See you soon{{event_name}}", SMALL_ATTRS));
  });

  it("puts a variable into a text of its own when the template has no text", async () => {
    const { onChange, handle } = await renderWrite(frame(imageBlock(IMAGE_ATTRS)));

    act(() => handle.current?.insertVariable("event_name", "{{event_name}}"));

    expect(lastMjml(onChange)).toBe(frame([imageBlock(IMAGE_ATTRS), textBlock("{{event_name}}")].join("\n")));
  });

  it("makes an image variable an image block and a wallet variable the badge, not text", async () => {
    const { onChange, handle } = await renderWrite(frame(textBlock("Hello")));

    act(() => handle.current?.insertVariable("qr_image_url", '<mj-image src="{{qr_image_url}}" alt="" width="200px" />'));
    expect(lastMjml(onChange)).toContain('<mj-image src="{{qr_image_url}}" alt="" width="200px" />');

    act(() => handle.current?.insertVariable("apple_wallet_url", WALLET));
    expect(lastMjml(onChange)).toContain(WALLET);
  });

  it("puts an image variable after the block the caret was left in when the focus has moved out, as it does into the Insert variable search", async () => {
    const { onChange, handle } = await renderWrite(frame([textBlock("One"), textBlock("Two")].join("\n")));
    caretAtEndOf(0);
    // The button of the menu stands outside the editor and takes the focus into its own search box.
    const outside = document.createElement("input");
    document.body.append(outside);
    outside.focus();

    act(() => handle.current?.insertVariable("qr_image_url", '<mj-image src="{{qr_image_url}}" alt="" width="200px" />'));

    expect(lastMjml(onChange)).toBe(frame([textBlock("One"), imageBlock('src="{{qr_image_url}}" alt="" width="200px"'), textBlock("Two")].join("\n")));
    outside.remove();
  });

  it("puts the bare token into the text for markup it cannot show as a block", async () => {
    const { onChange, handle } = await renderWrite(frame(textBlock("Hello")));
    caretAtEndOf(0);

    act(() => handle.current?.insertVariable("odd_url", "<mj-spacer />"));

    expect(lastMjml(onChange)).toBe(frame(textBlock("Hello{{odd_url}}")));
  });

  it("puts a variable into the field of a block that the person was typing in, at its caret", async () => {
    const { onChange, handle } = await renderWrite(MIXED);
    const label = (await openBlockSettings("button")).getByLabelText("Label") as HTMLInputElement;
    await act(async () => {
      fireEvent.focus(label);
    });
    label.setSelectionRange(5, 5);

    await act(async () => {
      handle.current?.insertVariable("event_name", "{{event_name}}");
    });

    expect(lastMjml(onChange)).toContain(buttonBlock("View {{event_name}}ticket"));
  });

  it("puts a variable into the text, at the caret, once the field the person was in is gone", async () => {
    const { onChange, handle } = await renderWrite(MIXED);
    const label = (await openBlockSettings("button")).getByLabelText("Label") as HTMLInputElement;
    await act(async () => {
      fireEvent.focus(label);
    });
    await act(async () => {
      fireEvent.click(within(document.querySelector<HTMLElement>(".mail-block--button") as HTMLElement).getByRole("button", { name: "Delete block" }));
    });

    act(() => handle.current?.insertVariable("event_name", "{{event_name}}"));

    expect(lastMjml(onChange)).toContain(textBlock("Your ticket is ready.{{event_name}}"));
  });

  it("puts no variable into a template that is read-only", async () => {
    const { onChange, handle } = await renderWrite(frame(textBlock("Hello")), { readOnly: true });
    const before = JSON.stringify(tiptap().getJSON());

    act(() => handle.current?.insertVariable("first_name", "{{first_name}}"));

    expect(onChange).not.toHaveBeenCalled();
    expect(JSON.stringify(tiptap().getJSON())).toBe(before);
  });

  it("puts no variable into the field of a block once the template has become read-only", async () => {
    const { handle, onChange, view } = await renderWrite(MIXED);
    const label = (await openBlockSettings("button")).getByLabelText("Label") as HTMLInputElement;
    await act(async () => {
      fireEvent.focus(label);
    });
    view.rerender(<MailWriteEditor ref={handle} body={MIXED} doc={propsFor(MIXED).doc} onChange={onChange} readOnly ariaLabel="Mail body" imagePlaceholders={[]} imagePreviews={{}} onWork={vi.fn()} />);

    await act(async () => {
      handle.current?.insertVariable("event_name", "{{event_name}}");
    });

    expect(label.value).toBe("View ticket");
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("MailWriteEditor: typing", () => {
  it("starts a new text block on Enter, with what follows the caret", async () => {
    const { onChange } = await renderWrite(frame(textBlock("HelloWorld")));
    act(() => {
      tiptap().commands.setTextSelection(7);
    });

    expect(pressKey("Enter")).toBe(true);

    expect(lastMjml(onChange)).toBe(frame([textBlock("Hello"), textBlock("World")].join("\n")));
  });

  it("makes the block that follows a title or a small text a plain text, and keeps a text as it is", async () => {
    const { onChange } = await renderWrite(frame([textBlock("Title", TITLE_ATTRS), textBlock("Note", 'padding-bottom="16px" align="center"')].join("\n")));
    caretAtEndOf(0);
    pressKey("Enter");
    expect(kindsOf(lastMjml(onChange))).toEqual(["title", "text", "text"]);

    caretAtEndOf(2);
    pressKey("Enter");
    const out = lastMjml(onChange);
    expect(kindsOf(out)).toEqual(["title", "text", "text", "text"]);
    // A centred text stays centred in the block that follows it.
    expect(alignments(out)).toEqual(["center", undefined, "center", "center"]);
  });

  it("replaces what is selected when Enter splits a block", async () => {
    const { onChange } = await renderWrite(frame(textBlock("HelloXXWorld")));
    act(() => {
      tiptap().commands.setTextSelection({ from: 7, to: 9 });
    });

    pressKey("Enter");

    expect(lastMjml(onChange)).toBe(frame([textBlock("Hello"), textBlock("World")].join("\n")));
  });

  it("goes on with the next item on Enter in a bulleted list, and leaves the block as it is", async () => {
    const { onChange } = await renderWrite(frame(textBlock("<ul><li>One</li></ul>")));
    caretAtEndOf(0);

    pressKey("Enter");

    const parsed = parseMailMjml(lastMjml(onChange));
    expect(parsed.ok && parsed.doc.content).toHaveLength(1);
    expect(parsed.ok && JSON.stringify(parsed.doc.content[0])).toContain('"type":"listItem"');
    expect(document.querySelectorAll(".mail-text li")).toHaveLength(2);
  });

  it("makes a line break of Shift+Enter, inside the same block", async () => {
    const { onChange } = await renderWrite(frame(textBlock("HelloWorld")));
    act(() => {
      tiptap().commands.setTextSelection(7);
    });

    expect(pressKey("Enter", { shiftKey: true })).toBe(true);

    expect(lastMjml(onChange)).toBe(frame(textBlock("Hello<br />World")));
  });

  it("makes words bold with Ctrl+B", async () => {
    const { onChange } = await renderWrite(frame(textBlock("Hello")));
    act(() => {
      tiptap().commands.setTextSelection({ from: 2, to: 7 });
    });

    expect(pressKey("b", { ctrlKey: true })).toBe(true);

    expect(lastMjml(onChange)).toBe(frame(textBlock("<strong>Hello</strong>")));
  });

  it("shows no link that points to a script, one hidden behind a character that a browser drops included", async () => {
    await renderWrite(frame(textBlock('<a href="&#1;javascript:alert(1)">Open</a> and <a href="https://example.com/terms">read</a>')));

    // What a browser makes of each link on the page.
    const targets = Array.from(document.querySelectorAll(".mail-write a")).map((link) => new URL(link.getAttribute("href") ?? "", "https://admin.example.com/").protocol);

    expect(targets).toEqual(["https:", "https:"]);
  });

  it("keeps the bold of the text that a variable is typed in", async () => {
    const { onChange } = await renderWrite(frame(textBlock("Hi <strong>there</strong>")));
    caretAtEndOf(0);

    typeText(" {{first_name}}");
    await act(async () => {
      await Promise.resolve();
    });

    expect(lastMjml(onChange)).toBe(frame(textBlock("Hi <strong>there {{first_name}}</strong>")));
  });

  it("makes a variable bold when bold was switched on just before it was typed", async () => {
    const { onChange } = await renderWrite(frame(textBlock("Hi")));
    caretAtEndOf(0);
    typeText(" ");
    expect(pressKey("b", { ctrlKey: true })).toBe(true);

    typeText("{{first_name}}");
    await act(async () => {
      await Promise.resolve();
    });

    expect(lastMjml(onChange)).toBe(frame(textBlock("Hi <strong>{{first_name}}</strong>")));
  });

  it("keeps the link of the text that a variable is typed in", async () => {
    const { onChange } = await renderWrite(frame(textBlock('see <a href="https://example.com/terms">the terms</a>')));
    act(() => {
      tiptap().commands.setTextSelection(10);
    });

    typeText("{{first_name}}");
    await act(async () => {
      await Promise.resolve();
    });

    expect(lastMjml(onChange)).toBe(frame(textBlock('see <a href="https://example.com/terms">the {{first_name}}terms</a>')));
  });

  it("turns {{variable}} into a variable as the closing braces are typed, and only for a name a variable can have", async () => {
    const { onChange } = await renderWrite(frame(textBlock("Hi")));
    caretAtEndOf(0);

    typeText(" {{first_name}}");
    await act(async () => {
      await Promise.resolve();
    });

    expect(lastMjml(onChange)).toBe(frame(textBlock("Hi {{first_name}}")));
    expect(tiptap().getJSON().content?.[0]?.content?.[0]?.content?.map((node) => node.type)).toEqual(["text", "variable"]);
    expect(document.querySelector(".mail-variable")?.textContent).toBe("first_name");

    typeText(" {{Not A Name}}");
    expect(tiptap().getJSON().content?.[0]?.content?.[0]?.content?.map((node) => node.type)).toEqual(["text", "variable", "text"]);
  });
});

describe("MailWriteEditor: copy and paste", () => {
  function paste(text: string): boolean {
    const { view } = tiptap();
    const event = { clipboardData: { getData: (type: string) => (type === "text/plain" ? text : "<b>styled</b>") } } as unknown as ClipboardEvent;
    let handled = false;
    act(() => {
      handled = view.someProp("handlePaste", (handle) => handle(view, event, Slice.empty)) === true;
    });
    return handled;
  }

  /** The text the editor puts on the clipboard for the selection, as ProseMirror asks for it on a copy and on a cut. */
  function copiedText(): string {
    const { view } = tiptap();
    return view.someProp("clipboardTextSerializer", (serialize) => serialize(view.state.selection.content(), view)) ?? "";
  }

  /** Selects the text of the first block, from its first character to its last. */
  function selectTextOfFirstBlock() {
    act(() => {
      tiptap().commands.setTextSelection({ from: 2, to: tiptap().state.doc.child(0).nodeSize - 2 });
    });
  }

  it("copies a variable as {{name}} and a line break as a line break", async () => {
    await renderWrite(frame(textBlock("Hello {{first_name}},<br />see you at {{event_name}}")));
    selectTextOfFirstBlock();

    expect(copiedText()).toBe("Hello {{first_name}},\nsee you at {{event_name}}");
  });

  it("gives back the variables and the line breaks of what was copied when it is pasted", async () => {
    const { onChange } = await renderWrite(frame([textBlock("Hello {{first_name}},<br />welcome"), textBlock("Again:")].join("\n")));
    selectTextOfFirstBlock();
    const copied = copiedText();
    caretAtEndOf(1);

    paste(` ${copied}`);

    expect(lastMjml(onChange)).toBe(
      frame([textBlock("Hello {{first_name}},<br />welcome"), textBlock("Again: Hello {{first_name}},<br />welcome")].join("\n")),
    );
  });

  it("pastes the plain text of what was copied, never its styling, with its lines as line breaks", async () => {
    const { onChange } = await renderWrite(frame(textBlock("Hello")));
    caretAtEndOf(0);

    expect(paste("one\r\ntwo\nthree\n")).toBe(true);

    expect(lastMjml(onChange)).toBe(frame(textBlock("Helloone<br />two<br />three")));
  });

  it("pastes a variable written as {{name}} as a variable", async () => {
    const { onChange } = await renderWrite(frame(textBlock("Hi")));
    caretAtEndOf(0);

    paste(" {{first_name}}");

    expect(lastMjml(onChange)).toBe(frame(textBlock("Hi {{first_name}}")));
  });

  it("takes a paste on a block that is not a text and puts nothing in it", async () => {
    const { onChange } = await renderWrite(MIXED);
    selectBlock(2);

    expect(paste("text")).toBe(true);

    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("MailWriteEditor: a template that changes under it", () => {
  const flush = () =>
    act(async () => {
      await Promise.resolve();
    });

  it("shows the template it is given again when the MJML changes without its doing, and reports nothing for that", async () => {
    const props = propsFor(GREETING);
    const view = render(<MailWriteEditor {...props} />);
    await flush();
    const other = frame(textBlock("Goodbye"));
    const otherDoc = parseMailMjml(other);
    if (!otherDoc.ok) throw new Error(otherDoc.reason);

    view.rerender(<MailWriteEditor {...props} body={other} doc={otherDoc.doc} />);
    await flush();

    expect(screen.getByRole("textbox", { name: "Mail body" }).textContent).toContain("Goodbye");
    expect(screen.getByRole("textbox", { name: "Mail body" }).textContent).not.toContain("welcome");
    expect(props.onChange).not.toHaveBeenCalled();
  });

  it("leaves the text alone when the MJML it is given is the one it wrote (the caret stays where it was)", async () => {
    const props = propsFor(GREETING);
    const view = render(<MailWriteEditor {...props} />);
    await flush();
    act(() => {
      tiptap().commands.insertContentAt(2, "Dear ");
    });
    act(() => {
      tiptap().commands.setTextSelection(6);
    });
    const written = lastMjml(props.onChange);
    const writtenDoc = parseMailMjml(written);
    if (!writtenDoc.ok) throw new Error(writtenDoc.reason);

    view.rerender(<MailWriteEditor {...props} body={written} doc={writtenDoc.doc} />);
    await flush();

    expect(tiptap().state.selection.from).toBe(6);
    expect(props.onChange).toHaveBeenCalledTimes(1);
  });
});

describe("MailWriteEditor: the keys of a list, and blocks written without some of their attributes", () => {
  it("takes a list item out of its list on Shift+Tab, and leaves Tab to the browser, which moves the focus out of the editor", async () => {
    const { onChange } = await renderWrite(frame(textBlock("<ul><li>One</li></ul>")));
    caretAtEndOf(0);

    expect(pressKey("Tab")).toBe(false);
    expect(onChange).not.toHaveBeenCalled();

    expect(pressKey("Tab", { shiftKey: true })).toBe(true);
    expect(lastMjml(onChange)).toBe(frame(textBlock("One")));
  });

  it("shows an empty field for an attribute a block was written without, and writes nothing until a field is changed", async () => {
    const { onChange } = await renderWrite(frame(['        <mj-button background-color="#206bc4">\n          Go\n        </mj-button>', '        <mj-image width="200px" />'].join("\n")));

    const buttonFields = await openBlockSettings("button");
    const imageFields = await openBlockSettings("image");
    expect((buttonFields.getByLabelText("Link") as HTMLInputElement).value).toBe("");
    expect(imageFields.getByRole("button", { name: "Picture, none selected" })).toBeTruthy();
    expect((imageFields.getByLabelText("Picture description") as HTMLInputElement).value).toBe("");
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("imageSourceLabel", () => {
  it("names each picture of the mail for a person, and an own picture by its own name", () => {
    expect(imageSourceLabel("qr_image_url")).toBe("Ticket QR code");
    expect(imageSourceLabel("header_image_url")).toBe("Header image");
    expect(imageSourceLabel("logo_url")).toBe("Logo");
    expect(imageSourceLabel("event_map_url")).toBe("Event map");
    expect(imageSourceLabel("speaker_photo_url")).toBe("speaker photo");
  });
});
