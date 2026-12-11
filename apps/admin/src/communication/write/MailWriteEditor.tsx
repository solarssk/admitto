import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { Button } from "@admitto/ui";
import { mailBlocksFromMarkup, mailDocToMjml, newMailBlock, type MailBlockKind, type MailDoc } from "../mailDoc.js";
import { blockInsertionPoint, insertBlocks, insertVariable, pastePlainText } from "./mailWriteCommands.js";
import { MailWriteContext } from "./mailWriteContext.js";
import { createMailWriteExtensions } from "./mailWriteNodes.js";
import "./mail-write.css";

export interface MailWriteHandle {
  /**
   * Puts a variable into the template. `markup` is what the Insert variable menu gives for it: a bare `{{name}}` goes into the
   * text, an element (an image, a wallet badge) becomes a block. A field of a block that the person was typing in takes it instead.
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
  /** The person started working in the body (the page then inserts variables here, not into the Subject). */
  onWork: () => void;
}

const ADD_BLOCKS: ReadonlyArray<{ kind: MailBlockKind; label: string }> = [
  { kind: "text", label: "Text" },
  { kind: "button", label: "Button" },
  { kind: "image", label: "Image" },
  { kind: "divider", label: "Divider" },
];

/** Puts the token at the caret of a text field of a block, and tells the field's owner (React only reads a change it is told of). */
function insertIntoField(field: HTMLInputElement, token: string) {
  field.focus();
  field.setRangeText(token, field.selectionStart as number, field.selectionEnd as number, "end");
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * The Write view of a mail template (Tiptap, on ProseMirror): the blocks of the template as one document the person types in,
 * with the fields of the button and image blocks. It writes the MJML back after every change, in the standard
 * frame (see mailDoc.ts), and shows what it is given again when the template changes under it (a revert to the default).
 */
export const MailWriteEditor = forwardRef<MailWriteHandle, MailWriteEditorProps>(function MailWriteEditor(
  { body, doc, onChange, readOnly, ariaLabel, imagePlaceholders, imagePreviews, onWork },
  ref,
) {
  const rootRef = useRef<HTMLDivElement>(null);
  // The text field of a block that the person last worked in, when that is where they are (the editor's own text is not one).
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

  useEffect(() => {
    if (body === known.current) return;
    known.current = body;
    editor.commands.setContent(doc, { emitUpdate: false });
  }, [body, doc, editor]);

  const inEditor = () => rootRef.current?.contains(document.activeElement) === true;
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
              <i className="ti ti-plus" aria-hidden="true" /> Add:
              {ADD_BLOCKS.map(({ kind, label }) => (
                <Button key={kind} type="button" variant="ghost" size="sm" onClick={() => addBlock(kind)}>
                  {label}
                </Button>
              ))}
            </div>
          )}
        </div>
      </div>
    </MailWriteContext.Provider>
  );
});
