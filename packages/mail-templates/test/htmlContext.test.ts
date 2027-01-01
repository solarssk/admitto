import { describe, expect, it } from "vitest";
import {
  createDetailedHtmlContextReader,
  createHtmlAttributeContextReader,
  createHtmlCommentContextReader,
  getHtmlAttributeContext,
  isInsideQuotedAttribute,
  isPlaceholderInHtmlComment,
} from "../src/htmlContext.js";

const PH = "{{first_name}}";

function ctxAt(html: string, needle = PH): ReturnType<typeof getHtmlAttributeContext> {
  const index = html.indexOf(needle);
  expect(index).toBeGreaterThanOrEqual(0);
  return getHtmlAttributeContext(html, index);
}

describe("getHtmlAttributeContext", () => {
  it("treats placeholder in double-quoted attribute as quoted", () => {
    const result = ctxAt('<td title="{{first_name}}">Hi</td>');
    expect(result.inTag).toBe(true);
    expect(result.inQuotedAttribute).toBe(true);
    expect(result.unquotedAttributeName).toBeNull();
  });

  it.each([
    {
      name: "handles apostrophe inside double-quoted attribute value",
      html: '<td title="Guest\'s {{first_name}}">Hi</td>',
    },
    {
      name: "handles inner double quotes inside single-quoted attribute",
      html: "<td title='Badge type=\"VIP\" for {{first_name}}'>Hi</td>",
    },
    {
      name: "treats placeholder in later attribute on multi-attribute tag as quoted",
      html: '<td class="label" title="{{first_name}}">Hi</td>',
    },
  ])("$name", ({ html }) => {
    const result = ctxAt(html);
    expect(result.inQuotedAttribute).toBe(true);
  });

  it("handles greater-than inside quoted attribute value", () => {
    const result = ctxAt('<td title="2 > {{first_name}}">Hi</td>');
    expect(result.inQuotedAttribute).toBe(true);
    expect(result.inTag).toBe(true);
  });

  it("ends unquoted numeric attribute before the next quoted attribute", () => {
    const result = ctxAt('<img width=100 alt="{{first_name}}">');
    expect(result.inQuotedAttribute).toBe(true);
    expect(result.unquotedAttributeName).toBeNull();
  });

  it("detects unquoted attribute with literal prefix", () => {
    const result = ctxAt('<img alt=x{{first_name}} width="100">');
    expect(result.unquotedAttributeName).toBe("alt");
  });

  it("detects unquoted attribute when placeholder follows equals directly", () => {
    const result = ctxAt('<img alt={{first_name}} width="100">');
    expect(result.unquotedAttributeName).toBe("alt");
  });

  it("detects placeholder used as a pseudo attribute name", () => {
    const bare = ctxAt("<td {{first_name}}>Hi</td>");
    expect(bare.inTag).toBe(true);
    expect(bare.inBareTagMarkup).toBe(true);
    expect(bare.inQuotedAttribute).toBe(false);
    expect(bare.unquotedAttributeName).toBeNull();

    const withValue = ctxAt('<td {{first_name}}="x">Hi</td>');
    expect(withValue.inBareTagMarkup).toBe(true);
  });

  it("treats self-closing tags with quoted attributes as in-tag", () => {
    const result = ctxAt('<img alt="{{first_name}}" width="100" />');
    expect(result.inTag).toBe(true);
    expect(result.inQuotedAttribute).toBe(true);
  });

  it("does not treat a placeholder after a self-closing tag as tag markup", () => {
    const result = ctxAt("<img alt=\"name\" />{{first_name}}");

    expect(result).toEqual({
      inTag: false,
      inQuotedAttribute: false,
      unquotedAttributeName: null,
      inBareTagMarkup: false,
    });
  });

  it("treats a value as quoted when whitespace separates the equals sign and quote", () => {
    const result = ctxAt('<td title =  "{{first_name}}">Hi</td>');
    expect(result.inTag).toBe(true);
    expect(result.inQuotedAttribute).toBe(true);
  });

  it("does not treat a placeholder after a closing tag as tag markup", () => {
    const result = ctxAt("<p>Hi</p>{{first_name}}");
    expect(result).toEqual({
      inTag: false,
      inQuotedAttribute: false,
      unquotedAttributeName: null,
      inBareTagMarkup: false,
    });
  });

  it("exposes the quoted-attribute convenience check", () => {
    const quoted = '<td title="{{first_name}}">Hi</td>';
    const plain = "<p>Hello {{first_name}}</p>";

    expect(isInsideQuotedAttribute(quoted, quoted.indexOf(PH))).toBe(true);
    expect(isInsideQuotedAttribute(plain, plain.indexOf(PH))).toBe(false);
  });

  it("ignores placeholders inside HTML comments", () => {
    const result = ctxAt("<!-- hidden {{first_name}} -->");
    expect(result.inTag).toBe(false);
    expect(result.inQuotedAttribute).toBe(false);
  });

  it.each([
    {
      name: "ignores placeholders inside script element text",
      html: "<script>var x = '{{first_name}}';</script>",
    },
    {
      name: "ignores placeholders inside style element text",
      html: "<style>.x::before { content: '{{first_name}}'; }</style>",
    },
    {
      name: "treats placeholders in element text as outside attributes",
      html: "<p>Hello {{first_name}}</p>",
    },
  ])("$name", ({ html }) => {
    const result = ctxAt(html);
    expect(result.inTag).toBe(false);
  });
});


describe("quoted tag boundary controls", () => {
  it.each([
    '<span title="Guest <b> {{first_name}}">Hi</span>',
    "<span title='Guest <b> {{first_name}}'>Hi</span>",
    '<div><span data-label="Earlier <b>" title="Guest {{first_name}}">Hi</span></div>',
    '<span title="Line\n<b>\n{{first_name}}">Hi</span>',
    '<span data-count=100 title="Guest <b> {{first_name}}">Hi</span>',
    '<span data-count=100" title="Guest <b> {{first_name}}">Hi</span>',
    '<!-- <fake title="ignored"> --><span title="Guest <b> {{first_name}}">Hi</span>',
    '<span title="Unclosed <b> {{first_name}}',
  ])("keeps the real quoted attribute in %s", (html) => {
    expect(ctxAt(html)).toEqual({ inTag: true, inQuotedAttribute: true, unquotedAttributeName: null, inBareTagMarkup: false });
  });

  it.each([
    '<span title="Guest <b>">{{first_name}}</span>',
    '<span title="Guest <b>"/>{{first_name}}',
    '<div title="Earlier <b>">Hi</div><p>{{first_name}}</p>',
    '<!DOCTYPE html><p>{{first_name}}</p>',
    '<!--[if mso]><span title="Guest">{{first_name}}</span><![endif]-->',
    '<!-- unclosed <span title="{{first_name}}',
    '</span title="{{first_name}}">',
    '<!DOCTYPE html PUBLIC "{{first_name}}">',
  ])("does not inherit an attribute context in %s", (html) => {
    expect(ctxAt(html)).toEqual({ inTag: false, inQuotedAttribute: false, unquotedAttributeName: null, inBareTagMarkup: false });
  });

  it("keeps an unquoted value distinguishable after an earlier quoted literal tag", () => {
    expect(ctxAt('<span title="Guest <b>" data-name={{first_name}}>Hi</span>').unquotedAttributeName).toBe("data-name");
  });
});


describe("ascending context readers", () => {
  it.each([
    '<span 0="Earlier <b>" title="{{first_name}} / {{last_name}}">{{email}}</span>',
    '<img alt={{first_name}} width="{{last_name}}"><p>{{email}}</p>',
    '<!-- {{first_name}} --><span title="{{last_name}}">{{email}}</span>',
    '<!-- outer <!-- {{first_name}} -->{{last_name}}<p>{{email}}</p>',
    '<!DOCTYPE html><p>{{first_name}}</p></span title="{{last_name}}">{{email}}',
    '<span title="{{first_name}}">{{last_name}}<!-- unclosed {{email}}',
    '{{first_name}} {{last_name}} {{email}}',
  ])("keeps incremental contexts consistent in %s", (html) => {
    const contextAt = createHtmlAttributeContextReader(html);
    const inComment = createHtmlCommentContextReader(html);
    for (const match of html.matchAll(/\{\{[a-z_]+\}\}/g)) {
      expect(contextAt(match.index)).toEqual(getHtmlAttributeContext(html, match.index));
      const start = html.lastIndexOf("<!--", match.index);
      const end = start === -1 ? -1 : html.indexOf("-->", start);
      expect(inComment(match.index)).toBe(start !== -1 && (end === -1 || end + 2 > match.index));
      expect(inComment(match.index)).toBe(isPlaceholderInHtmlComment(html, match.index));
    }
  });
});

describe("createDetailedHtmlContextReader", () => {
  const detailedAt = (html: string) => createDetailedHtmlContextReader(html)(html.indexOf(PH));

  it.each([
    ['<img src="{{first_name}}">', "img", "src", '"'],
    ["<IMG SRC = '{{first_name}}'>", "IMG", "SRC", "'"],
    ['<a href="{{first_name}}">x</a>', "a", "href", '"'],
    ["<img title=' src=\"{{first_name}}\"'>", "img", "title", "'"],
    ["<img src='a\"{{first_name}}\"b'>", "img", "src", "'"],
    ['<td data-a="1" background="{{first_name}}">', "td", "background", '"'],
  ])("names the tag, the attribute and the quote that hold the placeholder in %s", (html, tagName, quotedAttributeName, quote) => {
    expect(detailedAt(html)).toMatchObject({ inTag: true, inQuotedAttribute: true, tagName, quotedAttributeName, quote });
  });

  it.each(["<p>{{first_name}}</p>", "<img src={{first_name}}>", "<img {{first_name}}>", '</img title="{{first_name}}">', "{{first_name}}"])(
    "names no quoted attribute in %s",
    (html) => {
      expect(detailedAt(html)).toMatchObject({ inQuotedAttribute: false, quotedAttributeName: null, quote: null });
    },
  );

  it("names no tag outside one, and the tag of an unquoted value", () => {
    expect(detailedAt("<p>{{first_name}}</p>").tagName).toBeNull();
    expect(detailedAt("<img src={{first_name}}>").tagName).toBe("img");
  });

  it("agrees with the plain reader on the four fields they share, at every placeholder", () => {
    const html = '<p title="{{first_name}}">{{first_name}}</p><img src=\'{{first_name}}\' alt={{first_name}}><span {{first_name}}>';
    const plain = createHtmlAttributeContextReader(html);
    const detailed = createDetailedHtmlContextReader(html);
    for (const match of html.matchAll(/\{\{[a-z_]+\}\}/g)) {
      const { inTag, inQuotedAttribute, unquotedAttributeName, inBareTagMarkup } = detailed(match.index);
      expect(plain(match.index)).toEqual({ inTag, inQuotedAttribute, unquotedAttributeName, inBareTagMarkup });
    }
  });
});
