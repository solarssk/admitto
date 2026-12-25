/**
 * The one door for the HTML of a legal text (SEC-17). An organiser's editor sends HTML; it is cleaned
 * here, once, on save, and only the cleaned markup is ever stored or served. The page that serves it
 * adds a second layer (the zero-script headers of the ticket page), but this list is the first.
 *
 * Allowlist, not blocklist: a tag or attribute that is not named below is gone (its text stays, apart
 * from the containers listed in NON_TEXT_TAGS, whose text is not content). There is no `style`,
 * `class`, `id`, `on*`, image, form or frame. A table is kept (table, thead, tbody, tr, th, td) when it
 * is well formed (see tablesAreWellFormed) and flattened to its text when it is not. The only attributes
 * are `href` on a link, and a small whole number of `colspan` and `rowspan` on a cell. An `href` is kept
 * only when it is an absolute http, https or mailto URL.
 *
 * Server side only: `sanitize-html` must never reach the admin bundle (apps/admin does not import
 * this file).
 *
 * One rule about the library: nothing here renames a tag inside sanitize-html (no `transformTags`
 * that changes a name). When a renamed tag is dropped, sanitize-html keeps its rename in a table that
 * is not cleared, and the next tag that closes at the same depth is closed with the wrong name; the
 * text around a link that was refused (a `tel:` link, a Word bookmark) came out restructured. Tags
 * are folded afterwards, on the library's own canonical output (foldTags).
 */
import sanitizeHtml from "sanitize-html";
import { toDatabaseText } from "@admitto/shared";

/** The only elements that survive. Headings start at h2: the page itself carries the one h1. */
export const LEGAL_HTML_ALLOWED_TAGS = [
  "p",
  "br",
  "hr",
  "h2",
  "h3",
  "h4",
  "strong",
  "em",
  "ul",
  "ol",
  "li",
  "blockquote",
  "a",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
] as const;

/** The elements that make a table: the part of the allowlist that is dropped, with its text kept, when a table is not well formed. */
export const LEGAL_HTML_TABLE_TAGS: ReadonlySet<string> = new Set(["table", "thead", "tbody", "tr", "th", "td"]);

/** The most columns or rows a cell may span. */
const MAX_CELL_SPAN = 20;

/** What an editor's commands and a pasted page use for the same things, and what each becomes. */
export const LEGAL_HTML_FOLDED_TAGS: ReadonlyMap<string, string> = new Map([
  ["h1", "h2"],
  ["h5", "h4"],
  ["h6", "h4"],
  ["b", "strong"],
  ["i", "em"],
]);

/** The only URL schemes of a link. Relative and protocol-relative references are dropped too. */
export const LEGAL_HTML_ALLOWED_SCHEMES = ["http", "https", "mailto"] as const;

/** Elements whose content is not text to read: dropped with their text, not unwrapped. The first five
 * are sanitize-html's own default; the rest are containers a pasted page brings along. */
const NON_TEXT_TAGS = [
  "script",
  "style",
  "textarea",
  "option",
  "xmp",
  "noscript",
  "template",
  "iframe",
  "object",
  "embed",
  "noembed",
  "noframes",
  "title",
  "head",
  "svg",
  "math",
];

/** Deeper than any real text; what is nested beyond it is unwrapped. */
const MAX_NESTING = 12;

/** Cleaning is repeated until the markup stops changing; no input seen so far needs more than three. */
const MAX_PASSES = 4;

const ALLOWED_PROTOCOLS: ReadonlySet<string> = new Set(LEGAL_HTML_ALLOWED_SCHEMES.map((scheme) => `${scheme}:`));

/** The link in the form the browser will read it, or null when it must not be a link. Parsing with
 * the URL standard (as a browser does) strips the tabs, newlines and spaces that hide a
 * `java\tscript:` scheme, and the serialised form is what is stored, so the stored URL means the
 * same to the next parser as to this one. A reference without a scheme does not parse and is dropped. */
function safeHref(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) return null;
  // https://trusted.example@elsewhere.example reads as a link to the first and goes to the second.
  if (url.username !== "" || url.password !== "") return null;
  return url.href;
}

/** A link keeps its name and gets nothing but a safe `href`. One that has none is removed by
 * `exclusiveFilter` below, and its text stays. */
const transformLink: sanitizeHtml.Transformer = (tagName, attribs) => {
  const href = safeHref(attribs["href"]);
  const attributes: sanitizeHtml.Attributes = href === null ? {} : { href };
  return { tagName, attribs: attributes };
};

/** A link inside a link is not valid HTML. A browser repairs it by closing the outer link first, so
 * the markup it ends up with is not the markup that was cleaned: exactly the disagreement between a
 * sanitiser's parser and a browser that bypasses sanitisers. The inner link loses its `href` here
 * and is removed with the other links that are not links. Counted per call, so the state is new
 * every time. */
function withoutNestedLinks(): Pick<sanitizeHtml.IOptions, "onOpenTag" | "onCloseTag"> {
  let open = 0;
  return {
    onOpenTag: (name, attribs) => {
      if (name !== "a") return;
      if (open > 0) delete attribs["href"];
      open += 1;
    },
    onCloseTag: (name) => {
      if (name === "a" && open > 0) open -= 1;
    },
  };
}

/** A cell keeps `colspan` and `rowspan` only when they are a whole number from 2 to 20, written in digits (1 is what a cell spans anyway). */
const transformCell: sanitizeHtml.Transformer = (tagName, attribs) => {
  const attributes: sanitizeHtml.Attributes = {};
  for (const name of ["colspan", "rowspan"] as const) {
    const value = attribs[name];
    if (value !== undefined && /^[1-9]\d?$/.test(value) && Number(value) >= 2 && Number(value) <= MAX_CELL_SPAN) attributes[name] = value;
  }
  return { tagName, attribs: attributes };
};

const OPTIONS: sanitizeHtml.IOptions = {
  // What is let through here includes the tags foldTags then renames.
  allowedTags: [...LEGAL_HTML_ALLOWED_TAGS, ...LEGAL_HTML_FOLDED_TAGS.keys()],
  allowedAttributes: { a: ["href"], th: ["colspan", "rowspan"], td: ["colspan", "rowspan"] },
  allowedSchemes: [...LEGAL_HTML_ALLOWED_SCHEMES],
  allowedSchemesAppliedToAttributes: ["href"],
  allowProtocolRelative: false,
  // A tag that is not allowed is removed and its text kept.
  disallowedTagsMode: "discard",
  nonTextTags: NON_TEXT_TAGS,
  nestingLimit: MAX_NESTING,
  transformTags: { a: transformLink, th: transformCell, td: transformCell },
  exclusiveFilter: (frame) => (frame.tag === "a" && !frame.attribs["href"] ? "excludeTag" : false),
};

/** Only the text of some markup. */
/** The same cleaning with no table element allowed: a table's text stays, as paragraphs' words do. */
const OPTIONS_WITHOUT_TABLES: sanitizeHtml.IOptions = {
  ...OPTIONS,
  allowedTags: (OPTIONS.allowedTags as string[]).filter((tag) => !LEGAL_HTML_TABLE_TAGS.has(tag)),
};

const TEXT_ONLY: sanitizeHtml.IOptions = {
  allowedTags: [],
  allowedAttributes: {},
  nonTextTags: NON_TEXT_TAGS,
};

/** A control character that is not a tab, a line feed or a carriage return. Zero-width and
 * direction marks stay: scripts such as Persian and Hindi need them in a word. */
function dropControlCharacters(text: string): string {
  return text.replace(/\p{Cc}/gu, (char) => (char === "\t" || char === "\n" || char === "\r" ? char : ""));
}

/** Renames the folded tags. Exact, because it only ever reads what sanitize-html wrote: a tag that
 * survives has no attribute, is lower case and is written as `<name>` or `</name>`, and a `<` in
 * text or in an attribute value is written as `&lt;`. */
function foldTags(html: string): string {
  return html.replace(/<(\/?)(h1|h5|h6|b|i)>/g, (_tag, slash: string, name: string) => {
    return `<${slash}${LEGAL_HTML_FOLDED_TAGS.get(name) ?? name}>`;
  });
}

/** One pass of cleaning. Control characters are dropped from what comes out too, because a
 * character reference such as `&#1;` only becomes a control character while it is parsed. */
function cleanOnce(html: string, options: sanitizeHtml.IOptions = OPTIONS): string {
  return dropControlCharacters(foldTags(sanitizeHtml(html, { ...options, ...withoutNestedLinks() })));
}

const TABLE_PARTS: ReadonlySet<string> = new Set(["table", "thead", "tbody", "tr"]);

/**
 * True when every table in cleaned markup is built the way a browser builds it, so a browser reads back the tree that
 * was checked: rows only in a table or its head or body, cells only in a row, nothing but spaces between them, no table
 * inside a table or inside a paragraph (a browser closes the paragraph first). A browser moves text and elements it finds
 * where only rows may be, so markup that has them is not what it looks like. Reads cleaned markup only: every tag in it
 * is lower case and written `<name>`, `</name>` or with the attributes the cleaner writes, and a `<` in text is `&lt;`.
 */
export function tablesAreWellFormed(cleaned: string): boolean {
  const tokens = markupTokens(cleaned);
  if (tokens === null) return false;
  const open: string[] = [];
  return tokens.every((token) => takeToken(token, open));
}

/** Reads one token against the elements that are open (and opens or closes one); false when it is not allowed where it stands. */
function takeToken(token: MarkupToken, open: string[]): boolean {
  if (token.kind === "close") {
    open.pop();
    return true;
  }
  if (token.kind === "text") {
    const top = open.at(-1);
    return top === undefined || !TABLE_PARTS.has(top) || !/\S/.test(token.text);
  }
  if (!openTagFitsTable(token.name, open)) return false;
  if (token.name !== "br" && token.name !== "hr") open.push(token.name);
  return true;
}

type MarkupToken = { kind: "text"; text: string } | { kind: "open"; name: string } | { kind: "close" };

/** The text, the opening tags and the closing tags of cleaned markup in order; null when a tag is not written the way the cleaner writes it. */
function markupTokens(cleaned: string): MarkupToken[] | null {
  const tokens: MarkupToken[] = [];
  let at = 0;
  while (at < cleaned.length) {
    const lt = cleaned.indexOf("<", at);
    const end = lt === -1 ? cleaned.length : lt;
    if (end > at) tokens.push({ kind: "text", text: cleaned.slice(at, end) });
    if (lt === -1) break;
    const gt = cleaned.indexOf(">", lt);
    if (gt === -1) return null;
    const tag = cleaned.slice(lt + 1, gt);
    at = gt + 1;
    if (tag.startsWith("/")) {
      tokens.push({ kind: "close" });
      continue;
    }
    const name = /^[a-z0-9]+/.exec(tag)?.[0];
    if (name === undefined) return null;
    tokens.push({ kind: "open", name });
  }
  return tokens;
}

/** Whether an element may open where the open elements say it is, as far as tables go. */
function openTagFitsTable(name: string, open: readonly string[]): boolean {
  const top = open.at(-1);
  const inTablePart = top !== undefined && TABLE_PARTS.has(top);
  if (name === "table") return !open.includes("table") && !open.includes("p") && !inTablePart;
  if (name === "thead" || name === "tbody") return top === "table";
  if (name === "tr") return top === "table" || top === "thead" || top === "tbody";
  if (name === "th" || name === "td") return top === "tr";
  return !inTablePart;
}

/** The cleaned markup with its tables kept, or null when that markup does not settle or has a table that is not well formed. */
function cleanKeepingTables(input: string): string | null {
  const settled = cleanUntilStable(input, (html) => cleanOnce(html));
  return settled !== null && tablesAreWellFormed(settled) ? settled : null;
}

/** Runs `clean` until its output equals its input; null when that has not happened after `passes`
 * runs. Cleaning clean markup must give it back unchanged, and when it keeps changing, the parser
 * and a browser are not going to agree about the markup. */
export function cleanUntilStable(input: string, clean: (html: string) => string, passes: number = MAX_PASSES): string | null {
  let current = input;
  for (let pass = 0; pass < passes; pass += 1) {
    const next = clean(current);
    if (next === current) return next;
    current = next;
  }
  return null;
}

/**
 * The cleaned HTML of a legal text: an empty string when nothing is left of it, and null when it
 * is refused because cleaning it does not settle (see cleanUntilStable).
 */
export function sanitizeLegalHtml(raw: string): string | null {
  const input = dropControlCharacters(toDatabaseText(raw));
  const settled = cleanKeepingTables(input) ?? cleanUntilStable(input, (html) => cleanOnce(html, OPTIONS_WITHOUT_TABLES));
  return settled === null ? null : settled.trim();
}

/** False for markup that shows nothing a reader could read: no text, or only spaces and invisible
 * characters (a text of `<p>&nbsp;</p>` is an empty page, not a published one). */
export function legalHtmlHasVisibleText(html: string): boolean {
  return /[^\p{White_Space}\p{Default_Ignorable_Code_Point}]/u.test(sanitizeHtml(html, TEXT_ONLY));
}

/** What cleaning takes out of a pasted text that a reader would miss, in the words an organiser uses.
 * Elements that only wrap text (a `div`, a `span`) are not listed: their text stays. */
export const LEGAL_HTML_LOSS_KINDS = ["tables", "images", "embedded_content", "formatting", "links"] as const;
export type LegalHtmlLossKind = (typeof LEGAL_HTML_LOSS_KINDS)[number];
export type LegalHtmlLoss = { kind: LegalHtmlLossKind; count: number };

const IMAGE_TAGS: ReadonlySet<string> = new Set(["img", "picture", "svg", "video", "audio", "canvas"]);
const EMBEDDED_TAGS: ReadonlySet<string> = new Set(["iframe", "object", "embed", "form", "script"]);
/** Elements that style text without being structure: gone, with their text kept. */
const FORMATTING_TAGS: ReadonlySet<string> = new Set(["font", "u", "s", "strike", "del", "ins", "sub", "sup", "mark", "small", "big", "center"]);

/** Counts, per kind, what cleaning removes from `raw` (the first pass is enough: what is left after it
 * is already inside the allowlist). A link counts when it keeps no safe `href` or is dropped by the nesting limit, a `style` attribute counts
 * once per element. Nothing here changes the markup: it only reads it with the cleaner's own parser. */
export function describeLegalHtmlLoss(raw: string): LegalHtmlLoss[] {
  const counts: Record<LegalHtmlLossKind, number> = { tables: 0, images: 0, embedded_content: 0, formatting: 0, links: 0 };
  const input = dropControlCharacters(toDatabaseText(raw));
  // Links with a safe address: whether they are still there once cleaned is read from the cleaned markup below, because the
  // cleaner also drops what is nested too deeply, which this pass does not see.
  let safeLinks = 0;
  // Tables are kept when they are well formed, and lost, with their text kept, when they are not.
  const tablesLost = cleanKeepingTables(input) === null;
  // The cleaner's own nested-link guard runs first, so a link it strips of its address is counted as the link it loses.
  const nested = withoutNestedLinks();
  sanitizeHtml(input, {
    ...TEXT_ONLY,
    onCloseTag: nested.onCloseTag,
    onOpenTag: (name, attribs) => {
      nested.onOpenTag?.(name, attribs);
      if (name === "table") counts.tables += tablesLost ? 1 : 0;
      else if (IMAGE_TAGS.has(name)) counts.images += 1;
      else if (EMBEDDED_TAGS.has(name)) counts.embedded_content += 1;
      else if (FORMATTING_TAGS.has(name)) counts.formatting += 1;
      else if (name === "a") {
        if (safeHref(attribs["href"]) === null) counts.links += 1;
        else safeLinks += 1;
      }
      if (attribs["style"] !== undefined) counts.formatting += 1;
    },
  });
  counts.links += Math.max(0, safeLinks - (cleanOnce(input, tablesLost ? OPTIONS_WITHOUT_TABLES : OPTIONS).split("<a ").length - 1));
  return LEGAL_HTML_LOSS_KINDS.filter((kind) => counts[kind] > 0).map((kind) => ({ kind, count: counts[kind] }));
}
