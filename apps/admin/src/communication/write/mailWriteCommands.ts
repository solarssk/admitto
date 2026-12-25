import type { Editor } from "@tiptap/core";
import type { Node as ProseNode } from "@tiptap/pm/model";
import { NodeSelection, Selection, TextSelection, type EditorState } from "@tiptap/pm/state";
import {
  MAIL_PRESET,
  mailTextKind,
  mailTextNodes,
  newMailBlock,
  withMailCentered,
  withMailTextKind,
  type MailAttrs,
  type MailBlock,
  type MailTextKind,
} from "../mailDoc.js";

/**
 * The meta of a transaction that moves, adds or takes out a block on purpose (the buttons of a block, the Add buttons): the Write
 * view slides the blocks it moved (useBlockSlide). Typing, Enter and a paste do not carry it, so a line that is typed never slides.
 */
export const BLOCK_SLIDE = "mailBlockSlide";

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
      tr.setSelection(selectionAt(tr.doc, at)).setMeta(BLOCK_SLIDE, true);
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
      tr.setSelection(selectionAt(tr.doc, start)).setMeta(BLOCK_SLIDE, true);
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
      tr.setSelection(Selection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size)), -1)).setMeta(BLOCK_SLIDE, true);
      return true;
    })
    .focus()
    .run();
}

/** The text blocks the selection touches, with where each starts. Their paragraphs and list items are not blocks of their own. */
function selectedTextBlocks({ doc, selection }: Pick<EditorState, "doc" | "selection">): { node: ProseNode; pos: number }[] {
  const blocks: { node: ProseNode; pos: number }[] = [];
  doc.nodesBetween(selection.from, selection.to, (node, pos) => {
    if (node.type.name !== "mailText") return true;
    blocks.push({ node, pos });
    return false;
  });
  return blocks;
}

/** Whether the selection touches any text block (the buttons for a text are off when it does not). */
export function selectionInText(editor: Editor): boolean {
  return selectedTextBlocks(editor.state).length > 0;
}

/**
 * Whether the whole selection lies inside one text block: a list is made inside a block, so a selection that reaches across
 * blocks, or takes in a block that is not a text, has nowhere to make one. Only a text block has anything inside it to select,
 * so ends that share a block (depth 1) are in one text block.
 */
export function selectionInOneText(editor: Editor): boolean {
  const { $from, $to } = editor.state.selection;
  return $from.sharedDepth($to.pos) > 0;
}

/** Whether the selection touches text blocks and every one of them passes `test`: what a toggle button shows as pressed, and what a click on it undoes. */
export function everyTextBlock(editor: Editor, test: (mj: MailAttrs) => boolean): boolean {
  const blocks = selectedTextBlocks(editor.state);
  return blocks.length > 0 && blocks.every(({ node }) => test(node.attrs["mj"] as MailAttrs));
}

/** Changes the attributes of every text block the selection touches; false when it touches none. */
function updateTextBlocks(editor: Editor, change: (mj: MailAttrs) => MailAttrs): boolean {
  return editor
    .chain()
    .focus()
    .command(({ tr, state }) => {
      const blocks = selectedTextBlocks(state);
      for (const { node, pos } of blocks) {
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, mj: change(node.attrs["mj"] as MailAttrs) });
      }
      return blocks.length > 0;
    })
    .run();
}

/** Makes the text blocks of the selection a title or a small text; when they all are one already, they go back to a plain text. */
export function setTextKind(editor: Editor, kind: MailTextKind): boolean {
  const target = everyTextBlock(editor, (mj) => mailTextKind(mj) === kind) ? "text" : kind;
  return updateTextBlocks(editor, (mj) => withMailTextKind(mj, target));
}

/** Centres the text blocks of the selection, or puts them back to the left when all of them are centred. */
export function toggleCentred(editor: Editor): boolean {
  const centre = !everyTextBlock(editor, (mj) => mj["align"] === "center");
  return updateTextBlocks(editor, (mj) => withMailCentered(mj, centre));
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
