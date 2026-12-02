import { describe, expect, it } from "vitest";
import type { EventCustomFieldDto } from "../../src/api/types.js";
import { fieldTreeRows, idsAfterMove } from "../../src/requirements/fieldTree.js";

/** A question with the key and id `key`; `when` names the question whose answer shows it. */
function question(key: string, when?: string): EventCustomFieldDto {
  return {
    id: key,
    source_field: key,
    label: key,
    type: "text",
    rules: when ? { show_when: { field: when, value: true } } : null,
  } as unknown as EventCustomFieldDto;
}

const shape = (fields: EventCustomFieldDto[]) => fieldTreeRows(fields).map((row) => `${row.depth}:${row.field.id}`);

describe("fieldTreeRows", () => {
  it("leaves the questions as they are when none waits for another", () => {
    expect(shape([question("a"), question("b"), question("c")])).toEqual(["0:a", "0:b", "0:c"]);
  });

  it("hangs a question under the one it waits for, wherever the list has it, and deeper for a question that waits for that one", () => {
    const fields = [question("c", "b"), question("a"), question("b", "a"), question("d")];
    expect(shape(fields)).toEqual(["0:a", "1:b", "2:c", "0:d"]);
  });

  it("keeps a question whose condition names a question the event does not have, or that waits for itself or in a circle, as a question of its own", () => {
    expect(shape([question("a", "gone"), question("b", "b")])).toEqual(["0:a", "0:b"]);
    const circle = shape([question("a", "b"), question("b", "a")]);
    expect(circle).toHaveLength(2);
    expect(new Set(circle.map((row) => row.split(":")[1]))).toEqual(new Set(["a", "b"]));
  });

  it("tells the first and the last among those under the same question", () => {
    const rows = fieldTreeRows([question("a"), question("x", "a"), question("y", "a"), question("b")]);
    const of = (id: string) => rows.find((row) => row.field.id === id)!;
    expect([of("a").first, of("a").last]).toEqual([true, false]);
    expect([of("x").first, of("x").last]).toEqual([true, false]);
    expect([of("y").first, of("y").last]).toEqual([false, true]);
    expect([of("b").first, of("b").last]).toEqual([false, true]);
  });
});

describe("idsAfterMove", () => {
  const fields = [question("a"), question("x", "a"), question("y", "a"), question("b")];

  it("moves a question with what hangs under it, one place among the questions of its own", () => {
    expect(idsAfterMove(fields, "a", "down")).toEqual(["b", "a", "x", "y"]);
    expect(idsAfterMove(fields, "b", "up")).toEqual(["b", "a", "x", "y"]);
  });

  it("moves a question that hangs under another only among those under the same one, and never out from under it", () => {
    expect(idsAfterMove(fields, "x", "down")).toEqual(["a", "y", "x", "b"]);
    expect(idsAfterMove(fields, "y", "up")).toEqual(["a", "y", "x", "b"]);
    expect(idsAfterMove(fields, "x", "up")).toBeNull();
    expect(idsAfterMove(fields, "y", "down")).toBeNull();
  });

  it("is null for the ends of the list and for a question the list does not have", () => {
    expect(idsAfterMove(fields, "a", "up")).toBeNull();
    expect(idsAfterMove(fields, "b", "down")).toBeNull();
    expect(idsAfterMove(fields, "nope", "up")).toBeNull();
  });

  it("writes the order of the tree, so that the guest form asks a question after the one it waits for", () => {
    expect(idsAfterMove([question("x", "a"), question("a"), question("b")], "b", "up")).toEqual(["b", "a", "x"]);
  });
});
