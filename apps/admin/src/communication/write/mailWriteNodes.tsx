import { useContext, useId, type ComponentType, type ReactNode } from "react";
import { InputRule, Mark, mergeAttributes, Node, type Editor } from "@tiptap/core";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from "@tiptap/react";
import Bold from "@tiptap/extension-bold";
import Document from "@tiptap/extension-document";
import Link from "@tiptap/extension-link";
import { BulletList, ListItem } from "@tiptap/extension-list";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import { UndoRedo } from "@tiptap/extensions";
import { IconButton, Input, Tooltip } from "@admitto/ui";
import { SearchableSelect } from "../../components/SearchableSelect.js";
import { useDropdownMenu } from "../../components/useDropdownMenu.js";
import { MAIL_PRESET, mailTextKind, type MailAttrs, type MailTextKind } from "../mailDoc.js";
import { mailLinkFromInput } from "./mailLink.js";
import { moveBlock, removeBlock, splitTextBlock } from "./mailWriteCommands.js";
import { MailWriteContext } from "./mailWriteContext.js";
import "./mail-write.css";

/**
 * What a mail template is made of in the Write view: a column of blocks (text, button, image, divider), the text with bold,
 * italics, links, `{{variables}}` and bulleted lists. Nothing else exists here, so nothing else can be typed or pasted.
 */

const TEXT_KIND_LABEL: Record<MailTextKind, string> = { title: "Title", text: "Text", small: "Small text" };
const TEXT_KIND_ICON: Record<MailTextKind, string> = { title: "heading", text: "align-left", small: "text-size" };

/**
 * The block's own frame: its name, and (while it is the selected one) the buttons that move it or take it out, and for a block that
 * has settings the gear that opens them in a window of their own, so the block itself stays a picture of the mail.
 */
function BlockFrame({
  kind,
  label,
  icon,
  selected,
  editor,
  getPos,
  fields,
  settings,
  children,
}: Readonly<{
  kind: string;
  label: string;
  icon: string;
  selected: boolean;
  editor: Editor;
  getPos: () => number | undefined;
  /** A block that is not text: a focus in it (in its head, or in its settings) selects the block, which the editor does not see (it is not text). */
  fields: boolean;
  /** The form of the gear, for a block that has settings. */
  settings?: ReactNode;
  children: ReactNode;
}>) {
  const { readOnly } = useContext(MailWriteContext);
  // The Insert variable button fills the field the person is in, so a press or a focus there must not close the window that holds it.
  const menu = useDropdownMenu<HTMLButtonElement, HTMLFieldSetElement>({
    align: "end",
    ignoreOutside: (target) => target instanceof Element && target.closest(".mail-write__end") !== null,
  });
  // The position is asked when a button is pressed: blocks above this one come and go, and a position kept from the render would be stale.
  const position = () => getPos() as number;
  return (
    <NodeViewWrapper
      className={`mail-block mail-block--${kind}${selected ? " is-selected" : ""}${menu.open ? " has-settings" : ""}`}
      onFocusCapture={fields ? () => editor.commands.setNodeSelection(position()) : undefined}
    >
      {!readOnly && (
        <div className="mail-block__head" contentEditable={false}>
          <span className="mail-block__tag">
            <i className={`ti ti-${icon}`} aria-hidden="true" /> {label}
          </span>
          <div className="mail-block__actions">
            {settings !== undefined && (
              <div className="mail-block__settings" ref={menu.rootRef}>
                <Tooltip content={`${label} settings`}>
                  {/* The hook needs a ref on the trigger, which IconButton does not take: the same markup, as the menu of a delivery row has. */}
                  <button
                    type="button"
                    ref={menu.triggerRef}
                    className="at-iconbtn at-iconbtn--sm"
                    aria-label={`${label} settings`}
                    aria-expanded={menu.open}
                    onClick={() => menu.setOpen((open) => !open)}
                  >
                    <i className="ti ti-settings" aria-hidden="true" />
                  </button>
                </Tooltip>
                {menu.open && (
                  // A native <fieldset> groups the fields, as the panel of Insert variable does: a form that is revealed, not a menu.
                  <fieldset className="mail-block__panel at-scroll" style={menu.panelStyle} ref={menu.panelRef}>
                    <legend className="sr-only">{label} settings</legend>
                    {settings}
                  </fieldset>
                )}
              </div>
            )}
            <Tooltip content="Move up">
              <IconButton size="sm" label="Move up" icon={<i className="ti ti-arrow-up" aria-hidden="true" />} onClick={() => moveBlock(editor, position(), -1)} />
            </Tooltip>
            <Tooltip content="Move down">
              <IconButton size="sm" label="Move down" icon={<i className="ti ti-arrow-down" aria-hidden="true" />} onClick={() => moveBlock(editor, position(), 1)} />
            </Tooltip>
            <Tooltip content="Delete block">
              <IconButton size="sm" label="Delete block" icon={<i className="ti ti-trash" aria-hidden="true" />} onClick={() => removeBlock(editor, position())} />
            </Tooltip>
          </div>
        </div>
      )}
      {children}
    </NodeViewWrapper>
  );
}

function MailTextView({ node, editor, getPos, selected }: ReactNodeViewProps) {
  const mj = node.attrs["mj"] as MailAttrs;
  const kind = mailTextKind(mj);
  return (
    <BlockFrame kind="text" label={TEXT_KIND_LABEL[kind]} icon={TEXT_KIND_ICON[kind]} selected={selected} editor={editor} getPos={getPos} fields={false}>
      <NodeViewContent className={`mail-text mail-text--${kind}${mj["align"] === "center" ? " mail-text--centre" : ""}`} />
    </BlockFrame>
  );
}

function MailButtonView({ node, editor, getPos, selected, updateAttributes }: ReactNodeViewProps) {
  const mj = node.attrs["mj"] as MailAttrs;
  const label = node.attrs["label"] as string;
  const settings = (
    <div className="mail-block__form">
      <Input label="Label" value={label} onChange={(event) => updateAttributes({ label: event.target.value })} />
      <Input label="Link" value={mj["href"] ?? ""} onChange={(event) => updateAttributes({ mj: { ...mj, href: event.target.value } })} />
    </div>
  );
  return (
    <BlockFrame kind="button" label="Button" icon="click" selected={selected} editor={editor} getPos={getPos} fields settings={settings}>
      <div className="mail-button">
        <span
          className="mail-button__face"
          style={{ backgroundColor: mj["background-color"], color: mj["color"], borderRadius: mj["border-radius"] }}
        >
          {label}
        </span>
      </div>
    </BlockFrame>
  );
}

const IMAGE_VARIABLE = /^\{\{([a-z][a-z0-9_]*)\}\}$/;

/**
 * Whether the browser would load this address from the admin's own origin. Starting with "/" does not say so: `//host/x`,
 * `/\host/x` (a backslash counts as a slash) and `/<tab>/host/x` (the parser drops the tab) all start with it and name another
 * host. So the address is resolved the way the browser resolves an image address, and the origin is compared.
 */
function isOfThisSite(src: string): boolean {
  if (!src.startsWith("/")) return false;
  try {
    return new URL(src, document.baseURI).origin === window.location.origin;
  } catch {
    return false;
  }
}

/** What a person calls the picture a variable stands for. A picture the event added itself keeps its own name, read without the underscores. */
export function imageSourceLabel(name: string): string {
  switch (name) {
    case "qr_image_url":
      return "Ticket QR code";
    case "header_image_url":
      return "Header image";
    case "logo_url":
      return "Logo";
    case "event_map_url":
      return "Event map";
    default:
      return name.replace(/_url$/, "").replaceAll("_", " ");
  }
}

/** What an image block shows: the picture a variable stands for, or an image of this site (an address elsewhere is not loaded into the admin), and a caption for when there is none. */
function imageOf(src: string, previews: Readonly<Record<string, string>>): { picture: string | undefined; caption: string } {
  const variable = IMAGE_VARIABLE.exec(src)?.[1];
  if (variable !== undefined) return { picture: previews[variable], caption: imageSourceLabel(variable) };
  return { picture: isOfThisSite(src) ? src : undefined, caption: src === "" ? "No picture" : src };
}

function MailImageView({ node, editor, getPos, selected, updateAttributes }: ReactNodeViewProps) {
  const { imagePlaceholders, imagePreviews } = useContext(MailWriteContext);
  const mj = node.attrs["mj"] as MailAttrs;
  const src = mj["src"] ?? "";
  const { picture, caption } = imageOf(src, imagePreviews);
  const pictureId = useId();
  const options = imagePlaceholders.map((name) => ({ id: `{{${name}}}`, label: imageSourceLabel(name), icon: "photo" }));
  if (src !== "" && !options.some((option) => option.id === src)) options.unshift({ id: src, label: src, icon: "photo" });
  const settings = (
    <div className="mail-block__form">
      <SearchableSelect
        id={`mail-image-${pictureId}`}
        label="Picture"
        placeholder="No picture"
        searchPlaceholder="Search pictures"
        emptyLabel="No pictures"
        value={src}
        options={options}
        panelMode="inline"
        onChange={(id) => updateAttributes({ mj: { ...mj, src: id } })}
      />
      <Input
        label="Picture description"
        hint="Read aloud by screen readers and shown where mail apps block pictures."
        value={mj["alt"] ?? ""}
        onChange={(event) => updateAttributes({ mj: { ...mj, alt: event.target.value } })}
      />
    </div>
  );
  return (
    <BlockFrame kind="image" label="Image" icon="photo" selected={selected} editor={editor} getPos={getPos} fields settings={settings}>
      <div className="mail-image">
        {picture === undefined ? (
          <span className="mail-image__empty">
            <i className="ti ti-photo" aria-hidden="true" /> {caption}
          </span>
        ) : (
          <img className="mail-image__picture" src={picture} alt="" />
        )}
      </div>
    </BlockFrame>
  );
}

function MailDividerView({ node, editor, getPos, selected }: ReactNodeViewProps) {
  const mj = node.attrs["mj"] as MailAttrs;
  return (
    <BlockFrame kind="divider" label="Divider" icon="separator-horizontal" selected={selected} editor={editor} getPos={getPos} fields>
      <hr className="mail-divider" style={{ borderColor: mj["border-color"] }} />
    </BlockFrame>
  );
}

/** A block of the template: its MJML attributes ride along untouched (`mj`), so what the toolbar does not set stays as it was written. */
function blockNode({
  name,
  tag,
  preset,
  view,
  content,
  attributes,
}: Readonly<{
  name: string;
  tag: string;
  preset: MailAttrs;
  view: ComponentType<ReactNodeViewProps>;
  /** The blocks that hold text have content; the others are one piece, edited through their fields. */
  content?: string;
  attributes?: Record<string, { default: unknown }>;
}>) {
  return Node.create({
    name,
    group: "mailBlock",
    content,
    atom: content === undefined,
    addAttributes() {
      return { mj: { default: { ...preset }, rendered: false }, ...attributes };
    },
    parseHTML: () => [{ tag: `div[data-mail-block="${tag}"]` }],
    renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-mail-block": tag }), ...(content === undefined ? [] : [0])],
    addNodeView() {
      return ReactNodeViewRenderer(view, { selectedOnTextSelection: true });
    },
  });
}

const MailText = blockNode({ name: "mailText", tag: "text", preset: MAIL_PRESET.text, view: MailTextView, content: "(paragraph | bulletList)+" }).extend({
  // Above the editor's own Enter, which would only split the line.
  priority: 1000,
  addKeyboardShortcuts() {
    return { Enter: () => splitTextBlock(this.editor) };
  },
});
const MailButton = blockNode({ name: "mailButton", tag: "button", preset: MAIL_PRESET.button, view: MailButtonView, attributes: { label: { default: "Button" } } });
const MailImage = blockNode({ name: "mailImage", tag: "image", preset: MAIL_PRESET.image, view: MailImageView });
const MailDivider = blockNode({ name: "mailDivider", tag: "divider", preset: MAIL_PRESET.divider, view: MailDividerView });

/** `{{first_name}}`, typed or read from the template, is one piece that is moved and taken out as a whole. */
const MailVariable = Node.create({
  name: "variable",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  addAttributes() {
    return { name: { default: "" } };
  },
  renderHTML: ({ node }) => {
    const name = node.attrs["name"] as string;
    return ["span", { class: "mail-variable", "data-variable": name }, name];
  },
  // A paste takes only the plain text of the clipboard, so a copy or a cut must write the variable as it is typed.
  renderText: ({ node }) => `{{${node.attrs["name"] as string}}}`,
  addInputRules() {
    return [
      new InputRule({
        find: /\{\{([a-z][a-z0-9_]*)\}\}$/,
        // The closing brace is the character being typed: it is part of the match, and not in the text yet.
        handler: ({ state, range, match }) => {
          // The variable takes the marks of the text it replaces (bold, a link), as the text it replaces had them.
          const marks = state.doc.resolve(range.from + 1).marks();
          state.tr.replaceWith(range.from, range.to, this.type.create({ name: match[1] }, null, marks));
        },
      }),
    ];
  },
});

/** A line break inside a text (Shift+Enter), written `<br />`. Enter starts a new block instead. */
const MailHardBreak = Node.create({
  name: "hardBreak",
  group: "inline",
  inline: true,
  selectable: false,
  parseHTML: () => [{ tag: "br" }],
  renderHTML: () => ["br"],
  renderText: () => "\n",
  addKeyboardShortcuts() {
    return { "Shift-Enter": () => this.editor.commands.insertContent({ type: this.name }) };
  },
});

const MailItalic = Mark.create({
  name: "italic",
  parseHTML: () => [{ tag: "em" }, { tag: "i" }],
  renderHTML: ({ HTMLAttributes }) => ["em", mergeAttributes(HTMLAttributes), 0],
  addKeyboardShortcuts() {
    return { "Mod-i": () => this.editor.commands.toggleMark(this.name) };
  },
});

/** A list item that leaves Tab alone (Tab leaves the editor, as everywhere in the admin); Enter and Shift+Tab stay. */
const MailListItem = ListItem.extend({
  addKeyboardShortcuts() {
    return {
      Enter: () => this.editor.commands.splitListItem(this.name),
      "Shift-Tab": () => this.editor.commands.liftListItem(this.name),
    };
  },
});

/** A link that carries an `href` and nothing else (that is all the MJML has), and only an allowed address. */
const MailLink = Link.extend({
  addAttributes() {
    return { href: { default: null } };
  },
}).configure({
  openOnClick: false,
  autolink: false,
  linkOnPaste: false,
  // The link mark's own defaults (target _blank, rel, class) are switched off: configure() merges, so they are set to nothing.
  HTMLAttributes: { target: null, rel: null, class: null },
  isAllowedUri: (url) => "href" in mailLinkFromInput(String(url)),
});

export function createMailWriteExtensions() {
  return [
    Document.extend({ content: "mailBlock+" }),
    Text,
    Paragraph,
    MailText,
    MailButton,
    MailImage,
    MailDivider,
    MailVariable,
    MailHardBreak,
    Bold,
    MailItalic,
    MailLink,
    BulletList,
    MailListItem,
    UndoRedo,
  ];
}
