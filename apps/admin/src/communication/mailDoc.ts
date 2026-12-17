/**
 * The Write view's model of a mail template: the blocks of ONE section with ONE column, in the JSON shape the Tiptap editor
 * holds, and the two conversions between it and MJML.
 *
 * Write never cleans MJML (MJML is open-ended, so a silent clean changes how the mail looks). It opens only MJML it can write
 * back unchanged: `parseMailMjml` refuses everything else with the reason, and the MJML stays as typed. A block keeps every
 * attribute it was written with; the toolbar changes only the ones it sets.
 */

export type MailAttrs = Record<string, string>;

export type MailMark = { type: "bold" } | { type: "italic" } | { type: "link"; attrs: { href: string } };
type Marked = { marks?: MailMark[] };
export type MailInline =
  | ({ type: "text"; text: string } & Marked)
  | ({ type: "variable"; attrs: { name: string } } & Marked)
  | ({ type: "hardBreak" } & Marked);

export interface MailParagraph {
  type: "paragraph";
  content?: MailInline[];
}
export interface MailListItem {
  type: "listItem";
  content: MailTextChild[];
}
export interface MailBulletList {
  type: "bulletList";
  content: MailListItem[];
}
export type MailTextChild = MailParagraph | MailBulletList;

export interface MailTextBlock {
  type: "mailText";
  attrs: { mj: MailAttrs };
  content: MailTextChild[];
}
export interface MailButtonBlock {
  type: "mailButton";
  attrs: { mj: MailAttrs; label: string };
}
export interface MailImageBlock {
  type: "mailImage";
  attrs: { mj: MailAttrs };
}
export interface MailDividerBlock {
  type: "mailDivider";
  attrs: { mj: MailAttrs };
}
export type MailBlock = MailTextBlock | MailButtonBlock | MailImageBlock | MailDividerBlock;

export interface MailDoc {
  type: "doc";
  content: MailBlock[];
}

export type MailParseResult = { ok: true; doc: MailDoc } | { ok: false; reason: string };

/** The attributes a new block starts with (the look of the built-in templates). */
export const MAIL_PRESET = {
  title: { align: "center", "font-size": "22px", "font-weight": "bold", "padding-bottom": "8px" },
  text: { "padding-bottom": "16px" },
  small: { align: "center", "font-size": "14px", color: "#666666", "padding-top": "16px" },
  button: {
    href: "https://example.com",
    "background-color": "#206bc4",
    color: "#ffffff",
    "font-size": "16px",
    "inner-padding": "12px 24px",
    "border-radius": "4px",
  },
  image: { src: "{{logo_url}}", alt: "", width: "200px", height: "200px", "padding-top": "24px", "padding-bottom": "8px" },
  divider: { "border-width": "1px", "border-color": "#e5e7eb", padding: "16px 0" },
} as const satisfies Record<string, MailAttrs>;

// The frame every built-in template is written in. Write handles this frame around the blocks and nothing else.
const HEAD_ALL: MailAttrs = { "font-family": "Arial, Helvetica, sans-serif" };
const HEAD_TEXT: MailAttrs = { "font-size": "16px", "line-height": "24px", color: "#333333" };
const BODY: MailAttrs = { "background-color": "#f4f4f4", width: "600px" };
const SECTION: MailAttrs = { "background-color": "#ffffff", padding: "24px" };

const ELEMENT = 1;
const TEXT = 3;
const INDENT = "        ";
/** What an HTML parser collapses: a space, tab, line break, carriage return and form feed, and not a no-break space. */
const HTML_SPACE = /[ \t\n\r\f]+/g;
// A text is collapsed before its ends are trimmed, so one space is all that can be left at an end.
const LEADING = /^ /;
const TRAILING = / $/;
/** The nesting order of marks: a link outside, then bold, then italics (the order the editor's schema ranks them in). */
const MARK_ORDER = ["link", "bold", "italic"];

// ---------------------------------------------------------------- the blocks ---

export type MailTextKind = "title" | "text" | "small";

export function mailTextKind(mj: MailAttrs): MailTextKind {
  if (mj["font-size"] === "22px" && mj["font-weight"] === "bold") return "title";
  if (mj["font-size"] === "14px" && mj.color === "#666666") return "small";
  return "text";
}

const KIND_ATTRIBUTES = new Set(["align", "font-size", "font-weight", "color", "padding-top", "padding-bottom"]);

/** The attributes of a text block turned into another kind: its preset replaces the few attributes a kind owns, the rest stays. */
export function withMailTextKind(mj: MailAttrs, kind: MailTextKind): MailAttrs {
  const kept = Object.fromEntries(Object.entries(mj).filter(([name]) => !KIND_ATTRIBUTES.has(name)));
  return { ...kept, ...MAIL_PRESET[kind] };
}

export function withMailCentered(mj: MailAttrs, centered: boolean): MailAttrs {
  const next: MailAttrs = { ...mj };
  delete next.align;
  return centered ? { ...next, align: "center" } : next;
}

export type MailBlockKind = "text" | "button" | "image" | "divider";

export function newMailBlock(kind: MailBlockKind): MailBlock {
  switch (kind) {
    case "text":
      return { type: "mailText", attrs: { mj: { ...MAIL_PRESET.text } }, content: [{ type: "paragraph" }] };
    case "button":
      return { type: "mailButton", attrs: { mj: { ...MAIL_PRESET.button }, label: "Button" } };
    case "image":
      return { type: "mailImage", attrs: { mj: { ...MAIL_PRESET.image } } };
    case "divider":
      return { type: "mailDivider", attrs: { mj: { ...MAIL_PRESET.divider } } };
  }
}

// ------------------------------------------------------------------- MJML out ---

function escapeText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\u00a0", "&nbsp;");
}

function escapeAttribute(value: string): string {
  return escapeText(value).replaceAll('"', "&quot;");
}

function attributeText(attrs: MailAttrs): string {
  return Object.entries(attrs)
    .map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`)
    .join("");
}

function markKey(mark: MailMark): string {
  return mark.type === "link" ? `link:${mark.attrs.href}` : mark.type;
}

function inMarkOrder(marks: readonly MailMark[]): MailMark[] {
  return [...marks].sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type));
}

function openTag(mark: MailMark): string {
  if (mark.type === "link") return `<a href="${escapeAttribute(mark.attrs.href)}">`;
  return mark.type === "bold" ? "<strong>" : "<em>";
}

function closeTag(mark: MailMark): string {
  if (mark.type === "link") return "</a>";
  return mark.type === "bold" ? "</strong>" : "</em>";
}

function inlineHtml(nodes: readonly MailInline[]): string {
  let out = "";
  let open: MailMark[] = [];
  for (const node of nodes) {
    const marks = inMarkOrder(node.marks ?? []);
    const openKeys = open.map(markKey);
    const keys = marks.map(markKey);
    // The marks the line before shares with this piece stay open, so one bold word is one <strong>.
    let keep = 0;
    while (keep < keys.length && keep < openKeys.length && keys.at(keep) === openKeys.at(keep)) keep += 1;
    for (const mark of open.slice(keep).reverse()) out += closeTag(mark);
    for (const mark of marks.slice(keep)) out += openTag(mark);
    open = marks;
    if (node.type === "text") out += escapeText(node.text);
    else if (node.type === "variable") out += `{{${node.attrs.name}}}`;
    else out += "<br />";
  }
  for (const mark of open.reverse()) out += closeTag(mark);
  return out;
}

function childrenHtml(children: readonly MailTextChild[]): string {
  let out = "";
  let previous: MailTextChild | undefined;
  for (const child of children) {
    // Two paragraphs in one block are two lines of it.
    if (previous?.type === "paragraph" && child.type === "paragraph") out += "<br />";
    out += child.type === "paragraph" ? inlineHtml(child.content ?? []) : listHtml(child);
    previous = child;
  }
  return out;
}

function itemHtml(item: MailListItem): string {
  return `<li>${childrenHtml(item.content)}</li>`;
}

function listHtml(list: MailBulletList): string {
  return `<ul>${list.content.map(itemHtml).join("")}</ul>`;
}

function blockLines(block: MailBlock): string[] {
  const { mj } = block.attrs;
  if (block.type === "mailText") {
    const html = childrenHtml(block.content);
    return html === ""
      ? [`${INDENT}<mj-text${attributeText(mj)}></mj-text>`]
      : [`${INDENT}<mj-text${attributeText(mj)}>`, `${INDENT}  ${html}`, `${INDENT}</mj-text>`];
  }
  if (block.type === "mailButton") {
    return block.attrs.label === ""
      ? [`${INDENT}<mj-button${attributeText(mj)}></mj-button>`]
      : [`${INDENT}<mj-button${attributeText(mj)}>`, `${INDENT}  ${escapeText(block.attrs.label)}`, `${INDENT}</mj-button>`];
  }
  return [`${INDENT}<${block.type === "mailImage" ? "mj-image" : "mj-divider"}${attributeText(mj)} />`];
}

/** The MJML of a document: the standard frame around its blocks, one element to a line. */
export function mailDocToMjml(doc: MailDoc): string {
  return [
    "<mjml>",
    "  <mj-head>",
    "    <mj-attributes>",
    `      <mj-all${attributeText(HEAD_ALL)} />`,
    `      <mj-text${attributeText(HEAD_TEXT)} />`,
    "    </mj-attributes>",
    "  </mj-head>",
    `  <mj-body${attributeText(BODY)}>`,
    `    <mj-section${attributeText(SECTION)}>`,
    "      <mj-column>",
    ...doc.content.flatMap(blockLines),
    "      </mj-column>",
    "    </mj-section>",
    "  </mj-body>",
    "</mjml>",
  ].join("\n");
}

// -------------------------------------------------------------------- MJML in ---

class Refusal extends Error {}

function refuse(reason: string): never {
  throw new Refusal(reason);
}

// A reason names a tag or an attribute and never what the author wrote: to an HTML parser `<alex@example.com>` is a tag, and a
// text or an attribute value can be anything. A name that does not look like a name is left out.
const PLAIN_NAME = /^[a-z][a-z0-9-]*$/i;
const tagIn = (name: string): string => (PLAIN_NAME.test(name) ? `<${name}>` : "a tag with an unusual name");
const attributeIn = (name: string): string => (PLAIN_NAME.test(name) ? name : "an attribute with an unusual name");

/** The index after the `>` that ends the tag whose name ends at `from`, a `>` inside quotes not counted. */
function tagEnd(src: string, from: number): number {
  let quote = "";
  for (let at = from; at < src.length; at += 1) {
    const char = src.charAt(at);
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") quote = char;
    else if (char === ">") return at + 1;
  }
  return src.length;
}

/**
 * `<mj-image src="a" />` becomes `<mj-image src="a"></mj-image>`: an HTML parser (as forgiving as MJML itself about `<br>` and
 * `&nbsp;`) takes the slash of a tag it does not know for nothing, and would nest everything after it.
 */
function closeSelfClosingMjTags(src: string): string {
  let out = "";
  let at = 0;
  while (at < src.length) {
    const open = src.indexOf("<", at);
    if (open < 0) break;
    out += src.slice(at, open);
    const name = /^<([a-z][a-z0-9-]*)/i.exec(src.slice(open, open + 40))?.[1];
    if (name === undefined) {
      out += "<";
      at = open + 1;
      continue;
    }
    const end = tagEnd(src, open + 1 + name.length);
    const tag = src.slice(open, end);
    const selfClosing = /^mj(?:ml|-[a-z-]+)$/i.test(name) && /\/\s*>$/.test(tag);
    out += selfClosing ? `${tag.replace(/\/\s*>$/, ">")}</${name}>` : tag;
    at = end;
  }
  return out + src.slice(at);
}

function parseMarkup(src: string): HTMLElement {
  return new DOMParser().parseFromString(closeSelfClosingMjTags(src), "text/html").body;
}

function attributesOf(el: Element): MailAttrs {
  return Object.fromEntries(Array.from(el.attributes, (attribute) => [attribute.name, attribute.value]));
}

function hasAttributes(el: Element, expected: MailAttrs): boolean {
  const actual = attributesOf(el);
  const names = Object.keys(expected);
  return Object.keys(actual).length === names.length && names.every((name) => actual[name] === expected[name]);
}

const isText = (node: Node): node is Text => node.nodeType === TEXT;

function hasStrayText(el: Element): boolean {
  return Array.from(el.childNodes).some((node) => isText(node) && /\S/.test(node.data));
}

const collapse = (value: string): string => value.replace(HTML_SPACE, " ");

/** What an inner HTML means once the spelling is set aside: b and strong, i and em, and the space around a line break or a list. */
function meaning(html: string): string {
  return collapse(html)
    .replace(/<(\/?)strong>/g, "<$1b>")
    .replace(/<(\/?)em>/g, "<$1i>")
    .replace(/ ?(<br>|<\/?ul>|<\/?li>) ?/g, "$1")
    .trim();
}

/** The line one element stands for: its name, its attributes in a fixed order, and for a text or a button what is inside. */
function lineOf(name: string, attrs: MailAttrs, inner?: string): string {
  const list = Object.entries(attrs)
    .map(([key, value]) => ` ${key}=${value}`)
    .sort((a, b) => a.localeCompare(b))
    .join("");
  const tail = inner === undefined ? "" : ` | ${inner}`;
  return `${name}${list}${tail}`;
}

/** One line per element. Two MJML texts that give the same lines are the same mail. */
function elementLines(root: Element): string[] {
  const lines: string[] = [];
  const walk = (el: Element) => {
    const leaf = el.localName === "mj-text" || el.localName === "mj-button";
    lines.push(lineOf(el.localName, attributesOf(el), leaf ? meaning(el.innerHTML) : undefined));
    if (!leaf) Array.from(el.children).forEach(walk);
  };
  walk(root);
  return lines;
}

function isStandardHead(head: Element): boolean {
  const standard = ["mj-head", "mj-attributes", lineOf("mj-all", HEAD_ALL), lineOf("mj-text", HEAD_TEXT, "")];
  return elementLines(head).join("\n") === standard.join("\n");
}

function withMarks<T extends MailInline>(node: T, marks: MailMark[]): T {
  return marks.length > 0 ? { ...node, marks } : node;
}

function withMark(marks: MailMark[], mark: MailMark): MailMark[] {
  return marks.some((existing) => existing.type === mark.type) ? marks : inMarkOrder([...marks, mark]);
}

function textNodes(value: string, marks: MailMark[]): MailInline[] {
  // The split keeps the {{name}} tokens at the odd places: each becomes a variable, the rest stays text.
  const nodes: MailInline[] = [];
  value.split(/(\{\{[a-z][a-z0-9_]*\}\})/).forEach((part, index) => {
    if (part === "") return;
    nodes.push(index % 2 === 1 ? withMarks({ type: "variable", attrs: { name: part.slice(2, -2) } }, marks) : withMarks({ type: "text", text: part }, marks));
  });
  return nodes;
}

/** A piece of plain text as the editor holds it: its `{{variables}}` are pieces of their own. */
export function mailTextNodes(value: string): MailInline[] {
  return textNodes(value, []);
}

const INLINE_TAGS = new Set(["br", "b", "strong", "i", "em", "a"]);

function inlineNodes(node: Node, marks: MailMark[]): MailInline[] {
  if (isText(node)) return textNodes(collapse(node.data), marks);
  const el = node as Element;
  const name = el.localName;
  if (name === "ul") return refuse("a list inside bold, italic or link text");
  if (!INLINE_TAGS.has(name)) return refuse(`<mj-text> contains ${tagIn(name)}`);
  const extra = Array.from(el.attributes).find((attribute) => !(name === "a" && attribute.name === "href"));
  if (extra) return refuse(`<${name}> has ${attributeIn(extra.name)}`);
  if (name === "br") return [withMarks({ type: "hardBreak" }, marks)];
  let mark: MailMark;
  if (name === "a") {
    const href = el.getAttribute("href");
    if (href === null) return refuse("<a> has no href");
    mark = { type: "link", attrs: { href } };
  } else mark = { type: name === "i" || name === "em" ? "italic" : "bold" };
  const inner = withMark(marks, mark);
  return Array.from(el.childNodes).flatMap((child) => inlineNodes(child, inner));
}

/** Trims a line of a text: its two ends and the space around a line break. */
function settleLine(nodes: MailInline[]): MailInline[] {
  nodes.forEach((node, index) => {
    if (node.type !== "text") return;
    if (index === 0 || nodes.at(index - 1)?.type === "hardBreak") node.text = node.text.replace(LEADING, "");
    if (index === nodes.length - 1 || nodes.at(index + 1)?.type === "hardBreak") node.text = node.text.replace(TRAILING, "");
  });
  return nodes.filter((node) => node.type !== "text" || node.text !== "");
}

function listFrom(ul: Element): MailBulletList {
  const extra = ul.attributes.item(0);
  if (extra) refuse(`<ul> has ${attributeIn(extra.name)}`);
  const items: MailListItem[] = [];
  for (const child of Array.from(ul.childNodes)) {
    if (isText(child) && !/\S/.test(child.data)) continue;
    if (child.nodeType !== ELEMENT || (child as Element).localName !== "li") refuse("<ul> contains something other than list items");
    const li = child as Element;
    const attribute = li.attributes.item(0);
    if (attribute) refuse(`<li> has ${attributeIn(attribute.name)}`);
    const content = textChildren(li);
    // An item starts with a paragraph, even when its text is a list of its own.
    items.push({ type: "listItem", content: content.at(0)?.type === "paragraph" ? content : [{ type: "paragraph" }, ...content] });
  }
  if (items.length === 0) refuse("an empty list");
  return { type: "bulletList", content: items };
}

/** The lines of text and the lists inside a text block or a list item, in the order they are written. */
function textChildren(parent: Element): MailTextChild[] {
  const out: MailTextChild[] = [];
  let line: MailInline[] = [];
  const flush = () => {
    const content = settleLine(line);
    line = [];
    if (content.length > 0) out.push({ type: "paragraph", content });
  };
  for (const child of Array.from(parent.childNodes)) {
    if (child.nodeType === ELEMENT && (child as Element).localName === "ul") {
      flush();
      out.push(listFrom(child as Element));
    } else line.push(...inlineNodes(child, []));
  }
  flush();
  return out.length > 0 ? out : [{ type: "paragraph" }];
}

function blockFrom(el: Element): MailBlock {
  const mj = attributesOf(el);
  switch (el.localName) {
    case "mj-text":
      return { type: "mailText", attrs: { mj }, content: textChildren(el) };
    case "mj-button":
      if (el.children.length > 0) return refuse("<mj-button> contains markup");
      // Only the spaces a parser collapses are trimmed: `trim()` would take a no-break space off the label too, which is the person's.
      return { type: "mailButton", attrs: { mj, label: collapse(el.textContent).replace(LEADING, "").replace(TRAILING, "") } };
    case "mj-image":
    case "mj-divider":
      if (el.children.length > 0 || hasStrayText(el)) return refuse(`<${el.localName}> has content`);
      return { type: el.localName === "mj-image" ? "mailImage" : "mailDivider", attrs: { mj } };
    default:
      return refuse(`${tagIn(el.localName)} is not supported`);
  }
}

function docFrom(src: string): { doc: MailDoc; root: Element } {
  const body = parseMarkup(src.trim());
  const page = body.ownerDocument;
  const root = body.firstElementChild;
  if (root?.localName !== "mjml" || body.children.length !== 1 || hasStrayText(body)) return refuse("the root element is not <mjml>");
  if (page.doctype) return refuse("it has a <!DOCTYPE>, which the visual editor would drop");
  // The whole page, not the body: the parser puts a comment that stands before <mjml> outside the body, and it is dropped just the same.
  if (page.createTreeWalker(page, NodeFilter.SHOW_COMMENT).nextNode()) return refuse("it has comments, which the visual editor would drop");
  // Only <mjml> is written back. What stands before it (a <style> or a <title>) lands in the head, and an attribute of <html> or <body> stays on them.
  if (page.head.hasChildNodes() || page.documentElement.attributes.length > 0 || body.attributes.length > 0) return refuse("it has content outside <mjml>, which the visual editor would drop");
  const parts = Array.from(root.children);
  const head = parts.find((part) => part.localName === "mj-head");
  const main = parts.find((part) => part.localName === "mj-body");
  const other = parts.find((part) => part !== head && part !== main);
  if (other) return refuse(`${tagIn(other.localName)} is not supported here`);
  if (!main) return refuse("there is no <mj-body>");
  if (!head) return refuse("it has no font and text size settings at the top");
  if (!isStandardHead(head)) return refuse("a custom <mj-head> (fonts, colours or styles)");
  if (!hasAttributes(main, BODY)) return refuse("<mj-body> has custom colours or width");
  const sections = Array.from(main.children);
  const [section] = sections;
  if (sections.length !== 1 || section?.localName !== "mj-section") return refuse("more than one section (the visual editor handles one section with one column)");
  if (!hasAttributes(section, SECTION)) {
    const extra = Object.keys(attributesOf(section)).find((name) => !Object.hasOwn(SECTION, name));
    return refuse(`<mj-section> has ${extra === undefined ? "custom colours or padding" : attributeIn(extra)}`);
  }
  const columns = Array.from(section.children);
  const [column] = columns;
  if (columns.length !== 1 || column?.localName !== "mj-column" || column.attributes.length > 0) return refuse("The visual editor handles one plain <mj-column>");
  if ([root, main, section, column].some(hasStrayText)) return refuse("there is text outside a block");
  return { doc: { type: "doc", content: Array.from(column.children, blockFrom) }, root };
}

/**
 * The document of an MJML text, or the reason Write cannot show it. The answer is `ok` only when writing the document back
 * gives the same mail: every element, attribute and word of the source is in what `mailDocToMjml` writes, whatever the
 * indentation, the order of the attributes or the way a tag is closed.
 */
export function parseMailMjml(src: string): MailParseResult {
  try {
    const { doc, root } = docFrom(src);
    // Each block of the source is one block of the document, so both texts have the same elements, line for line.
    // (mailDocToMjml always starts with <mjml>, so the root is there.)
    const now = elementLines(parseMarkup(mailDocToMjml(doc)).firstElementChild as Element);
    for (const [at, line] of elementLines(root).entries()) {
      // Names the element and nothing of what is in it: a line holds the text and the attribute values of the template.
      if (line !== now.at(at)) return refuse(`The visual editor would change ${tagIn(line.slice(0, line.search(/ |$/)))}`);
    }
    return { ok: true, doc };
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, reason: error.message };
    throw error;
  }
}

/**
 * The blocks that a few MJML elements make on their own, such as the image an Insert variable chip gives, or `null` when Write
 * cannot show them. They are read the way a template is, in the standard frame.
 */
export function mailBlocksFromMarkup(markup: string): MailBlock[] | null {
  const frame = mailDocToMjml({ type: "doc", content: [] }).replace("<mj-column>\n      </mj-column>", () => `<mj-column>${markup}</mj-column>`);
  const result = parseMailMjml(frame);
  return result.ok ? result.doc.content : null;
}
