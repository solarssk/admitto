import type { EventCustomFieldDto } from "../api/types.js";
import type { MoveDirection } from "./useFieldFormControls.js";

/** A question and the questions that are shown only when it has a given answer (`show_when`), which hang under it. */
interface FieldNode {
  readonly field: EventCustomFieldDto;
  readonly children: FieldNode[];
}

/** One row of the list: the question, how deep under another it hangs (0 for a question of its own) and whether the arrows can
 * move it, among the questions that hang under the same one. */
export interface FieldTreeRow {
  readonly field: EventCustomFieldDto;
  readonly depth: number;
  readonly first: boolean;
  readonly last: boolean;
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
    nodes.forEach((node, index) => {
      rows.push({ field: node.field, depth, first: index === 0, last: index === nodes.length - 1 });
      walk(node.children, depth + 1);
    });
  };
  walk(buildTree(fields), 0);
  return rows;
}

/**
 * The ids in the order the list has after an arrow moved a question one place among those that hang under the same one, with what
 * hangs under it going with it; null when it is at the end. The order is the order of the tree, which is also the order the guest
 * form asks them in, so a question never comes before the one it waits for.
 */
export function idsAfterMove(fields: readonly EventCustomFieldDto[], id: string, direction: MoveDirection): string[] | null {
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
  const target = direction === "up" ? index - 1 : index + 1;
  if (target < 0 || target >= siblings.length) return null;
  const [moved] = siblings.splice(index, 1);
  siblings.splice(target, 0, moved!);
  return flatten(roots).map((node) => node.field.id);
}
