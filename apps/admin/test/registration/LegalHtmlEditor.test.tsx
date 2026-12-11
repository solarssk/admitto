// @vitest-environment jsdom
import type { Editor } from "@tiptap/core";
import { EditorView } from "@codemirror/view";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../src/api/client.js";
import { SOURCE_CHECK_DELAY_MS } from "../../src/registration/HtmlSourcePane.js";
import { LegalHtmlEditor, type LegalEditorMode } from "../../src/registration/LegalHtmlEditor.js";
import { LINK_NOT_ALLOWED_MESSAGE } from "../../src/registration/legalHtml.js";
import { isOff } from "../test-utils.js";
import { stubProseMirrorLayout } from "./proseMirrorJsdom.js";

beforeAll(() => {
  stubProseMirrorLayout();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  previewHtml.mockReset();
});

const INITIAL = "<h2>Title</h2><p>Some words to work with.</p>";

const previewHtml = vi.fn();

function renderEditor({ html = INITIAL, mode = "edit" }: { html?: string; mode?: LegalEditorMode } = {}) {
  const onHtml = vi.fn();
  const onSourcePending = vi.fn();
  const view = render(
    <>
      <span id="label">Text</span>
      <p id="hint">A hint</p>
      <LegalHtmlEditor initialHtml={html} labelledBy="label" describedBy="hint" mode={mode} onHtml={onHtml} previewHtml={previewHtml} onSourcePending={onSourcePending} />
    </>,
  );
  return { onHtml, onSourcePending, view };
}

function renderEditorWithRerender(initial: LegalEditorMode) {
  const ui = (mode: LegalEditorMode) => (
    <>
      <span id="label">Text</span>
      <LegalHtmlEditor initialHtml={INITIAL} labelledBy="label" mode={mode} onHtml={vi.fn()} previewHtml={previewHtml} onSourcePending={vi.fn()} />
    </>
  );
  const view = render(ui(initial));
  return { rerender: (mode: LegalEditorMode) => view.rerender(ui(mode)) };
}

/** The editor behind the editing surface (Tiptap keeps it on the element). */
function tiptap(): Editor {
  return (screen.getByRole("textbox") as HTMLElement & { editor: Editor }).editor;
}

const button = (name: string) => screen.getByRole("button", { name });
const lastHtml = (onHtml: ReturnType<typeof vi.fn>) => onHtml.mock.calls.at(-1)?.[0] as string;

/** Selects the words "Some words" of the paragraph. */
function selectWords(editor: Editor) {
  let start = 0;
  editor.state.doc.descendants((node, pos) => {
    if (node.isText && node.text?.startsWith("Some words")) start = pos;
  });
  act(() => {
    editor.commands.setTextSelection({ from: start, to: start + "Some words".length });
  });
}

describe("LegalHtmlEditor: the editing surface", () => {
  it("is a multi-line textbox named by the visible label and described by the hint", () => {
    renderEditor();

    const box = screen.getByRole("textbox", { name: "Text" });
    expect(box.getAttribute("aria-multiline")).toBe("true");
    expect(box.getAttribute("aria-describedby")).toBe("hint");
    expect(box.getAttribute("contenteditable")).toBe("true");
    expect(box.getAttribute("aria-readonly")).toBeNull();
    expect(within(box).getByRole("heading", { level: 2, name: "Title" })).toBeTruthy();
  });

  it("reports the text as it would be sent once it is there, and after each change", async () => {
    const { onHtml } = renderEditor({ html: "<ul><li><p>One</p></li></ul>" });

    await vi.waitFor(() => expect(onHtml).toHaveBeenCalled());
    expect(onHtml.mock.calls[0]?.[0]).toBe("<ul><li>One</li></ul>");

    act(() => {
      tiptap().commands.insertContentAt(tiptap().state.doc.content.size, "<p>Two</p>");
    });
    expect(lastHtml(onHtml)).toBe("<ul><li>One</li></ul><p>Two</p>");
  });

  it("reports a text with no words as an empty string", async () => {
    const { onHtml } = renderEditor({ html: "" });

    await vi.waitFor(() => expect(onHtml).toHaveBeenCalledWith(""));
  });
});

describe("LegalHtmlEditor: the toolbar", () => {
  it("is a group named for what it does, with a button for each thing a text can have", () => {
    renderEditor();

    const group = screen.getByRole("group", { name: "Text formatting" });
    expect(within(group).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Undo",
      "Redo",
      "Heading",
      "Subheading",
      "Small heading",
      "Bold",
      "Italic",
      "Bulleted list",
      "Numbered list",
      "Quote",
      "Divider",
      "Table",
      "Link",
    ]);
  });

  it("adds and deletes the rows and columns of the table the caret is in", () => {
    const { onHtml } = renderEditor({ html: "<table><tbody><tr><td><p>a</p></td><td><p>b</p></td></tr></tbody></table>" });
    tiptap().commands.setTextSelection(4);
    const cells = () => (lastHtml(onHtml).match(/<td>/g) ?? []).length;
    const rows = () => (lastHtml(onHtml).match(/<tr>/g) ?? []).length;

    fireEvent.click(button("Add row below"));
    expect([rows(), cells()]).toEqual([2, 4]);

    fireEvent.click(button("Add column after"));
    expect([rows(), cells()]).toEqual([2, 6]);

    fireEvent.click(button("Delete column"));
    expect([rows(), cells()]).toEqual([2, 4]);

    fireEvent.click(button("Delete row"));
    // The row with the words is gone, and a table of empty cells has no words to save.
    expect(tiptap().state.doc.firstChild?.childCount).toBe(1);
    expect(lastHtml(onHtml)).toBe("");
  });

  it("offers the table's own buttons only while the caret is in a table, and Table makes one", () => {
    renderEditor();
    expect(screen.queryByRole("button", { name: "Delete table" })).toBeNull();

    fireEvent.click(button("Table"));

    const bar = screen.getByRole("group", { name: "Text formatting" });
    expect(within(bar).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Undo",
      "Redo",
      "Heading",
      "Subheading",
      "Small heading",
      "Bold",
      "Italic",
      "Bulleted list",
      "Numbered list",
      "Quote",
      "Divider",
      "Table",
      "Link",
      "Add row below",
      "Add column after",
      "Delete row",
      "Delete column",
      "Delete table",
    ]);
    expect(isOff(button("Table"))).toBe(true);
    expect(isOff(button("Divider"))).toBe(true);

    fireEvent.click(within(bar).getByRole("button", { name: "Delete table" }));

    expect(screen.queryByRole("button", { name: "Delete table" })).toBeNull();
  });

  it("undoes and redoes what was typed, and has nothing to undo before that", () => {
    const { onHtml } = renderEditor();
    expect(isOff(button("Undo"))).toBe(true);
    expect(isOff(button("Redo"))).toBe(true);

    fireEvent.click(button("Bulleted list"));
    expect(isOff(button("Undo"))).toBe(false);
    expect(lastHtml(onHtml)).toContain("<ul>");

    fireEvent.click(button("Undo"));
    expect(lastHtml(onHtml)).not.toContain("<ul>");
    expect(isOff(button("Redo"))).toBe(false);

    fireEvent.click(button("Redo"));
    expect(lastHtml(onHtml)).toContain("<ul>");
  });

  it("says what the cleaning takes out of a page pasted into the editor, and no more once the text is changed", async () => {
    previewHtml.mockResolvedValue({ content_html: "<p>x</p>", removed: [{ kind: "images", count: 2 }] });
    renderEditor();
    const clipboardData = { getData: (type: string) => (type === "text/html" ? '<p>x</p><img src="a.png"><img src="b.png">' : "x"), types: ["text/html", "text/plain"] };

    fireEvent.paste(screen.getByRole("textbox"), { clipboardData });

    expect(await screen.findByText("Pasted text: removed 2 images. The words inside them stay where there are any.")).toBeTruthy();
    expect(previewHtml).toHaveBeenCalledWith('<p>x</p><img src="a.png"><img src="b.png">', expect.any(AbortSignal));

    fireEvent.click(button("Bulleted list"));
    expect(screen.queryByText(/Pasted text: removed/)).toBeNull();
  });

  it("says nothing about a paste that loses nothing, a paste of plain text, or a check that fails", async () => {
    previewHtml.mockResolvedValueOnce({ content_html: "<p>x</p>", removed: [] });
    renderEditor();
    const html = (value: string) => ({ getData: (type: string) => (type === "text/html" ? value : ""), types: ["text/html"] });

    fireEvent.paste(screen.getByRole("textbox"), { clipboardData: html("<p>x</p>") });
    await waitFor(() => expect(previewHtml).toHaveBeenCalledTimes(1));
    fireEvent.paste(screen.getByRole("textbox"), { clipboardData: html("") });
    expect(previewHtml).toHaveBeenCalledTimes(1);
    previewHtml.mockRejectedValueOnce(new Error("down"));
    fireEvent.paste(screen.getByRole("textbox"), { clipboardData: html("<p>y</p>") });
    await waitFor(() => expect(previewHtml).toHaveBeenCalledTimes(2));

    expect(screen.queryByText(/Pasted text: removed/)).toBeNull();
  });

  it("ignores the answer of an older paste check when a newer paste came after it", async () => {
    let answerFirst: (value: unknown) => void = () => undefined;
    previewHtml.mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)));
    previewHtml.mockResolvedValueOnce({ content_html: "<p>y</p>", removed: [] });
    renderEditor();
    const html = (value: string) => ({ getData: (type: string) => (type === "text/html" ? value : ""), types: ["text/html"] });

    fireEvent.paste(screen.getByRole("textbox"), { clipboardData: html("<p>x</p>") });
    fireEvent.paste(screen.getByRole("textbox"), { clipboardData: html("<p>y</p>") });
    await waitFor(() => expect(previewHtml).toHaveBeenCalledTimes(2));
    answerFirst({ content_html: "<p>x</p>", removed: [{ kind: "images", count: 1 }] });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.queryByText(/Pasted text: removed/)).toBeNull();
  });

  it("does not bring the notice back when the text was changed while the check was on its way", async () => {
    let answer: (value: unknown) => void = () => undefined;
    previewHtml.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    renderEditor();
    const clipboardData = { getData: (type: string) => (type === "text/html" ? "<p>x</p><img>" : ""), types: ["text/html"] };

    fireEvent.paste(screen.getByRole("textbox"), { clipboardData });
    await waitFor(() => expect(previewHtml).toHaveBeenCalledTimes(1));
    fireEvent.click(button("Bulleted list"));
    answer({ content_html: "<p>x</p>", removed: [{ kind: "images", count: 1 }] });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.queryByText(/Pasted text: removed/)).toBeNull();
  });

  it("marks the buttons that are on: the heading the caret is in", () => {
    renderEditor();

    expect(button("Heading").getAttribute("aria-pressed")).toBe("true");
    expect(button("Subheading").getAttribute("aria-pressed")).toBe("false");
    expect(button("Bold").getAttribute("aria-pressed")).toBe("false");
  });

  it("makes the selected words bold, and says so", () => {
    const { onHtml } = renderEditor();
    selectWords(tiptap());

    fireEvent.click(button("Bold"));

    expect(lastHtml(onHtml)).toBe("<h2>Title</h2><p><strong>Some words</strong> to work with.</p>");
    expect(button("Bold").getAttribute("aria-pressed")).toBe("true");
  });

  it("turns the paragraph into a subheading and back", () => {
    const { onHtml } = renderEditor();
    selectWords(tiptap());

    fireEvent.click(button("Subheading"));
    expect(lastHtml(onHtml)).toBe("<h2>Title</h2><h3>Some words to work with.</h3>");

    fireEvent.click(button("Subheading"));
    expect(lastHtml(onHtml)).toBe("<h2>Title</h2><p>Some words to work with.</p>");
  });

  it.each([
    ["Bulleted list", "<h2>Title</h2><ul><li>Some words to work with.</li></ul>"],
    ["Numbered list", "<h2>Title</h2><ol><li>Some words to work with.</li></ol>"],
  ])("makes the paragraph a list with %s", (name, expected) => {
    const { onHtml } = renderEditor();
    selectWords(tiptap());

    fireEvent.click(button(name));

    expect(lastHtml(onHtml)).toBe(expected);
    expect(button(name).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("LegalHtmlEditor: the Heading, Link and Shift+Tab buttons and keys", () => {
  it("takes the heading off the paragraph the caret is in when Heading is pressed again", () => {
    const { onHtml } = renderEditor();

    fireEvent.click(button("Heading"));

    expect(lastHtml(onHtml)).toBe("<p>Title</p><p>Some words to work with.</p>");
    expect(button("Heading").getAttribute("aria-pressed")).toBe("false");
  });

  it("closes the link field when Link is pressed a second time", () => {
    renderEditor();

    fireEvent.click(button("Link"));
    expect(screen.getByRole("textbox", { name: "Link address" })).toBeTruthy();
    fireEvent.click(button("Link"));

    expect(screen.queryByRole("textbox", { name: "Link address" })).toBeNull();
  });

  it("starts a new list item with Enter at the end of one", () => {
    const { onHtml } = renderEditor({ html: "<ul><li><p>One</p></li></ul>" });
    act(() => {
      tiptap().commands.focus("end");
    });

    fireEvent.keyDown(screen.getByRole("textbox", { name: "Text" }), { key: "Enter" });

    expect(lastHtml(onHtml).match(/<li>/g) ?? []).toHaveLength(2);
  });

  it("lifts a list item out of its list with Shift+Tab, and leaves plain Tab to the page", () => {
    const { onHtml } = renderEditor({ html: "<ul><li><p>One</p></li></ul>" });
    const surface = screen.getByRole("textbox", { name: "Text" });
    act(() => {
      tiptap().commands.focus("end");
    });

    const before = onHtml.mock.calls.length;
    fireEvent.keyDown(surface, { key: "Tab" });
    expect(onHtml.mock.calls).toHaveLength(before);
    fireEvent.keyDown(surface, { key: "Tab", shiftKey: true });

    expect(lastHtml(onHtml)).toBe("<p>One</p>");
  });
});

describe("LegalHtmlEditor: the link field", () => {
  it("opens under the toolbar with the focus in it, and closes with Escape and the focus back in the text", async () => {
    renderEditor();

    fireEvent.click(button("Link"));
    const field = screen.getByRole("textbox", { name: "Link address" });
    expect(document.activeElement).toBe(field);
    expect(button("Link").getAttribute("aria-pressed")).toBe("true");

    fireEvent.keyDown(field, { key: "Escape" });

    expect(screen.queryByRole("textbox", { name: "Link address" })).toBeNull();
    // Tiptap moves the focus on the next animation frame.
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Text" })));
  });

  it("slides in and out under the toolbar, and keeps the field on the page, out of reach, while it goes", () => {
    const runs: { onfinish: (() => void) | null; cancel: () => void }[] = [];
    (HTMLElement.prototype as { animate?: unknown }).animate = vi.fn(() => {
      const run = { onfinish: null, cancel: vi.fn() };
      runs.push(run);
      return run;
    });
    try {
      renderEditor();
      fireEvent.click(button("Link"));
      const field = screen.getByLabelText("Link address");
      expect(field.closest("[data-reveal]")).not.toBeNull();

      fireEvent.click(button("Cancel"));
      expect(screen.getByLabelText("Link address")).toBe(field);
      expect(field.closest("[data-reveal]")?.hasAttribute("inert")).toBe(true);
      act(() => runs.at(-1)?.onfinish?.());
      expect(screen.queryByLabelText("Link address")).toBeNull();
    } finally {
      delete (HTMLElement.prototype as { animate?: unknown }).animate;
    }
  });

  it("closes when the editor goes busy, so that it does not come back and take the focus from Save", () => {
    const element = (mode: LegalEditorMode) => (
      <LegalHtmlEditor initialHtml={INITIAL} labelledBy="label" describedBy="hint" mode={mode} onHtml={vi.fn()} previewHtml={previewHtml} onSourcePending={vi.fn()} />
    );
    const view = render(element("edit"));
    fireEvent.click(button("Link"));
    expect(screen.getByRole("textbox", { name: "Link address" })).toBeTruthy();

    view.rerender(element("busy"));
    view.rerender(element("edit"));

    expect(screen.queryByRole("textbox", { name: "Link address" })).toBeNull();
    expect(button("Link").getAttribute("aria-pressed")).toBe("false");
  });

  it("draws the buttons of the link bar at the height of the address field, not the small size (#1885)", () => {
    renderEditor();
    selectWords(tiptap());
    fireEvent.click(button("Link"));

    for (const name of ["Apply", "Cancel"]) expect(screen.getByRole("button", { name }).className).not.toContain("at-btn--sm");
  });

  it("makes the selected words a link, written the way the server stores it", () => {
    const { onHtml } = renderEditor();
    selectWords(tiptap());
    fireEvent.click(button("Link"));

    fireEvent.change(screen.getByRole("textbox", { name: "Link address" }), { target: { value: "example.com/privacy" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    expect(lastHtml(onHtml)).toBe('<h2>Title</h2><p><a href="https://example.com/privacy">Some words</a> to work with.</p>');
    expect(screen.queryByRole("group", { name: "Link" })).toBeNull();
  });

  it("applies the link when Enter is pressed in the field", () => {
    const { onHtml } = renderEditor();
    selectWords(tiptap());
    fireEvent.click(button("Link"));
    const field = screen.getByRole("textbox", { name: "Link address" });

    fireEvent.change(field, { target: { value: "privacy@example.com" } });
    fireEvent.keyDown(field, { key: "Enter" });

    expect(lastHtml(onHtml)).toContain('<a href="mailto:privacy@example.com">Some words</a>');
  });

  it.each(["javascript:alert(1)", "data:text/html,hello", "tel:+48123456789"])("refuses %j and leaves the text alone", (address) => {
    const { onHtml } = renderEditor();
    selectWords(tiptap());
    fireEvent.click(button("Link"));
    const before = onHtml.mock.calls.length;

    fireEvent.change(screen.getByRole("textbox", { name: "Link address" }), { target: { value: address } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    expect(screen.getByRole("alert").textContent).toBe(LINK_NOT_ALLOWED_MESSAGE);
    expect(onHtml.mock.calls).toHaveLength(before);
    expect(screen.getByRole("textbox", { name: "Link address" })).toBeTruthy();
  });

  it("asks for an address, and takes the message away when the person types again", () => {
    renderEditor();
    selectWords(tiptap());
    fireEvent.click(button("Link"));

    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(screen.getByRole("alert").textContent).toBe("Enter a link address.");

    fireEvent.change(screen.getByRole("textbox", { name: "Link address" }), { target: { value: "e" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("asks for words to be selected when nothing is, instead of linking nothing", () => {
    const { onHtml } = renderEditor();
    act(() => {
      tiptap().commands.setTextSelection(3);
    });
    fireEvent.click(button("Link"));
    const before = onHtml.mock.calls.length;

    fireEvent.change(screen.getByRole("textbox", { name: "Link address" }), { target: { value: "https://example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    expect(screen.getByRole("alert").textContent).toBe("Select the words you want to turn into a link first.");
    expect(onHtml.mock.calls).toHaveLength(before);
  });

  it("shows the address of the link the caret is in, changes it, and removes it", () => {
    const { onHtml } = renderEditor({ html: '<p>See <a href="https://example.com/old">the policy</a> here.</p>' });
    const editor = tiptap();
    act(() => {
      editor.commands.setTextSelection(8);
    });
    expect(button("Link").getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(button("Link"));
    const field = screen.getByRole("textbox", { name: "Link address" }) as HTMLInputElement;
    expect(field.value).toBe("https://example.com/old");

    fireEvent.change(field, { target: { value: "https://example.com/new" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(lastHtml(onHtml)).toBe('<p>See <a href="https://example.com/new">the policy</a> here.</p>');

    fireEvent.click(button("Link"));
    fireEvent.click(screen.getByRole("button", { name: "Remove link" }));
    expect(lastHtml(onHtml)).toBe("<p>See the policy here.</p>");
  });

  it("offers Remove link only where there is a link, and Cancel closes the field without a change", () => {
    const { onHtml } = renderEditor();
    selectWords(tiptap());
    fireEvent.click(button("Link"));

    expect(screen.queryByRole("button", { name: "Remove link" })).toBeNull();
    const before = onHtml.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("textbox", { name: "Link address" })).toBeNull();
    expect(onHtml.mock.calls).toHaveLength(before);
  });
});

describe("LegalHtmlEditor: the modes", () => {
  it("while a save is on its way keeps the toolbar, off, and the text cannot be typed in", () => {
    renderEditor({ mode: "busy" });

    for (const name of ["Heading", "Subheading", "Bold", "Bulleted list", "Numbered list", "Link"]) expect(isOff(button(name))).toBe(true);
    const box = screen.getByRole("textbox", { name: "Text" });
    expect(box.getAttribute("contenteditable")).toBe("false");
    expect(box.getAttribute("aria-readonly")).toBe("true");
  });

  it("for an archived event shows the text with no toolbar, and says it is read-only", () => {
    renderEditor({ mode: "view" });

    expect(screen.queryByRole("group", { name: "Text formatting" })).toBeNull();
    const box = screen.getByRole("textbox", { name: "Text" });
    expect(box.getAttribute("contenteditable")).toBe("false");
    expect(box.getAttribute("aria-readonly")).toBe("true");
    expect(within(box).getByText("Some words to work with.")).toBeTruthy();
  });

  it("is typed in again when the save is over", () => {
    const { rerender } = render(<LegalHtmlEditor initialHtml={INITIAL} labelledBy="label" mode="busy" onHtml={() => undefined} previewHtml={previewHtml} onSourcePending={vi.fn()} />);
    expect(screen.getByRole("textbox").getAttribute("contenteditable")).toBe("false");

    rerender(<LegalHtmlEditor initialHtml={INITIAL} labelledBy="label" mode="edit" onHtml={() => undefined} previewHtml={previewHtml} onSourcePending={vi.fn()} />);

    expect(screen.getByRole("textbox").getAttribute("contenteditable")).toBe("true");
    expect(screen.getByRole("textbox").getAttribute("aria-readonly")).toBeNull();
  });
});

describe("LegalHtmlEditor: the HTML view", () => {
  const views = () => screen.getByRole("radiogroup", { name: "Text view" });
  const cm = () => EditorView.findFromDOM(screen.getByRole("textbox", { name: "Text" }).closest(".cm-editor") as HTMLElement) as EditorView;
  const showHtml = async () => {
    fireEvent.click(within(views()).getByRole("radio", { name: "HTML" }));
    await screen.findByRole("textbox", { name: "Text" });
    await waitFor(() => expect(document.querySelector(".cm-editor")).not.toBeNull());
  };

  it("shows the text as HTML, and goes back to the editor with what the editor holds", async () => {
    renderEditor();

    await showHtml();

    expect(cm().state.doc.toString()).toBe(INITIAL);
    expect(screen.queryByRole("button", { name: "Bold" })).toBeNull();

    fireEvent.click(within(views()).getByRole("radio", { name: "Editor" }));

    expect(button("Bold")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Text" }).textContent).toContain("Some words to work with.");
  });

  it("puts what is typed in the source into the editor once the server has cleaned it", async () => {
    previewHtml.mockResolvedValue({ content_html: "<p>Clean <em>text</em></p>", removed: [] });
    const { onHtml } = renderEditor();
    await showHtml();
    vi.useFakeTimers();

    act(() => cm().dispatch({ changes: { from: 0, to: cm().state.doc.length, insert: "<p>Clean <em>text</em></p>" } }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SOURCE_CHECK_DELAY_MS);
    });

    expect(previewHtml).toHaveBeenCalledWith("<p>Clean <em>text</em></p>", expect.any(AbortSignal));
    expect(lastHtml(onHtml)).toBe("<p>Clean <em>text</em></p>");
    vi.useRealTimers();
  });

  it("says the source is pending from the first key, holds the view switch until it is in the editor, and then lets go", async () => {
    let answer: (value: { content_html: string; removed: [] }) => void = () => undefined;
    previewHtml.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const { onSourcePending } = renderEditor();
    await showHtml();
    vi.useFakeTimers();

    act(() => cm().dispatch({ changes: { from: 0, to: cm().state.doc.length, insert: "<p>New</p>" } }));
    expect(onSourcePending).toHaveBeenLastCalledWith(true);
    expect(isOff(within(views()).getByRole("radio", { name: "Editor" }))).toBe(true);
    await act(async () => void (await vi.advanceTimersByTimeAsync(SOURCE_CHECK_DELAY_MS)));
    await act(async () => answer({ content_html: "<p>New</p>", removed: [] }));

    expect(onSourcePending).toHaveBeenLastCalledWith(false);
    expect(isOff(within(views()).getByRole("radio", { name: "Editor" }))).toBe(false);
    vi.useRealTimers();
  });

  it("stays pending after a refusal, and asks before the person goes back to the editor and drops the refused HTML", async () => {
    previewHtml.mockRejectedValue(new ApiError(422, "x", "legal_document_unsupported"));
    const { onSourcePending } = renderEditor();
    await showHtml();
    vi.useFakeTimers();

    act(() => cm().dispatch({ changes: { from: 0, to: cm().state.doc.length, insert: "<p>x</p>" } }));
    await act(async () => void (await vi.advanceTimersByTimeAsync(SOURCE_CHECK_DELAY_MS)));
    vi.useRealTimers();

    expect(onSourcePending).toHaveBeenLastCalledWith(true);
    // The view that is shown is not a way out: clicking it changes nothing.
    fireEvent.click(within(views()).getByRole("radio", { name: "HTML" }));
    expect(onSourcePending).toHaveBeenLastCalledWith(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(within(views()).getByRole("radio", { name: "Editor" }));
    const dialog = await screen.findByRole("dialog", { name: "Leave the HTML view?" });
    expect(onSourcePending).toHaveBeenLastCalledWith(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onSourcePending).toHaveBeenLastCalledWith(true);
    fireEvent.click(within(views()).getByRole("radio", { name: "Editor" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Discard HTML" }));

    await waitFor(() => expect(onSourcePending).toHaveBeenLastCalledWith(false));
    expect(button("Bold")).toBeTruthy();
  });

  it("says nothing is pending when the editor goes away with the source still open", async () => {
    const { onSourcePending, view } = renderEditor();
    await showHtml();
    act(() => cm().dispatch({ changes: { from: 0, to: cm().state.doc.length, insert: "<p>x</p>" } }));

    view.unmount();

    expect(onSourcePending).toHaveBeenLastCalledWith(false);
  });

  it("writes italics, a quote and a divider from the toolbar", async () => {
    const { onHtml } = renderEditor({ html: "<p>Some words to work with.</p>" });
    selectWords(tiptap());

    fireEvent.click(button("Italic"));
    expect(button("Italic").getAttribute("aria-pressed")).toBe("true");
    expect(lastHtml(onHtml)).toContain("<em>Some words</em>");
    fireEvent.click(button("Quote"));
    expect(lastHtml(onHtml)).toContain("<blockquote>");
    fireEvent.click(button("Divider"));
    expect(lastHtml(onHtml)).toContain("<hr />");
  });

  it("makes the selected words italic with Ctrl+I", () => {
    const { onHtml } = renderEditor({ html: "<p>Some words to work with.</p>" });
    const editor = tiptap();
    selectWords(editor);

    const handled = editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, new KeyboardEvent("keydown", { key: "i", ctrlKey: true, cancelable: true })));

    expect(handled).toBe(true);
    expect(lastHtml(onHtml)).toContain("<em>Some words</em>");
  });

  it("makes a small heading", () => {
    const { onHtml } = renderEditor({ html: "<p>Some words to work with.</p>" });
    selectWords(tiptap());

    fireEvent.click(button("Small heading"));

    expect(lastHtml(onHtml)).toBe("<h4>Some words to work with.</h4>");
  });

  it("is read-only in the view mode, and off while a save is on its way", async () => {
    const { rerender } = renderEditorWithRerender("view");
    await showHtml();
    expect(screen.getByRole("textbox", { name: "Text" }).closest(".communication-code-editor")?.className).toContain("--disabled");
    rerender("busy");
    expect(isOff(within(views()).getByRole("radio", { name: "Editor" }))).toBe(true);
  });
});
