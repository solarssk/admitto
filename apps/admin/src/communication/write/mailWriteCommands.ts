import type { Editor } from "@tiptap/core";
import type { Node as ProseNode } from "@tiptap/pm/model";
import { NodeSelection, Selection, TextSelection } from "@tiptap/pm/state";
import {
  MAIL_PRESET,
  mailTextKind,
  mailTextNodes,
  newMailBlock,
  type MailAttrs,
  type MailBlock,
} from "../mailDoc.js";

/** The selection that sits in the block starting at `start`: the block itself when it is a field block, else the caret at the start of its text. */
function selectionAt(doc: ProseNode, start: number): Selection {
  return doc.nodeAt(start)?.isAtom ? NodeSelection.create(doc, start) : TextSelection.near(doc.resolve(start + 1));
}

/** Where a new block goes: after the block the selection is in, or at the end when the person is not working in the editor. */
export function blockInsertionPoint(editor: Editor, inEditor: boolean): number {
  const { doc, selection } = editor.state;
  if (!inEditor) return doc.content.size;
  // A field block that is selected, or everything that is selected, ends at the top level; a caret in a text ends in its block.
  return selection.$to.depth === 0 ? selection.$to.pos : selection.$to.after(1);
}

/** Puts blocks into the template at `at` and selects the first of them: a text gets the caret, a field block is the selected block (its fields are shown). */
export function insertBlocks(editor: Editor, blocks: MailBlock[], at: number): void {
  editor
    .chain()
    .insertContentAt(at, blocks)
    .command(({ tr }) => {
      tr.setSelection(selectionAt(tr.doc, at));
      return true;
    })
    .focus()
    .run();
}

/** Moves the block that starts at `pos` one place up or down; the first block cannot go up, nor the last one down. */
export function moveBlock(editor: Editor, pos: number, direction: -1 | 1): void {
  const { doc } = editor.state;
  const index = doc.resolve(pos).index();
  const neighbour = doc.maybeChild(index + direction);
  if (!neighbour) return;
  const block = doc.child(index);
  const start = direction < 0 ? pos - neighbour.nodeSize : pos + neighbour.nodeSize;
  editor
    .chain()
    .command(({ tr }) => {
      tr.delete(pos, pos + block.nodeSize).insert(start, block);
      tr.setSelection(selectionAt(tr.doc, start));
      return true;
    })
    .focus()
    .run();
}

/** Takes the block that starts at `pos` out. The template always keeps one block, so the last one is replaced by an empty text. */
export function removeBlock(editor: Editor, pos: number): void {
  const { doc } = editor.state;
  const block = doc.child(doc.resolve(pos).index());
  editor
    .chain()
    .command(({ tr }) => {
      tr.delete(pos, pos + block.nodeSize);
      // The caret goes to the end of the block before, or to the start of the one that took its place.
      tr.setSelection(Selection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size)), -1));
      return true;
    })
    .focus()
    .run();
}

/** Enter in a line of a text starts a new block. After a title or a small text it is a plain text, so a title is not followed by another one. */
export function splitTextBlock(editor: Editor): boolean {
  const { $from } = editor.state.selection;
  // In a list item Enter starts the next item, and anywhere else it is not this view's to decide.
  if ($from.parent.type.name !== "paragraph" || $from.node(-1).type.name !== "mailText") return false;
  // `tr.deleteSelection()`, not the `deleteSelection` command: that one reports "nothing to do" for a caret, and the chain would
  // report it too, so Enter would count as not handled and the editor's own Enter would split the new block once more.
  return editor
    .chain()
    .command(({ tr }) => {
      tr.deleteSelection();
      const $caret = tr.selection.$from;
      const block = $caret.node(-1);
      const mj = block.attrs["mj"] as MailAttrs;
      const next = mailTextKind(mj) === "text" ? mj : { ...MAIL_PRESET.text };
      tr.split($caret.pos, 2, [{ type: block.type, attrs: { ...block.attrs, mj: next } }, null]);
      return true;
    })
    .run();
}

/** Puts a variable into the text: at the caret when it is in a text, else at the end of the last text block (a text block of its own when there is none). */
export function insertVariable(editor: Editor, name: string): void {
  const variable = { type: "variable", attrs: { name } };
  if (editor.isActive("mailText")) {
    editor.chain().focus().insertContent(variable).run();
    return;
  }
  const { doc } = editor.state;
  let lastEnd = -1;
  doc.forEach((block, offset) => {
    if (block.type.name === "mailText") lastEnd = offset + block.nodeSize - 1;
  });
  if (lastEnd < 0) {
    const block = newMailBlock("text");
    insertBlocks(editor, [{ ...block, content: [{ type: "paragraph", content: [variable] }] } as MailBlock], doc.content.size);
    return;
  }
  editor.chain().setTextSelection(TextSelection.near(doc.resolve(lastEnd), -1).from).insertContent(variable).focus().run();
}

/**
 * A paste is plain text, whatever was copied: the template holds nothing but what the toolbar makes, so a page pasted into it
 * would bring fonts and colours the MJML does not have. A line break in it is a line break of the text. The editor takes the
 * paste wherever the selection is (see its `handlePaste`), so this says nothing about whether it did.
 */
export function pastePlainText(editor: Editor, text: string): void {
  if (!editor.isActive("mailText")) return;
  const lines = text.split(/\r\n|\r|\n/);
  // A paste that ends with a line break would end the text with an empty line.
  while (lines.at(-1) === "") lines.pop();
  const content = lines.flatMap((line, index) => [...(index > 0 ? [{ type: "hardBreak" }] : []), ...mailTextNodes(line)]);
  editor.chain().focus().insertContent(content).run();
}
