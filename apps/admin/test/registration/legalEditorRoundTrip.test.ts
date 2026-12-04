// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { CellSelection, cellAround } from "@tiptap/pm/tables";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
// The one place where the editor (this app) and the server's cleaning (apps/web) meet: a test may read the server's source, the
// bundle of this app never does. Both are pure functions of their input.
import { sanitizeLegalHtml } from "../../../web/src/legal/sanitize-legal-html.js";
import { addWouldPassSpanLimit, createLegalEditorExtensions, serializeLegalEditor } from "../../src/registration/LegalHtmlEditor.js";
import { stubProseMirrorLayout } from "./proseMirrorJsdom.js";

/** Texts as the server stores them: every one is what `sanitizeLegalHtml` returns for itself. */
const STORED_TEXTS: ReadonlyArray<readonly [string, string]> = [
  ["a paragraph with bold words", "<p>Plain text and <strong>bold</strong> words.</p>"],
  ["two levels of heading", "<h2>Title</h2><p>Intro</p><h3>Part</h3><p>Body</p>"],
  ["bold in a heading", "<h2>A <strong>bold</strong> heading</h2>"],
  ["a bulleted list", "<ul><li>One</li><li>Two</li></ul>"],
  ["a numbered list with bold", "<ol><li>First <strong>one</strong></li><li>Second</li></ol>"],
  ["a list inside a list", "<ul><li>Parent<ul><li>Child</li></ul></li><li>Next</li></ul>"],
  ["an item with two paragraphs", "<ul><li><p>One</p><p>Two</p></li></ul>"],
  ["links", '<p><a href="https://example.com/">the site</a> and <a href="mailto:privacy@example.com">the email</a></p>'],
  ["a link with a query", '<p><a href="https://example.com/path?a=1&amp;b=2#part">query</a></p>'],
  ["characters that need escaping", "<p>Fish &amp; chips &lt;not a tag&gt; \"quoted\" 'single'</p>"],
  ["letters outside ASCII", "<p>Zażółć gęślą jaźń 😀</p>"],
  ["a table with a header row", "<table><tbody><tr><th><p>Name</p></th><th><p>Role</p></th></tr><tr><td><p>Ada</p></td><td><p>Host</p></td></tr></tbody></table>"],
  ["cells that span", '<table><tbody><tr><td colspan="2"><p>Wide</p></td></tr><tr><td rowspan="2"><p>Tall</p></td><td><p>a</p></td></tr><tr><td><p>b</p></td></tr></tbody></table>'],
  ["a list and a link in a cell", '<table><tbody><tr><td><ul><li>one</li></ul></td><td><p><a href="https://example.com/">site</a></p></td></tr></tbody></table><p>After</p>'],
  ["a longer text", `<h2>Who we are</h2><p>${"We keep your name and email for the event. ".repeat(40).trim()}</p><ul><li>one</li></ul>`],
];

let editors: Editor[] = [];

function makeEditor(content: string): Editor {
  const editor = new Editor({ element: document.createElement("div"), extensions: createLegalEditorExtensions(), content });
  editors.push(editor);
  return editor;
}

beforeAll(() => {
  stubProseMirrorLayout();
});

afterEach(() => {
  for (const editor of editors) editor.destroy();
  editors = [];
});

describe("the legal text editor and the server's cleaning", () => {
  it.each(STORED_TEXTS)("shows %s and writes it back as it was stored", (_name, stored) => {
    expect(sanitizeLegalHtml(stored)).toBe(stored);

    const written = serializeLegalEditor(makeEditor(stored));

    expect(written).toBe(stored);
  });

  it.each(STORED_TEXTS)("writes %s in a form the server keeps unchanged", (_name, stored) => {
    const written = serializeLegalEditor(makeEditor(stored));

    expect(sanitizeLegalHtml(written)).toBe(written);
  });

  it("writes what is made with the toolbar's commands in a form the server keeps unchanged", () => {
    const editor = makeEditor("");
    editor
      .chain()
      .toggleHeading({ level: 2 })
      .insertContent("Privacy notice")
      .insertContent({ type: "paragraph", content: [{ type: "text", text: "We keep " }, { type: "text", text: "your name", marks: [{ type: "bold" }] }] })
      .insertContent({
        type: "bulletList",
        content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "for the event" }] }] }],
      })
      .run();
    editor.chain().selectAll().setLink({ href: "https://example.com" }).run();

    const written = serializeLegalEditor(editor);

    expect(written).toContain("<h2>");
    expect(written).toContain("<strong>your name</strong>");
    expect(written).toContain("<li>");
    // A link the person typed without the slash is stored the way the server writes it, so what is sent is what is kept.
    expect(written).toContain('href="https://example.com/"');
    expect(sanitizeLegalHtml(written)).toBe(written);
  });

  it("keeps only what a legal text may have when a page is pasted into it", () => {
    const editor = makeEditor("");
    const page =
      '<h1>Top</h1><h5>Small</h5><p style="color:red" class="x">A <b>bold</b>, <i>italic</i>, <u>under</u>, <s>strike</s> and <code>code</code> word, ' +
      '<a href="javascript:alert(1)">js link</a>, <a href="tel:+48123">phone</a>, <a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="nofollow" title="t">fine</a>.</p>' +
      '<blockquote>quote</blockquote><table><tr><td>cell</td></tr></table><img src="x" onerror="alert(1)"><hr><script>alert(1)</script><iframe src="https://example.com"></iframe>' +
      "<ul><li>one<ul><li>nested</li></ul></li></ul>";

    editor.view.pasteHTML(page);
    const written = serializeLegalEditor(editor);

    expect(sanitizeLegalHtml(written)).toBe(written);
    expect(written).not.toMatch(/<(?:h1|h5|h6|i|b|u|s|code|img|script|iframe|br)\b/);
    expect(written).not.toMatch(/\b(?:style|class|target|rel|title|onerror)=/);
    expect(written).not.toMatch(/javascript:|tel:/);
    expect(written).toContain("<table><tbody><tr><td><p>cell</p></td></tr></tbody></table>");
    expect(written).not.toMatch(/<(?:colgroup|col)\b/);
    expect(written).toContain("<strong>bold</strong>");
    expect(written).toContain('<a href="https://example.com/a?b=1&amp;c=2">fine</a>');
    expect(written).toContain("<li>one<ul><li>nested</li></ul></li>");
    // What is shown in the editor has no such link either, so nothing there can be followed to somewhere else.
    expect([...editor.view.dom.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual(["https://example.com/a?b=1&c=2"]);
    // Their words stay: only the markup is gone.
    for (const word of ["Top", "Small", "italic", "js link", "phone", "quote", "cell"]) expect(written).toContain(word);
  });

  it("writes the tables the toolbar makes in a form the server keeps unchanged", () => {
    const editor = makeEditor("");
    editor.chain().insertTable({ rows: 2, cols: 2, withHeaderRow: true }).run();
    editor.commands.insertContent("cell");
    editor.commands.addRowAfter();
    editor.commands.addColumnAfter();

    const written = serializeLegalEditor(editor);

    expect(written).toMatch(/^<table><tbody><tr><th>/);
    expect(written).not.toMatch(/\b(?:style|colwidth|data-)/);
    expect(written.match(/<tr>/g)).toHaveLength(3);
    expect(sanitizeLegalHtml(written)).toBe(written);
  });

  it("leaves a paragraph after a divider, so there is always somewhere to type below it", () => {
    const editor = makeEditor("<p>Above</p>");
    editor.commands.focus("end");
    editor.commands.setRule();

    expect(editor.state.doc.lastChild?.type.name).toBe("paragraph");
    expect(serializeLegalEditor(editor)).toBe("<p>Above</p><hr /><p></p>");
  });

  it("writes nothing for a text with no words, whatever markup is left", () => {
    expect(serializeLegalEditor(makeEditor(""))).toBe("");
    expect(serializeLegalEditor(makeEditor("<p></p><p>\u00a0</p><h2></h2>"))).toBe("");
    expect(serializeLegalEditor(makeEditor("<p>\u200b</p>"))).toBe("");
  });

  it("does not take Tab for an indent, which would keep the keyboard in the editor", () => {
    const editor = makeEditor("<ul><li>One</li><li>Two</li></ul>");
    editor.commands.setTextSelection(editor.state.doc.content.size - 3);

    const handled = editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, new KeyboardEvent("keydown", { key: "Tab", cancelable: true })));

    expect(handled).toBeFalsy();
    expect(serializeLegalEditor(editor)).toBe("<ul><li>One</li><li>Two</li></ul>");
  });

  it("shows no table inside a table, so the server never flattens the other tables of the text", () => {
    const nested = "<table><tbody><tr><td><p>a</p><table><tbody><tr><td><p>inner</p></td></tr></tbody></table></td></tr></tbody></table>";
    const other = "<table><tbody><tr><td><p>b</p></td></tr></tbody></table>";

    const written = serializeLegalEditor(makeEditor(nested + other));

    // The editor takes the inner table out of the cell, as a table of its own, and keeps its words.
    expect(written.match(/<table>/g)).toHaveLength(3);
    expect(written).toContain("inner");
    expect(written).not.toMatch(/<td>(?:(?!<\/td>).)*<table>/);
    expect(sanitizeLegalHtml(written)).toBe(written);

    const editor = makeEditor("<p></p>");
    editor.view.pasteHTML(nested);
    const pasted = serializeLegalEditor(editor);
    expect(pasted.match(/<table>/g)).toHaveLength(2);
    expect(sanitizeLegalHtml(pasted)).toBe(pasted);
  });

  it("says when a row or a column cannot be added without a span the server would drop", () => {
    const rows = (span: number) =>
      `<table><tbody><tr><td rowspan="${span}"><p>a</p></td><td><p>first</p></td></tr>` +
      Array.from({ length: span - 1 }, (_, n) => `<tr><td><p>r${n + 2}</p></td></tr>`).join("") +
      "</tbody></table>";
    const caretIn = (editor: Editor, text: string) => {
      let found = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === text) found = pos + 1;
      });
      editor.commands.setTextSelection(found);
    };

    // Outside a table there is nothing to stretch.
    const plain = makeEditor("<p>x</p>");
    expect(addWouldPassSpanLimit(plain, "row")).toBe(false);
    expect(addWouldPassSpanLimit(plain, "column")).toBe(false);

    const full = makeEditor(rows(20));
    caretIn(full, "first");
    // The new row would cut across the cell that spans 20 rows.
    expect(addWouldPassSpanLimit(full, "row")).toBe(true);
    // Under the last row nothing spans across it.
    caretIn(full, "r20");
    expect(addWouldPassSpanLimit(full, "row")).toBe(false);
    // The span of 19 can still grow to 20.
    const nearly = makeEditor(rows(19));
    caretIn(nearly, "first");
    expect(addWouldPassSpanLimit(nearly, "row")).toBe(false);
    // A column is added beside a cell that spans rows, not across it.
    caretIn(full, "first");
    expect(addWouldPassSpanLimit(full, "column")).toBe(false);

    // A selection of several cells is read by its bottom edge, whichever way it was dragged: here from row 10 up to row 1 of the
    // second column, while the cell that spans 20 rows starts in row 2, so row 1 alone has nothing across its bottom.
    const tall = makeEditor(
      "<table><tbody><tr><td><p>x</p></td><td><p>top</p></td></tr>" +
        '<tr><td rowspan="20"><p>span</p></td><td><p>r2</p></td></tr>' +
        Array.from({ length: 19 }, (_, n) => `<tr><td><p>r${n + 3}</p></td></tr>`).join("") +
        "</tbody></table>",
    );
    caretIn(tall, "top");
    expect(addWouldPassSpanLimit(tall, "row")).toBe(false);
    const cellOf = (text: string) => {
      caretIn(tall, text);
      return cellAround(tall.state.selection.$from)!.pos;
    };
    const [from, to] = [cellOf("r10"), cellOf("top")];
    tall.view.dispatch(tall.state.tr.setSelection(CellSelection.create(tall.state.doc, from, to)));
    expect(tall.state.selection).toBeInstanceOf(CellSelection);
    expect(addWouldPassSpanLimit(tall, "row")).toBe(true);

    const wide = makeEditor(
      `<table><tbody><tr><td colspan="20"><p>top</p></td></tr><tr>${Array.from({ length: 20 }, (_, n) => `<td><p>c${n + 1}</p></td>`).join("")}</tr></tbody></table>`,
    );
    caretIn(wide, "c3");
    // The new column would cut across the cell that spans 20 columns.
    expect(addWouldPassSpanLimit(wide, "column")).toBe(true);
    caretIn(wide, "c20");
    expect(addWouldPassSpanLimit(wide, "column")).toBe(false);
  });

  it("does not take Tab or Shift+Tab inside a table for a move between cells, which would add rows and keep the keyboard in the editor", () => {
    const stored = "<table><tbody><tr><td><p>a</p></td><td><p>b</p></td></tr></tbody></table>";
    const editor = makeEditor(stored);
    editor.commands.setTextSelection(editor.state.doc.content.size - 4);

    for (const shiftKey of [false, true]) {
      const handled = editor.view.someProp("handleKeyDown", (handle) =>
        handle(editor.view, new KeyboardEvent("keydown", { key: "Tab", shiftKey, cancelable: true })),
      );
      expect(handled, `shift ${shiftKey}`).toBeFalsy();
    }
    expect(serializeLegalEditor(editor)).toBe(stored);
  });

  it("drops what the editor cannot show when a stored text has it (a line break), and keeps italics, a quote, a rule and a small heading", () => {
    const stored = "<p>An <em>italic</em> word<br>and a break</p><blockquote><p>quote</p></blockquote><hr><h4>Deep</h4>";
    expect(sanitizeLegalHtml(stored)).toBe(stored.replace("<br>", "<br />").replace("<hr>", "<hr />"));

    const written = serializeLegalEditor(makeEditor(stored));

    expect(written).not.toBe(stored);
    expect(written).not.toMatch(/<br\b/);
    expect(written).toBe("<p>An <em>italic</em> word and a break</p><blockquote><p>quote</p></blockquote><hr /><h4>Deep</h4>");
  });
});
