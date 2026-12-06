import { lazy, Suspense, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { Editor, mergeAttributes, Mark, Node } from "@tiptap/core";
import Bold from "@tiptap/extension-bold";
import Document from "@tiptap/extension-document";
import Heading from "@tiptap/extension-heading";
import Link from "@tiptap/extension-link";
import { BulletList, ListItem, OrderedList } from "@tiptap/extension-list";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { isInTable, selectedRect } from "@tiptap/pm/tables";
import { Gapcursor, UndoRedo } from "@tiptap/extensions";
import { Button, IconButton, Input, Notice, SectionLoader, Tooltip } from "@admitto/ui";
import { ConfirmDialog } from "../components/ConfirmDialog.js";
import type { SourceState } from "./HtmlSourcePane.js";
import type { LegalHtmlPreviewDto } from "../api/types.js";
import { Segmented, type SegmentedOption } from "../components/Segmented.js";
import { describeLegalHtmlRemoved, legalLinkFromInput, legalTextIsBlank, normalizeLegalHtml, safeLegalHref } from "./legalHtml.js";
import "./legal-editor.css";

/**
 * A list item that leaves Tab alone. Tab indents an item by default, which keeps the keyboard in the editor and changes the
 * text of a person who only wanted to move on; Enter and Shift+Tab stay.
 */
const LegalListItem = ListItem.extend({
  addKeyboardShortcuts() {
    return {
      Enter: () => this.editor.commands.splitListItem(this.name),
      "Shift-Tab": () => this.editor.commands.liftListItem(this.name),
    };
  },
});

/** A link that carries an `href` and nothing else (the server keeps nothing else), and only an allowed one. */
const LegalLink = Link.extend({
  addAttributes() {
    return { href: { default: null } };
  },
}).configure({
  openOnClick: false,
  autolink: false,
  linkOnPaste: false,
  // The link mark's own defaults (target _blank, rel, class) are switched off: configure() merges, so they are set to nothing.
  HTMLAttributes: { target: null, rel: null, class: null },
  isAllowedUri: (url) => safeLegalHref(url) !== null,
});

/** What a cell spans, written only when it is more than one (the server keeps nothing else about a cell). */
function spanAttribute(name: "colspan" | "rowspan") {
  return {
    default: 1,
    parseHTML: (element: HTMLElement) => {
      const value = Number(element.getAttribute(name));
      return Number.isInteger(value) && value >= 2 && value <= 20 ? value : 1;
    },
    renderHTML: (attributes: Record<string, unknown>) => (Number(attributes[name]) > 1 ? { [name]: attributes[name] } : {}),
  };
}

// A table as the server keeps it: no width, no column group and no style, and a cell with only its spans.
// Tab leaves the editor here as everywhere else: the table's own Tab moves between cells and adds a row after the last one.
const LegalTable = Table.extend({
  renderHTML: ({ HTMLAttributes }) => ["table", mergeAttributes(HTMLAttributes), ["tbody", 0]],
  addKeyboardShortcuts() {
    return Object.fromEntries(Object.entries({ ...this.parent?.() }).filter(([key]) => key !== "Tab" && key !== "Shift-Tab"));
  },
}).configure({ resizable: false });
// A cell holds text, headings and lists, and no table directly: the server keeps no table inside a table (see normalizeLegalHtml,
// which flattens one that gets in through a list or a pasted page) and flattens every other table of the text with it.
const CELL_CONTENT = "(paragraph | heading | bulletList | orderedList)+";
const LegalTableCell = TableCell.extend({
  content: CELL_CONTENT,
  addAttributes: () => ({ colspan: spanAttribute("colspan"), rowspan: spanAttribute("rowspan") }),
});
const LegalTableHeader = TableHeader.extend({
  content: CELL_CONTENT,
  addAttributes: () => ({ colspan: spanAttribute("colspan"), rowspan: spanAttribute("rowspan") }),
});

/** The most columns or rows a cell may span: what the server keeps (apps/web/src/legal/sanitize-legal-html.ts). */
const MAX_CELL_SPAN = 20;

/**
 * Whether adding a row below, or a column after, the cell the caret is in would stretch a cell that spans across the new
 * line past the span the server keeps: the saved text would then lose that span and the table its shape.
 */
export function addWouldPassSpanLimit(editor: Editor, axis: "row" | "column"): boolean {
  if (!isInTable(editor.state)) return false;
  // The rectangle of the selection, as the commands read it: they add after its bottom edge or its right edge.
  const { map, table, bottom, right } = selectedRect(editor.state);
  const line = axis === "row" ? bottom : right;
  const lines = axis === "row" ? map.height : map.width;
  if (line <= 0 || line >= lines) return false;
  const across = axis === "row" ? map.width : map.height;
  const name = axis === "row" ? "rowspan" : "colspan";
  for (let at = 0; at < across; at += 1) {
    const index = axis === "row" ? line * map.width + at : at * map.width + line;
    const before = axis === "row" ? index - map.width : index - 1;
    if (map.map[index] === map.map[before] && Number(table.nodeAt(map.map[index]!)?.attrs[name]) >= MAX_CELL_SPAN) return true;
  }
  return false;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    legalItalic: { toggleItalic: () => ReturnType };
    legalBlockquote: { toggleBlockquote: () => ReturnType };
    legalRule: { setRule: () => ReturnType };
  }
}

// Italics, a quote and a rule are three small pieces of the server's list (em, blockquote, hr), written here and not taken
// from a package: each is a tag and a command, and the editor then holds exactly what the server keeps.
const LegalItalic = Mark.create({
  name: "italic",
  parseHTML: () => [{ tag: "em" }, { tag: "i" }],
  renderHTML: ({ HTMLAttributes }) => ["em", mergeAttributes(HTMLAttributes), 0],
  addCommands() {
    return { toggleItalic: () => ({ commands }) => commands.toggleMark(this.name) };
  },
  addKeyboardShortcuts() {
    return { "Mod-i": () => this.editor.commands.toggleItalic() };
  },
});

const LegalBlockquote = Node.create({
  name: "blockquote",
  group: "block",
  content: "block+",
  defining: true,
  parseHTML: () => [{ tag: "blockquote" }],
  renderHTML: ({ HTMLAttributes }) => ["blockquote", mergeAttributes(HTMLAttributes), 0],
  addCommands() {
    return { toggleBlockquote: () => ({ commands }) => commands.toggleWrap(this.name) };
  },
});

const LegalRule = Node.create({
  name: "horizontalRule",
  group: "block",
  parseHTML: () => [{ tag: "hr" }],
  renderHTML: ({ HTMLAttributes }) => ["hr", mergeAttributes(HTMLAttributes)],
  addCommands() {
    // A paragraph goes with the rule: after a rule at the end of the text there would be nowhere to click and type.
    return { setRule: () => ({ commands }) => commands.insertContent([{ type: this.name }, { type: "paragraph" }]) };
  },
});

/**
 * What a legal text may be made of: paragraphs, three levels of heading, bold and italics, bulleted and numbered lists,
 * quotes, rules, tables and links (http, https and mailto). Nothing else exists in this editor, so nothing else can be pasted into
 * it: a pasted page keeps its words and its tables and loses its images. The server's list is wider
 * (apps/web/src/legal/sanitize-legal-html.ts: it also keeps a line break); everything the editor writes is on it.
 */
export function createLegalEditorExtensions() {
  return [
    Document,
    Paragraph,
    Text,
    Heading.configure({ levels: [2, 3, 4] }),
    Bold,
    LegalItalic,
    LegalBlockquote,
    LegalRule,
    BulletList,
    OrderedList,
    LegalListItem,
    LegalTable,
    TableRow,
    LegalTableCell,
    LegalTableHeader,
    Gapcursor,
    UndoRedo,
    LegalLink,
  ];
}

/** The text of an editor in the form that is compared and sent: "" when there is no text at all. */
export function serializeLegalEditor(editor: Editor): string {
  if (legalTextIsBlank(editor.state.doc.textContent)) return "";
  return normalizeLegalHtml(editor.getHTML());
}

/** The text in the form this editor holds it: what a text keeps once it is loaded into the editor (no line breaks, and nothing the server removes). */
export function settleLegalHtml(html: string): string {
  const scratch = new Editor({ extensions: createLegalEditorExtensions(), content: html });
  try {
    return serializeLegalEditor(scratch);
  } finally {
    scratch.destroy();
  }
}

/** "edit": typing and the toolbar. "busy": a save is on its way, so nothing changes under it. "view": an archived event. */
export type LegalEditorMode = "edit" | "busy" | "view";

export interface LegalHtmlEditorProps {
  /** The text as it is stored. It is read once: a different text is another editor (a `key`). */
  initialHtml: string;
  /** The id of the visible label that names the text field. */
  labelledBy: string;
  describedBy?: string;
  mode: LegalEditorMode;
  /** Called once the editor is there, and after every change, with the text as it would be sent. */
  onHtml: (html: string) => void;
  /** The server's cleaning of HTML typed in the source view: it stores nothing. */
  previewHtml: (html: string, signal: AbortSignal) => Promise<LegalHtmlPreviewDto>;
  /** True while what is typed in the HTML view is not in the editor (being checked, or refused): a save would leave it out. */
  onSourcePending: (pending: boolean) => void;
}

function ToolbarButton({
  label,
  icon,
  pressed,
  disabled,
  onClick,
}: Readonly<{ label: string; icon: string; pressed: boolean; disabled: boolean; onClick: () => void }>) {
  return (
    <Tooltip content={label}>
      <IconButton
        label={label}
        icon={<i className={`ti ti-${icon}`} aria-hidden="true" />}
        aria-pressed={pressed}
        className="legal-toolbar__button"
        disabled={disabled}
        onClick={onClick}
      />
    </Tooltip>
  );
}

/** The link field under the toolbar: it applies to the words that are selected, or changes the link the caret is in. */
function LinkForm({ editor, onClose }: Readonly<{ editor: Editor; onClose: () => void }>) {
  const [address, setAddress] = useState<string>(() => String(editor.getAttributes("link")["href"] ?? ""));
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const inLink = editor.isActive("link");

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  function apply() {
    const link = legalLinkFromInput(address);
    if ("error" in link) {
      setError(link.error);
      return;
    }
    if (editor.state.selection.empty && !inLink) {
      setError("Select the words you want to turn into a link first.");
      return;
    }
    editor.chain().focus().extendMarkRange("link").setLink({ href: link.href }).run();
    onClose();
  }

  function remove() {
    editor.chain().focus().extendMarkRange("link").unsetLink().run();
    onClose();
  }

  function onEscape(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  }

  function onFieldKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      apply();
    } else {
      onEscape(event);
    }
  }

  return (
    // Enter in the field applies the link, and Escape in the field or on a button leaves without it.
    <fieldset className="legal-link-form" aria-label="Link">
      <Input
        ref={inputRef}
        label="Link address"
        type="text"
        inputMode="url"
        autoComplete="off"
        placeholder="https://example.com"
        value={address}
        error={error ?? undefined}
        onKeyDown={onFieldKeyDown}
        onChange={(event) => {
          setAddress(event.target.value);
          setError(null);
        }}
      />
      <div className="legal-link-form__actions">
        <Button type="button" onClick={apply} onKeyDown={onEscape}>
          Apply
        </Button>
        {inLink && (
          <Button type="button" variant="secondary" onClick={remove} onKeyDown={onEscape}>
            Remove link
          </Button>
        )}
        <Button type="button" variant="ghost" onClick={onClose} onKeyDown={onEscape}>
          Cancel
        </Button>
      </div>
    </fieldset>
  );
}

function Toolbar({ editor, disabled, lead }: Readonly<{ editor: Editor; disabled: boolean; lead: ReactNode }>) {
  const [linkOpen, setLinkOpen] = useState(false);
  const active = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      heading: current.isActive("heading", { level: 2 }),
      subheading: current.isActive("heading", { level: 3 }),
      small: current.isActive("heading", { level: 4 }),
      bold: current.isActive("bold"),
      italic: current.isActive("italic"),
      quote: current.isActive("blockquote"),
      bullet: current.isActive("bulletList"),
      ordered: current.isActive("orderedList"),
      link: current.isActive("link"),
      table: current.isActive("table"),
      canUndo: current.can().undo(),
      canRedo: current.can().redo(),
      rowBlocked: current.isActive("table") && addWouldPassSpanLimit(current, "row"),
      columnBlocked: current.isActive("table") && addWouldPassSpanLimit(current, "column"),
    }),
  });

  // While the editor is busy the toolbar is gone. The link field must not wait behind it and come back, taking the
  // focus from the button that was pressed, when the request is over.
  useEffect(() => {
    if (disabled) {
      setLinkOpen(false);
    }
  }, [disabled]);

  function closeLink() {
    setLinkOpen(false);
    editor.commands.focus();
  }

  return (
    <>
      <div className="legal-editor-bar">
      {lead}
      <fieldset aria-label="Text formatting" className="legal-toolbar">
        <ToolbarButton label="Undo" icon="arrow-back-up" pressed={false} disabled={disabled || !active.canUndo} onClick={() => editor.chain().focus().undo().run()} />
        <ToolbarButton label="Redo" icon="arrow-forward-up" pressed={false} disabled={disabled || !active.canRedo} onClick={() => editor.chain().focus().redo().run()} />
        <span className="legal-toolbar__rule" aria-hidden="true" />
        <ToolbarButton
          label="Heading"
          icon="h-2"
          pressed={active.heading}
          disabled={disabled}
          onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
        />
        <ToolbarButton
          label="Subheading"
          icon="h-3"
          pressed={active.subheading}
          disabled={disabled}
          onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
        />
        <ToolbarButton
          label="Small heading"
          icon="h-4"
          pressed={active.small}
          disabled={disabled}
          onClick={() => editor.chain().focus().toggleHeading({ level: 4 }).run()}
        />
        <span className="legal-toolbar__rule" aria-hidden="true" />
        <ToolbarButton
          label="Bold"
          icon="bold"
          pressed={active.bold}
          disabled={disabled}
          onClick={() => editor.chain().focus().toggleBold().run()}
        />
        <ToolbarButton
          label="Italic"
          icon="italic"
          pressed={active.italic}
          disabled={disabled}
          onClick={() => editor.chain().focus().toggleItalic().run()}
        />
        <span className="legal-toolbar__rule" aria-hidden="true" />
        <ToolbarButton
          label="Bulleted list"
          icon="list"
          pressed={active.bullet}
          disabled={disabled}
          onClick={() => editor.chain().focus().toggleBulletList().run()}
        />
        <ToolbarButton
          label="Numbered list"
          icon="list-numbers"
          pressed={active.ordered}
          disabled={disabled}
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
        />
        <ToolbarButton
          label="Quote"
          icon="blockquote"
          pressed={active.quote}
          disabled={disabled}
          onClick={() => editor.chain().focus().toggleBlockquote().run()}
        />
        <ToolbarButton label="Divider" icon="separator-horizontal" pressed={false} disabled={disabled || active.table} onClick={() => editor.chain().focus().setRule().run()} />
        <ToolbarButton
          label="Table"
          icon="table"
          pressed={active.table}
          disabled={disabled || active.table}
          onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
        />
        <span className="legal-toolbar__rule" aria-hidden="true" />
        <ToolbarButton
          label="Link"
          icon="link"
          pressed={active.link || linkOpen}
          disabled={disabled}
          onClick={() => (linkOpen ? closeLink() : setLinkOpen(true))}
        />
        {active.table && !disabled && (
          <>
            <span className="legal-toolbar__rule" aria-hidden="true" />
            <ToolbarButton label="Add row below" icon="row-insert-bottom" pressed={false} disabled={active.rowBlocked} onClick={() => editor.chain().focus().addRowAfter().run()} />
            <ToolbarButton label="Add column after" icon="column-insert-right" pressed={false} disabled={active.columnBlocked} onClick={() => editor.chain().focus().addColumnAfter().run()} />
            <ToolbarButton label="Delete row" icon="row-remove" pressed={false} disabled={false} onClick={() => editor.chain().focus().deleteRow().run()} />
            <ToolbarButton label="Delete column" icon="column-remove" pressed={false} disabled={false} onClick={() => editor.chain().focus().deleteColumn().run()} />
            <ToolbarButton label="Delete table" icon="table-off" pressed={false} disabled={false} onClick={() => editor.chain().focus().deleteTable().run()} />
          </>
        )}
      </fieldset>
      </div>
      {linkOpen && !disabled && <LinkForm editor={editor} onClose={closeLink} />}
    </>
  );
}

/**
 * The visual editor of a legal text (Tiptap, on ProseMirror), loaded only when a text is opened (`React.lazy` in
 * LegalTextEditor.tsx): headings, bold, lists and links, and nothing else. The editing surface is a `textbox` that
 * is named by the visible label, and Tab leaves it.
 */
type EditorView = "editor" | "html";

// The code editor of the HTML view is the heavy part (CodeMirror): it is fetched when the view is first opened.
const HtmlSourcePane = lazy(() => import("./HtmlSourcePane.js"));

const VIEW_OPTIONS: ReadonlyArray<SegmentedOption<EditorView>> = [
  { value: "editor", label: "Editor" },
  { value: "html", label: "HTML" },
];

export function LegalHtmlEditor({ initialHtml, labelledBy, describedBy, mode, onHtml, previewHtml, onSourcePending }: Readonly<LegalHtmlEditorProps>) {
  const [view, setView] = useState<EditorView>("editor");
  const [sourceState, setSourceState] = useState<SourceState>("idle");
  const onHtmlRef = useRef(onHtml);
  const onSourcePendingRef = useRef(onSourcePending);
  useEffect(() => {
    onHtmlRef.current = onHtml;
    onSourcePendingRef.current = onSourcePending;
  });
  useEffect(() => {
    onSourcePendingRef.current(sourceState !== "idle");
  }, [sourceState]);
  // A new editor (or none) has no typed source behind it.
  useEffect(() => () => onSourcePendingRef.current(false), []);
  const [leaveAsked, setLeaveAsked] = useState(false);
  function showView(next: EditorView) {
    // The view that is already shown stays as it is, with what was typed in it.
    if (next === view) return;
    // HTML that the check refused is not in the editor: going back to it is the person's word that it can go.
    if (view === "html" && sourceState === "failed") {
      setLeaveAsked(true);
      return;
    }
    setSourceState("idle");
    setView(next);
  }
  function leaveSource() {
    setLeaveAsked(false);
    setSourceState("idle");
    setView("editor");
  }
  const editable = mode === "edit";
  const previewRef = useRef(previewHtml);
  useEffect(() => {
    previewRef.current = previewHtml;
  });
  // What the server's cleaning takes out of a page pasted into the editor: told after the paste, which itself goes on at once.
  const [pasteNotice, setPasteNotice] = useState("");
  const pasteTurn = useRef(0);
  const pasteOwnUpdate = useRef(false);
  const pasteCheck = useRef<AbortController | null>(null);
  function checkPaste(html: string) {
    pasteCheck.current?.abort();
    const controller = new AbortController();
    pasteCheck.current = controller;
    pasteTurn.current += 1;
    const turn = pasteTurn.current;
    // The paste itself goes on right after this and is one update of the editor, which must not count as a later edit; a paste that changes nothing gives none, so the mark does not outlive this turn of the event loop.
    pasteOwnUpdate.current = true;
    setTimeout(() => {
      pasteOwnUpdate.current = false;
    }, 0);
    previewRef
      .current(html, controller.signal)
      .then((cleaned) => {
        if (turn !== pasteTurn.current) return;
        const removed = describeLegalHtmlRemoved(cleaned.removed);
        setPasteNotice(removed === "" ? "" : `Pasted text: removed ${removed}. The words inside them stay where there are any.`);
      })
      // Only a note about the paste: when the check cannot be made the paste is what it is.
      .catch(() => undefined);
  }
  useEffect(() => () => pasteCheck.current?.abort(), []);
  const extensions = useMemo(createLegalEditorExtensions, []);
  const editor = useEditor({
    extensions,
    content: initialHtml,
    editable,
    onCreate: ({ editor: created }) => onHtmlRef.current(serializeLegalEditor(created)),
    onUpdate: ({ editor: changed }) => {
      onHtmlRef.current(serializeLegalEditor(changed));
      // Any other edit ends the notice for good: a check still on its way must not bring it back for text that is gone.
      if (pasteOwnUpdate.current) pasteOwnUpdate.current = false;
      else pasteTurn.current += 1;
      setPasteNotice("");
    },
  });

  useEffect(() => {
    editor?.setEditable(editable);
  }, [editor, editable]);

  useEffect(() => {
    // The attributes that name the field, and say that it cannot be typed in while it is read-only.
    editor?.setOptions({
      editorProps: {
        handlePaste: (_view, event) => {
          const pasted = event.clipboardData?.getData("text/html");
          if (pasted) checkPaste(pasted);
          return false;
        },
        attributes: {
          "aria-labelledby": labelledBy,
          "aria-multiline": "true",
          ...(describedBy ? { "aria-describedby": describedBy } : {}),
          ...(editable ? {} : { "aria-readonly": "true" }),
        },
      },
    });
  }, [editor, labelledBy, describedBy, editable]);

  if (!editor) return null;
  const switcher = (
    <Segmented ariaLabel="Text view" className="legal-editor-views" disabled={mode === "busy" || (view === "html" && sourceState === "checking")} value={view} onChange={showView} options={VIEW_OPTIONS} />
  );
  return (
    <div className="legal-editor-field">
      {view === "html" ? (
        <>
          <div className="legal-editor-bar">{switcher}</div>
          <Suspense fallback={<SectionLoader label="Loading the HTML view" minHeight="16rem" />}>
            <HtmlSourcePane
              initialSource={serializeLegalEditor(editor)}
              readOnly={mode !== "edit"}
              labelledBy={labelledBy}
              preview={previewHtml}
              settle={settleLegalHtml}
              onApply={(html) => editor.chain().setContent(html, { emitUpdate: true }).run()}
              onState={setSourceState}
            />
          </Suspense>
        </>
      ) : (
        <>
          {mode === "view" ? <div className="legal-editor-bar">{switcher}</div> : <Toolbar editor={editor} disabled={mode === "busy"} lead={switcher} />}
          <div className="at-flow at-flow--top">
            <div className="legal-editor-surface">
              <EditorContent editor={editor} />
            </div>
            {pasteNotice !== "" && <Notice variant="warning">{pasteNotice}</Notice>}
          </div>
        </>
      )}
      <ConfirmDialog
        open={leaveAsked}
        title="Leave the HTML view?"
        message="The HTML you typed was not accepted, so it is not in the editor. Going back to the editor drops it."
        confirmLabel="Discard HTML"
        onConfirm={leaveSource}
        onCancel={() => setLeaveAsked(false)}
      />
    </div>
  );
}
