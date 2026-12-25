import type { EventCustomFieldDto } from "../api/types.js";
import type { MoveDirection } from "./useFieldFormControls.js";

/** A question and the questions that are shown only when it has a given answer (`show_when`), which hang under it. */
interface FieldNode {
  readonly field: EventCustomFieldDto;
  readonly children: FieldNode[];
}

/** One row of the list: the question, and how deep under another it hangs (0 for a question of its own). */
export interface FieldTreeRow {
  readonly field: EventCustomFieldDto;
  readonly depth: number;
}

/**
 * The questions as a tree: a question with a condition hangs under the question it names, in the order the list has them. A
 * condition that names a question the event does not have, or one that closes a circle, leaves the question where it stands, as a
 * question of its own, so that every question is on the list once.
 */
function buildTree(fields: readonly EventCustomFieldDto[]): FieldNode[] {
  const parentOf = (field: EventCustomFieldDto): EventCustomFieldDto | undefined => {
    const named = field.rules?.show_when?.field;
    return named === undefined ? undefined : fields.find((other) => other.id !== field.id && other.source_field === named);
  };
  const placed = new Set<string>();
  const nodeOf = (field: EventCustomFieldDto): FieldNode => {
    placed.add(field.id);
    const children = fields.filter((other) => !placed.has(other.id) && parentOf(other)?.id === field.id).map(nodeOf);
    return { field, children };
  };
  const roots = fields.filter((field) => parentOf(field) === undefined).map(nodeOf);
  // What is left hangs in a circle of conditions: each starts a tree of its own.
  for (const field of fields) if (!placed.has(field.id)) roots.push(nodeOf(field));
  return roots;
}

function flatten(nodes: readonly FieldNode[]): FieldNode[] {
  return nodes.flatMap((node) => [node, ...flatten(node.children)]);
}

/** The rows of the list, a question and then what hangs under it. */
export function fieldTreeRows(fields: readonly EventCustomFieldDto[]): FieldTreeRow[] {
  const rows: FieldTreeRow[] = [];
  const walk = (nodes: readonly FieldNode[], depth: number): void => {
    for (const node of nodes) {
      rows.push({ field: node.field, depth });
      walk(node.children, depth + 1);
    }
  };
  walk(buildTree(fields), 0);
  return rows;
}

/** The rows a question takes on the list: its own and those of what hangs under it, from `start` up to, not including, `end`. */
export interface RowBlock {
  readonly start: number;
  readonly end: number;
}

/**
 * The blocks of the questions that hang under the same one as the question `id`, in order, and which of them is `id`'s: what a
 * drag of that question can be put between. Null when the question is not on the list.
 */
export function siblingBlocks(rows: readonly FieldTreeRow[], id: string): { blocks: RowBlock[]; index: number } | null {
  const at = rows.findIndex((row) => row.field.id === id);
  if (at < 0) return null;
  const depth = rows[at]!.depth;
  // The rows of the question above it, from its row to the first row that is not under it.
  let from = at;
  while (from > 0 && rows[from - 1]!.depth >= depth) from -= 1;
  let to = at + 1;
  while (to < rows.length && rows[to]!.depth >= depth) to += 1;
  const blocks: RowBlock[] = [];
  for (let row = from; row < to; ) {
    let end = row + 1;
    while (end < to && rows[end]!.depth > depth) end += 1;
    blocks.push({ start: row, end });
    row = end;
  }
  return { blocks, index: blocks.findIndex((block) => block.start === at) };
}

/**
 * The ids in the order the list has after the question `id` was put at place `to` among those that hang under the same one, with
 * what hangs under it going with it; null when it is already there. The order is the order of the tree, which is also the order
 * the guest form asks them in, so a question never comes before the one it waits for.
 */
export function idsAfterPlace(fields: readonly EventCustomFieldDto[], id: string, to: number): string[] | null {
  const roots = buildTree(fields);
  const siblingsOf = (nodes: FieldNode[]): FieldNode[] | null => {
    if (nodes.some((node) => node.field.id === id)) return nodes;
    for (const node of nodes) {
      const found = siblingsOf(node.children);
      if (found) return found;
    }
    return null;
  };
  const siblings = siblingsOf(roots);
  if (!siblings) return null;
  const index = siblings.findIndex((node) => node.field.id === id);
  if (to === index || to < 0 || to >= siblings.length) return null;
  const [moved] = siblings.splice(index, 1);
  siblings.splice(to, 0, moved!);
  return flatten(roots).map((node) => node.field.id);
}

/** The same for one place up or down (the arrow keys on the handle); null when it is at the end. */
export function idsAfterMove(fields: readonly EventCustomFieldDto[], id: string, direction: MoveDirection): string[] | null {
  const siblings = siblingBlocks(fieldTreeRows(fields), id);
  if (!siblings) return null;
  return idsAfterPlace(fields, id, siblings.index + (direction === "up" ? -1 : 1));
}
