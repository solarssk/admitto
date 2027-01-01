// @vitest-environment jsdom
// The built-in sources come from the package root: this test is never bundled for the browser (the admin app's own code may not import it).
import { getBuiltinTemplateSource } from "@admitto/mail-templates";
import { VALID_PLACEHOLDER_RE } from "@admitto/mail-templates/placeholders";
import { SYSTEM_TEMPLATE_NAMES } from "@admitto/mail-templates/systemTemplates";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAIL_PRESET,
  mailBlocksFromMarkup,
  mailDocToMjml,
  mailTextKind,
  mailTextNodes,
  newMailBlock,
  parseMailMjml,
  withMailCentered,
  withMailTextKind,
  type MailBlockKind,
  type MailDoc,
  type MailInline,
} from "../../src/communication/mailDoc.js";
import { frame } from "./mailFixtures.js";

function read(blocks: string): MailDoc {
  const result = parseMailMjml(frame(blocks));
  if (!result.ok) throw new Error(`Write refused: ${result.reason}`);
  return result.doc;
}

function reasonOf(src: string): string {
  const result = parseMailMjml(src);
  if (result.ok) throw new Error("Write opened it");
  return result.reason;
}

/** The inline pieces of the first line of the first text block. */
function firstLine(doc: MailDoc): MailInline[] {
  const block = doc.content[0];
  if (block?.type !== "mailText" || block.content[0]?.type !== "paragraph") throw new Error("not a text block");
  return block.content[0].content ?? [];
}

const text = (value: string, marks?: MailInline["marks"]): MailInline => (marks ? { type: "text", text: value, marks } : { type: "text", text: value });
const variable = (name: string, marks?: MailInline["marks"]): MailInline =>
  marks ? { type: "variable", attrs: { name }, marks } : { type: "variable", attrs: { name } };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the built-in templates", () => {
  it.each(["ticket", ...SYSTEM_TEMPLATE_NAMES])("opens %s in Write and writes it back byte for byte", (name) => {
    const { body } = getBuiltinTemplateSource(name);
    const first = parseMailMjml(body);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const written = mailDocToMjml(first.doc);
    expect(written).toBe(body);
    // Stable on a second pass.
    expect(parseMailMjml(written)).toEqual(first);
  });
});

describe("what Write keeps of what was written", () => {
  it("keeps every attribute of a block, and the order they were written in", () => {
    const src = `        <mj-text align="right" padding="40px" css-class="note" padding-left="3px">Hi</mj-text>
        <mj-button href="{{ticket_url}}" target="_self" rel="noopener" background-color="#112233">Open</mj-button>
        <mj-image src="{{qr_image_url}}" alt="" width="120px" height="90px" href="https://example.com/a?b=1&amp;c=2" />
        <mj-divider border-width="3px" border-color="#ff0000" padding="40px 0" />`;
    const doc = read(src);
    expect(doc.content.map((block) => block.attrs.mj)).toEqual([
      { align: "right", padding: "40px", "css-class": "note", "padding-left": "3px" },
      { href: "{{ticket_url}}", target: "_self", rel: "noopener", "background-color": "#112233" },
      { src: "{{qr_image_url}}", alt: "", width: "120px", height: "90px", href: "https://example.com/a?b=1&c=2" },
      { "border-width": "3px", "border-color": "#ff0000", padding: "40px 0" },
    ]);
    const written = mailDocToMjml(doc);
    expect(written).toContain('<mj-text align="right" padding="40px" css-class="note" padding-left="3px">');
    expect(written).toContain('href="https://example.com/a?b=1&amp;c=2" />');
    expect(parseMailMjml(written)).toEqual({ ok: true, doc });
  });

  it("reads a line break, a no-break space and the characters HTML escapes", () => {
    const doc = read(`        <mj-text>Line one<br>line&nbsp;two &amp; three &lt;four&gt; a < b</mj-text>`);
    expect(firstLine(doc)).toEqual([text("Line one"), { type: "hardBreak" }, text("line\u00a0two & three <four> a < b")]);
    expect(mailDocToMjml(doc)).toContain("Line one<br />line&nbsp;two &amp; three &lt;four&gt; a &lt; b");
  });

  it("collapses the white space of a pretty-printed text, and keeps the space between two words", () => {
    const doc = read(`        <mj-text>
          Hello,
             {{first_name}}   and
          welcome
        </mj-text>`);
    expect(firstLine(doc)).toEqual([text("Hello, "), variable("first_name"), text(" and welcome")]);
  });

  it("trims the space around a line break", () => {
    const doc = read(`        <mj-text>one  <br>
          two</mj-text>`);
    expect(firstLine(doc)).toEqual([text("one"), { type: "hardBreak" }, text("two")]);
  });

  it("reads bold, italics and links, and writes b and strong, i and em the same", () => {
    const doc = read(`        <mj-text>a <b>bold</b> <em>ital</em> <a href="{{ticket_url}}">link</a> <strong><i>both</i></strong></mj-text>`);
    expect(firstLine(doc)).toEqual([
      text("a "),
      text("bold", [{ type: "bold" }]),
      text(" "),
      text("ital", [{ type: "italic" }]),
      text(" "),
      text("link", [{ type: "link", attrs: { href: "{{ticket_url}}" } }]),
      text(" "),
      text("both", [{ type: "bold" }, { type: "italic" }]),
    ]);
    expect(mailDocToMjml(doc)).toContain('a <strong>bold</strong> <em>ital</em> <a href="{{ticket_url}}">link</a> <strong><em>both</em></strong>');
  });

  it("turns a {{name}} in a text into a variable, in marked text too, and leaves the rest as typed", () => {
    const doc = read(`        <mj-text><b>{{first_name}}</b> {{ spaced }} {{Upper}} {{1a}} {{ok_2}} {{open</mj-text>`);
    expect(firstLine(doc)).toEqual([
      variable("first_name", [{ type: "bold" }]),
      text(" {{ spaced }} {{Upper}} {{1a}} "),
      variable("ok_2"),
      text(" {{open"),
    ]);
  });

  it.each(["first_name", "a1", "ok_2", "A", "1a", "a-b", "a b", "", "x_"])("tells {{%s}} a variable from text as the server does", (name) => {
    const token = `{{${name}}}`;
    const serverTakesIt = token.replace(VALID_PLACEHOLDER_RE, "") === "";
    const [piece] = firstLine(read(`        <mj-text>${token}</mj-text>`));
    expect(piece?.type === "variable").toBe(serverTakesIt);
  });

  it("keeps a variable in an attribute as it is", () => {
    const doc = read(`        <mj-button href="{{confirm_url}}">Confirm {{first_name}}</mj-button>`);
    expect(doc.content[0]).toEqual({ type: "mailButton", attrs: { mj: { href: "{{confirm_url}}" }, label: "Confirm {{first_name}}" } });
  });

  it("keeps a no-break space at either end of a button's label, and trims only the spaces an HTML parser collapses", () => {
    const doc = read(`        <mj-button href="#">  &nbsp;Go&nbsp; </mj-button>`);

    expect(doc.content[0]).toEqual({ type: "mailButton", attrs: { mj: { href: "#" }, label: " Go " } });
    expect(mailDocToMjml(doc)).toContain("&nbsp;Go&nbsp;");
    expect(parseMailMjml(mailDocToMjml(doc))).toEqual({ ok: true, doc });
  });

  it("reads a pretty-printed list, a text around a list, and a list in a list", () => {
    const doc = read(`        <mj-text>
          Bring:
          <ul>
            <li>Your ticket</li>
            <li>An ID <ul><li>Passport</li></ul></li>
            <li><ul><li>Only a list</li></ul></li>
            <li></li>
          </ul>
          See you!
        </mj-text>`);
    const block = doc.content[0];
    expect(block).toEqual({
      type: "mailText",
      attrs: { mj: {} },
      content: [
        { type: "paragraph", content: [text("Bring:")] },
        {
          type: "bulletList",
          content: [
            { type: "listItem", content: [{ type: "paragraph", content: [text("Your ticket")] }] },
            {
              type: "listItem",
              content: [
                { type: "paragraph", content: [text("An ID")] },
                { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [text("Passport")] }] }] },
              ],
            },
            {
              type: "listItem",
              content: [
                { type: "paragraph" },
                { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [text("Only a list")] }] }] },
              ],
            },
            { type: "listItem", content: [{ type: "paragraph" }] },
          ],
        },
        { type: "paragraph", content: [text("See you!")] },
      ],
    });
    expect(mailDocToMjml(doc)).toContain(
      "Bring:<ul><li>Your ticket</li><li>An ID<ul><li>Passport</li></ul></li><li><ul><li>Only a list</li></ul></li><li></li></ul>See you!",
    );
  });

  it("reads the same document whatever the indentation, the closing of a tag or the order of the attributes", () => {
    const tidy = read(`        <mj-image src="{{logo_url}}" alt="Logo" width="100px" />
        <mj-text align="center" padding-top="4px">Hi</mj-text>`);
    const loose = read(`<mj-image width="100px" alt="Logo" src="{{logo_url}}"></mj-image>
  <mj-text padding-top="4px" align="center">   Hi   </mj-text>`);
    expect(loose.content.map((block) => block.type)).toEqual(tidy.content.map((block) => block.type));
    expect(loose.content[1]).toEqual({ ...tidy.content[1], attrs: { mj: { "padding-top": "4px", align: "center" } } });
  });

  it("closes a self-closing tag whose attributes hold a > or a quote", () => {
    const doc = read(`        <mj-image src="a>b" alt='say "hi"' /><mj-divider />`);
    expect(doc.content).toEqual([
      { type: "mailImage", attrs: { mj: { src: "a>b", alt: 'say "hi"' } } },
      { type: "mailDivider", attrs: { mj: {} } },
    ]);
    expect(mailDocToMjml(doc)).toContain('<mj-image src="a&gt;b" alt="say &quot;hi&quot;" />');
  });

  it("opens a template with no block at all, and an empty text and button", () => {
    expect(read("")).toEqual({ type: "doc", content: [] });
    const doc = read(`        <mj-text></mj-text><mj-button href="#"></mj-button>`);
    expect(doc.content).toEqual([
      { type: "mailText", attrs: { mj: {} }, content: [{ type: "paragraph" }] },
      { type: "mailButton", attrs: { mj: { href: "#" }, label: "" } },
    ]);
    expect(mailDocToMjml(doc)).toContain('<mj-text></mj-text>\n        <mj-button href="#"></mj-button>');
  });
});

describe("what Write refuses, and why", () => {
  const cases: ReadonlyArray<[string, string, string]> = [
    ["a root that is not mjml", "<div>x</div>", "the root element is not <mjml>"],
    ["text before the root", `hello ${frame("")}`, "the root element is not <mjml>"],
    ["a doctype", `<!DOCTYPE html>${frame("")}`, "<!DOCTYPE>"],
    ["a comment", frame("        <!-- note -->"), "comments"],
    ["a comment before the root, which the parser keeps outside the body", `<!-- note -->${frame("")}`, "comments"],
    ["a comment after the root", `${frame("")}<!-- note -->`, "comments"],
    ["a style before the root, which the parser keeps in the head", `<style>a{}</style>${frame("")}`, "content outside <mjml>"],
    ["an attribute on <html>", `<html lang="en">${frame("")}</html>`, "content outside <mjml>"],
    ["an attribute on <body>", `<body class="x">${frame("")}</body>`, "content outside <mjml>"],
    ["an element it does not know", frame(`        <mj-spacer height="20px" />`), "<mj-spacer> is not supported"],
    ["a raw HTML block (a migrated HTML template)", frame("        <mj-raw><p>x</p></mj-raw>"), "<mj-raw> is not supported"],
    ["a second column", frame("").replace("</mj-column>", "</mj-column><mj-column></mj-column>"), "one plain <mj-column>"],
    ["a column with attributes", frame("").replace("<mj-column>", '<mj-column width="50%">'), "one plain <mj-column>"],
    ["a second section", frame("").replace("</mj-section>", "</mj-section><mj-section></mj-section>"), "more than one section"],
    ["no section", frame("").replace(/<mj-section[\s\S]*<\/mj-section>/, ""), "more than one section"],
    ["a section with a background picture", frame("").replace('padding="24px"', 'padding="24px" background-url="https://example.com/a.jpg"'), "<mj-section> has background-url"],
    ["a section with other padding", frame("").replace('padding="24px"', 'padding="40px"'), "<mj-section> has custom colours or padding"],
    ["a body with other colours", frame("").replace("#f4f4f4", "#000000"), "<mj-body> has custom colours or width"],
    ["a custom head", frame("").replace('color="#333333"', 'color="#111111"'), "a custom <mj-head>"],
    ["a head with a style", frame("").replace("</mj-head>", "<mj-style>a{}</mj-style></mj-head>"), "a custom <mj-head>"],
    ["no head", frame("").replace(/<mj-head>[\s\S]*<\/mj-head>/, ""), "it has no font and text size settings at the top"],
    ["no body", frame("").replace(/<mj-body[\s\S]*<\/mj-body>/, ""), "there is no <mj-body>"],
    ["something else beside head and body", frame("").replace("</mjml>", "<mj-style>a{}</mj-style></mjml>"), "<mj-style> is not supported here"],
    ["text outside a block", frame("").replace("<mj-column>", "<mj-column>stray"), "text outside a block"],
    ["a foreign tag in a text", frame("        <mj-text>a <span>b</span></mj-text>"), "<mj-text> contains <span>"],
    ["a style on a mark", frame('        <mj-text><b style="color:red">b</b></mj-text>'), "<b> has style"],
    ["a link target", frame('        <mj-text><a href="#" target="_blank">b</a></mj-text>'), "<a> has target"],
    ["a link without an address", frame("        <mj-text><a>b</a></mj-text>"), "<a> has no href"],
    ["a list inside bold text", frame("        <mj-text><b><ul><li>a</li></ul></b></mj-text>"), "a list inside bold"],
    ["a list with an attribute", frame('        <mj-text><ul class="x"><li>a</li></ul></mj-text>'), "<ul> has class"],
    ["a list item with an attribute", frame('        <mj-text><ul><li class="x">a</li></ul></mj-text>'), "<li> has class"],
    ["words between list items", frame("        <mj-text><ul>stray<li>a</li></ul></mj-text>"), "something other than list items"],
    ["something else than an item in a list", frame("        <mj-text><ul><b>a</b></ul></mj-text>"), "something other than list items"],
    ["an empty list", frame("        <mj-text><ul> </ul></mj-text>"), "an empty list"],
    ["a list item outside a list", frame("        <mj-text><li>a</li></mj-text>"), "<mj-text> contains <li>"],
    ["markup in a button", frame("        <mj-button><b>x</b></mj-button>"), "<mj-button> contains markup"],
    ["content in an image", frame("        <mj-image>x</mj-image>"), "<mj-image> has content"],
    ["content in a divider", frame("        <mj-divider><b>x</b></mj-divider>"), "<mj-divider> has content"],
    ["bold written around a link, which Write would write the other way round", frame('        <mj-text><b><a href="#">x</a></b></mj-text>'), "The visual editor would change <mj-text>"],
    ["bold inside bold", frame("        <mj-text><b><b>x</b></b></mj-text>"), "The visual editor would change <mj-text>"],
    ["bold written in two pieces, which Write would write as one", frame("        <mj-text><b>a</b><b>b</b></mj-text>"), "The visual editor would change <mj-text>"],
    ["a tag that is never closed", "<mjml><mj-head", "there is no <mj-body>"],
  ];

  it.each(cases)("%s", (_name, src, reason) => {
    expect(reasonOf(src)).toContain(reason);
  });

  it("names the element it would change and nothing of what is in it (its text, its attribute values)", () => {
    const src = frame('        <mj-text align="alex@example.com"><b><b>Write to alex@example.com</b></b></mj-text>');
    expect(reasonOf(src)).toBe("The visual editor would change <mj-text>");
  });

  // To an HTML parser `<alex@example.com>` is a tag and `alex@example.com="x"` an attribute, and neither is repeated in a reason.
  const odd: ReadonlyArray<[string, string, string]> = [
    ["a tag in a text", frame("        <mj-text>Write to <alex@example.com></mj-text>"), "<mj-text> contains a tag with an unusual name"],
    ["an attribute on a mark", frame('        <mj-text><b alex@example.com="x">b</b></mj-text>'), "<b> has an attribute with an unusual name"],
    ["an attribute on a list", frame('        <mj-text><ul alex@example.com="x"><li>a</li></ul></mj-text>'), "<ul> has an attribute with an unusual name"],
    ["an attribute on a list item", frame('        <mj-text><ul><li alex@example.com="x">a</li></ul></mj-text>'), "<li> has an attribute with an unusual name"],
    ["a block", frame("        <alex@example.com></alex@example.com>"), "a tag with an unusual name is not supported"],
    ["a part beside head and body", frame("").replace("</mjml>", "<alex@example.com></alex@example.com></mjml>"), "a tag with an unusual name is not supported here"],
    ["an attribute on the section", frame("").replace('padding="24px"', 'padding="24px" alex@example.com="x"'), "<mj-section> has an attribute with an unusual name"],
  ];

  it.each(odd)("leaves a name that does not look like one out of the reason: %s", (_name, src, reason) => {
    expect(reasonOf(src)).toBe(reason);
  });

  it("lets an error that is not a refusal through", () => {
    vi.stubGlobal(
      "DOMParser",
      class {
        parseFromString(): never {
          throw new Error("no parser");
        }
      },
    );
    expect(() => parseMailMjml(frame(""))).toThrow("no parser");
  });
});

describe("the MJML Write writes", () => {
  it("escapes a text and an attribute, and keeps one mark open across the pieces that share it", () => {
    const doc: MailDoc = {
      type: "doc",
      content: [
        {
          type: "mailText",
          attrs: { mj: {} },
          content: [
            {
              type: "paragraph",
              content: [
                text('a<b&c>d"e'),
                text("x", [{ type: "bold" }]),
                variable("event_name", [{ type: "bold" }, { type: "link", attrs: { href: 'https://example.com/?a=1&b="2"' } }]),
                text("y", [{ type: "link", attrs: { href: 'https://example.com/?a=1&b="2"' } }]),
                { type: "hardBreak", marks: [{ type: "italic" }] },
                text("z", [{ type: "italic" }, { type: "bold" }]),
              ],
            },
          ],
        },
      ],
    };
    expect(mailDocToMjml(doc)).toContain(
      'a&lt;b&amp;c&gt;d"e<strong>x</strong><a href="https://example.com/?a=1&amp;b=&quot;2&quot;"><strong>{{event_name}}</strong>y</a><em><br /></em><strong><em>z</em></strong>',
    );
  });

  it("writes two paragraphs of one block as two lines", () => {
    const doc: MailDoc = {
      type: "doc",
      content: [
        {
          type: "mailText",
          attrs: { mj: {} },
          content: [
            { type: "paragraph", content: [text("one")] },
            { type: "paragraph", content: [text("two")] },
            { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [text("a")] }] }] },
          ],
        },
      ],
    };
    expect(mailDocToMjml(doc)).toContain("one<br />two<ul><li>a</li></ul>");
  });

  it("writes a new block of every kind so that Write opens it again", () => {
    const kinds: MailBlockKind[] = ["text", "button", "image", "divider"];
    const doc: MailDoc = { type: "doc", content: kinds.map(newMailBlock) };
    expect(parseMailMjml(mailDocToMjml(doc))).toEqual({ ok: true, doc });
  });
});

describe("the kind of a text block", () => {
  it("reads title, small text and text from the attributes", () => {
    expect(mailTextKind(MAIL_PRESET.title)).toBe("title");
    expect(mailTextKind(MAIL_PRESET.small)).toBe("small");
    expect(mailTextKind(MAIL_PRESET.text)).toBe("text");
    expect(mailTextKind({ "font-size": "22px" })).toBe("text");
    expect(mailTextKind({ "font-size": "14px", color: "#000000" })).toBe("text");
  });

  it("changes only the attributes a kind owns", () => {
    const mj = { align: "right", "font-size": "18px", color: "#123456", "padding-left": "8px", "css-class": "keep" };
    expect(withMailTextKind(mj, "title")).toEqual({ "padding-left": "8px", "css-class": "keep", ...MAIL_PRESET.title });
    expect(withMailTextKind(MAIL_PRESET.title, "text")).toEqual(MAIL_PRESET.text);
  });

  it("centres and un-centres", () => {
    expect(withMailCentered({ "padding-top": "4px", align: "right" }, true)).toEqual({ "padding-top": "4px", align: "center" });
    expect(withMailCentered({ "padding-top": "4px", align: "center" }, false)).toEqual({ "padding-top": "4px" });
  });
});

describe("the pieces the Write view builds from text and markup", () => {
  it("reads plain text with its {{variables}} as pieces of their own", () => {
    expect(mailTextNodes("Hi {{first_name}}, welcome")).toEqual([
      { type: "text", text: "Hi " },
      { type: "variable", attrs: { name: "first_name" } },
      { type: "text", text: ", welcome" },
    ]);
    expect(mailTextNodes("")).toEqual([]);
    expect(mailTextNodes("{{Not A Name}}")).toEqual([{ type: "text", text: "{{Not A Name}}" }]);
  });

  it("reads the markup an Insert variable chip gives as the blocks it makes", () => {
    expect(mailBlocksFromMarkup('<mj-image src="{{qr_image_url}}" alt="" width="200px" />')).toEqual([
      { type: "mailImage", attrs: { mj: { src: "{{qr_image_url}}", alt: "", width: "200px" } } },
    ]);
    // `$&` and the like in the markup are text, not something to substitute.
    expect(mailBlocksFromMarkup('<mj-image src="{{a}}" alt="$&" />')).toEqual([{ type: "mailImage", attrs: { mj: { src: "{{a}}", alt: "$&" } } }]);
  });

  it("gives no blocks for markup Write cannot show, and none for no markup", () => {
    expect(mailBlocksFromMarkup("<mj-spacer />")).toBeNull();
    expect(mailBlocksFromMarkup("")).toEqual([]);
  });
});
