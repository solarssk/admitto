import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import type { Editor } from "@tiptap/core";
import { SectionLabel } from "../../attendees/SectionLabel.js";
import { Reveal } from "../../components/Reveal.js";
import { LinkForm, ToolbarButton, ToolbarRule } from "../../components/richtext/RichTextToolbar.js";
import { mailBlocksFromMarkup, mailDocToMjml, mailTextKind, newMailBlock, type MailBlockKind, type MailDoc } from "../mailDoc.js";
import { mailLinkFromInput } from "./mailLink.js";
import {
  blockInsertionPoint,
  everyTextBlock,
  insertBlocks,
  insertVariable,
  pastePlainText,
  selectionInOneText,
  selectionInText,
  setTextKind,
  toggleCentred,
} from "./mailWriteCommands.js";
import { MailWriteContext } from "./mailWriteContext.js";
import { createMailWriteExtensions } from "./mailWriteNodes.js";
import { useBlockSlide } from "./useBlockSlide.js";
import "./mail-write.css";

export interface MailWriteHandle {
  /**
   * Puts a variable into the template. `markup` is what the Insert variable menu gives for it: a bare `{{name}}` goes into the
   * text, an element (an image, a wallet badge) becomes a block. A field of a block that the person was typing in, or the address of the
   * link they are making, takes it instead.
   */
  insertVariable: (name: string, markup: string) => void;
}

export interface MailWriteEditorProps {
  /** The template as MJML, and the document it reads as: the editor starts from `doc`, and shows `doc` again when `body` changes without its doing. */
  body: string;
  doc: MailDoc;
  /** Called with the MJML after every change the person makes. */
  onChange: (mjml: string) => void;
  /** The template cannot be changed (an archived event, or its text is not loaded). */
  readOnly: boolean;
  /** The name of the text field, for assistive technology. */
  ariaLabel: string;
  imagePlaceholders: readonly string[];
  imagePreviews: Readonly<Record<string, string>>;
  /** What stands at the right end of the toolbar row: the Insert variable button. */
  barEnd?: ReactNode;
  /** The person started working in the body (the page then inserts variables here, not into the Subject). */
  onWork: () => void;
}

const ADD_BLOCKS: ReadonlyArray<{ kind: MailBlockKind; label: string; icon: string }> = [
  { kind: "text", label: "Text", icon: "align-left" },
  { kind: "button", label: "Button", icon: "click" },
  { kind: "image", label: "Image", icon: "photo" },
  { kind: "divider", label: "Divider", icon: "separator-horizontal" },
];

/** Puts the token at the caret of a text field (of a block, or the address of a link), and tells the field's owner (React only reads a change it is told of). */
function insertIntoField(field: HTMLInputElement, token: string) {
  field.focus();
  field.setRangeText(token, field.selectionStart as number, field.selectionEnd as number, "end");
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/** A few buttons that belong together. The groups, not the buttons, are what wraps onto a second row of a narrow card. */
function ToolGroup({ label, onWork, children }: Readonly<{ label: string; onWork: () => void; children: ReactNode }>) {
  return (
    <fieldset aria-label={label} className="mail-write__group" onFocusCapture={onWork}>
      {children}
    </fieldset>
  );
}

function MailToolbar({
  editor,
  disabled,
  onAdd,
  onWork,
  onAddress,
  end,
}: Readonly<{
  editor: Editor;
  disabled: boolean;
  onAdd: (kind: MailBlockKind) => void;
  onWork: () => void;
  onAddress: (field: HTMLInputElement) => void;
  end?: ReactNode;
}>) {
  const [linkOpen, setLinkOpen] = useState(false);
  const active = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      canUndo: current.can().undo(),
      canRedo: current.can().redo(),
      inText: selectionInText(current),
      inOneText: selectionInOneText(current),
      title: everyTextBlock(current, (mj) => mailTextKind(mj) === "title"),
      small: everyTextBlock(current, (mj) => mailTextKind(mj) === "small"),
      centred: everyTextBlock(current, (mj) => mj["align"] === "center"),
      bold: current.isActive("bold"),
      italic: current.isActive("italic"),
      link: current.isActive("link"),
      bullet: current.isActive("bulletList"),
    }),
  });
  const textOff = disabled || !active.inText;
  // A list is made inside one text block: across two, the button would look on and a click would do nothing.
  const listOff = disabled || !active.inOneText;

  function closeLink() {
    setLinkOpen(false);
    editor.commands.focus();
  }

  return (
    <>
      <div className="mail-write__bar">
        <ToolGroup label="History" onWork={onWork}>
          <ToolbarButton size="sm" label="Undo" icon="arrow-back-up" pressed={false} disabled={disabled || !active.canUndo} onClick={() => editor.chain().focus().undo().run()} />
          <ToolbarButton size="sm" label="Redo" icon="arrow-forward-up" pressed={false} disabled={disabled || !active.canRedo} onClick={() => editor.chain().focus().redo().run()} />
        </ToolGroup>
        <ToolbarRule />
        <ToolGroup label="Text type" onWork={onWork}>
          <ToolbarButton size="sm" label="Title" icon="heading" pressed={active.title} disabled={textOff} onClick={() => setTextKind(editor, "title")} />
          <ToolbarButton size="sm" label="Small text" icon="text-size" pressed={active.small} disabled={textOff} onClick={() => setTextKind(editor, "small")} />
        </ToolGroup>
        <ToolbarRule />
        <ToolGroup label="Text style" onWork={onWork}>
          <ToolbarButton size="sm" label="Bold" icon="bold" pressed={active.bold} disabled={textOff} onClick={() => editor.chain().focus().toggleBold().run()} />
          <ToolbarButton size="sm" label="Italic" icon="italic" pressed={active.italic} disabled={textOff} onClick={() => editor.chain().focus().toggleMark("italic").run()} />
          <ToolbarButton size="sm" label="Link" icon="link" pressed={active.link || linkOpen} disabled={textOff} onClick={() => (linkOpen ? closeLink() : setLinkOpen(true))} />
        </ToolGroup>
        <ToolbarRule />
        <ToolGroup label="Paragraph" onWork={onWork}>
          <ToolbarButton
            size="sm"
            label="Bulleted list"
            icon="list"
            pressed={active.bullet}
            disabled={listOff}
            reason={!textOff && listOff ? "select one text block" : undefined}
            onClick={() => editor.chain().focus().toggleBulletList().run()}
          />
          <ToolbarButton size="sm" label="Centre" icon="align-center" pressed={active.centred} disabled={textOff} onClick={() => toggleCentred(editor)} />
        </ToolGroup>
        <ToolbarRule />
        <ToolGroup label="Add a block" onWork={onWork}>
          <ToolbarButton size="sm" label="Add button" icon="click" pressed={false} disabled={disabled} onClick={() => onAdd("button")} />
          <ToolbarButton size="sm" label="Add image" icon="photo" pressed={false} disabled={disabled} onClick={() => onAdd("image")} />
          <ToolbarButton size="sm" label="Add divider" icon="separator-horizontal" pressed={false} disabled={disabled} onClick={() => onAdd("divider")} />
        </ToolGroup>
        {/* Not a part of the toolbar: it is where the person works that decides what it fills, and a button here that took the focus would move that to the body.
            It stands at the right end of the row of buttons, or alone at the right end of the next row when that is full. */}
        {end && <div className="mail-write__end">{end}</div>}
      </div>
      <Reveal open={linkOpen && !disabled}>
        {linkOpen && !disabled && (
          // The form lies outside the writing surface, which would not see the person go into the address: this does.
          <div
            onFocusCapture={(event) => {
              if (event.target instanceof HTMLInputElement) onAddress(event.target);
            }}
          >
            <LinkForm editor={editor} resolve={mailLinkFromInput} onClose={closeLink} />
          </div>
        )}
      </Reveal>
    </>
  );
}

/**
 * The Write view of a mail template (Tiptap, on ProseMirror): the blocks of the template as one document the person types in,
 * with a toolbar and the fields of the button and image blocks. It writes the MJML back after every change, in the standard
 * frame (see mailDoc.ts), and shows what it is given again when the template changes under it (a revert to the default).
 */
export const MailWriteEditor = forwardRef<MailWriteHandle, MailWriteEditorProps>(function MailWriteEditor(
  { body, doc, onChange, readOnly, ariaLabel, imagePlaceholders, imagePreviews, barEnd, onWork },
  ref,
) {
  const rootRef = useRef<HTMLDivElement>(null);
  // The text field of a block, or the address of a link, that the person last worked in, when that is where they are (the editor's own text is not one).
  const lastField = useRef<HTMLInputElement | null>(null);
  // The MJML this editor last wrote or was given: a `body` that differs from it was changed by someone else.
  const known = useRef(body);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  const extensions = useMemo(createMailWriteExtensions, []);
  const editor = useEditor({
    extensions,
    content: doc,
    editable: !readOnly,
    onUpdate: ({ editor: changed }) => {
      // The schema allows nothing but the blocks of a MailDoc, so this is one (Tiptap types its JSON loosely).
      const mjml = mailDocToMjml(changed.getJSON() as unknown as MailDoc);
      known.current = mjml;
      onChangeRef.current(mjml);
    },
  });

  useBlockSlide(editor, rootRef);

  useEffect(() => {
    // Without `false` Tiptap reports an update, and the page would take the template for edited.
    editor.setEditable(!readOnly, false);
  }, [editor, readOnly]);

  useEffect(() => {
    editor.setOptions({
      editorProps: {
        handlePaste: (_view, event) => {
          pastePlainText(editor, (event.clipboardData as DataTransfer).getData("text/plain"));
          // Always taken, wherever the selection is: a paste on a field block must not replace the block with text.
          return true;
        },
        attributes: { "aria-label": ariaLabel, "aria-multiline": "true", ...(readOnly ? { "aria-readonly": "true" } : {}) },
      },
    });
  }, [editor, ariaLabel, readOnly]);

  const setting = useRef(false);
  useEffect(() => {
    if (body === known.current) return;
    known.current = body;
    setting.current = true;
    editor.commands.setContent(doc, { emitUpdate: false });
    setting.current = false;
  }, [body, doc, editor]);

  // Going into the address is working in the body too: the page then fills it, not the Subject.
  const goIntoAddress = (field: HTMLInputElement) => {
    lastField.current = field;
    onWork();
  };

  // Insert variable stands outside the editor and takes the focus into its search box, so "in the editor" is also: the person has put a
  // caret in it (the selection then stays where it was left), not only that the focus is in it at this moment.
  const worked = useRef(false);
  useEffect(() => {
    const mark = () => {
      // Setting the whole document from the MJML moves the selection too, and is not the person working in the editor.
      if (!setting.current) worked.current = true;
    };
    editor.on("focus", mark);
    editor.on("selectionUpdate", mark);
    return () => {
      editor.off("focus", mark);
      editor.off("selectionUpdate", mark);
    };
  }, [editor]);
  const inEditor = () => worked.current || rootRef.current?.contains(document.activeElement) === true;
  const addBlock = (kind: MailBlockKind) => insertBlocks(editor, [newMailBlock(kind)], blockInsertionPoint(editor, inEditor()));

  useImperativeHandle(
    ref,
    () => ({
      insertVariable(name, markup) {
        // `setEditable(false)` stops typing, not a command, and a field of a block that was worked in may still be on the page.
        if (!editor.isEditable) return;
        const field = lastField.current;
        if (field?.isConnected) {
          insertIntoField(field, `{{${name}}}`);
          return;
        }
        const blocks = mailBlocksFromMarkup(markup);
        // A bare token is text; so is the rare markup that Write cannot show as a block.
        if (blocks === null || markup === `{{${name}}}`) insertVariable(editor, name);
        else insertBlocks(editor, blocks, blockInsertionPoint(editor, inEditor()));
      },
    }),
    [editor],
  );

  const context = useMemo(() => ({ readOnly, imagePlaceholders, imagePreviews }), [readOnly, imagePlaceholders, imagePreviews]);

  return (
    <MailWriteContext.Provider value={context}>
      <div className="mail-write" ref={rootRef}>
        <MailToolbar editor={editor} disabled={readOnly} onAdd={addBlock} onWork={onWork} onAddress={goIntoAddress} end={barEnd} />
        <div
          className="mail-write__surface"
          onFocusCapture={(event) => {
            lastField.current = event.target instanceof HTMLInputElement ? event.target : null;
            onWork();
          }}
        >
          <EditorContent editor={editor} />
          {!readOnly && (
            <div className="mail-write__add">
              <SectionLabel>Add a block</SectionLabel>
              <div className="mail-write__add-tiles">
                {ADD_BLOCKS.map(({ kind, label, icon }) => (
                  <button key={kind} type="button" className="mail-write__add-tile" onClick={() => addBlock(kind)}>
                    <i className={`ti ti-${icon}`} aria-hidden="true" />
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </MailWriteContext.Provider>
  );
});
