import type { EventCustomFieldDto, EventCustomFieldType } from "../api/types.js";

/** How many attendees hold an option: none when the counts are not read yet, or do not name it. */
export function holdersOf(counts: Readonly<Record<string, number>> | null, option: string): number {
  return counts?.[option] ?? 0;
}

/**
 * The options this edit drops by moving the question away from a single choice that attendees hold (every one for a sensitive question,
 * whose counts are not told). Their saved answers stay as they are, but are checked against the new type.
 */
export function droppedOptionsOf(
  field: EventCustomFieldDto | null,
  type: EventCustomFieldType,
  usage: { readonly counts: Readonly<Record<string, number>> | null; readonly hidden: boolean },
): string[] {
  if (field?.type !== "select" || type === "select" || usage.counts === null) return [];
  return (field.options ?? []).filter((option) => usage.hidden || holdersOf(usage.counts, option) > 0);
}
