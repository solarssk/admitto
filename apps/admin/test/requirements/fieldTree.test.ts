import { describe, expect, it } from "vitest";
import type { EventCustomFieldDto } from "../../src/api/types.js";
import { fieldTreeRows, idsAfterMove, idsAfterPlace, siblingBlocks } from "../../src/requirements/fieldTree.js";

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
});

describe("siblingBlocks", () => {
  const rows = () => fieldTreeRows([question("a"), question("x", "a"), question("y", "a"), question("b"), question("c")]);

  it("gives the rows a question takes with what hangs under it, among those under the same question", () => {
    expect(siblingBlocks(rows(), "b")).toEqual({
      blocks: [
        { start: 0, end: 3 },
        { start: 3, end: 4 },
        { start: 4, end: 5 },
      ],
      index: 1,
    });
    expect(siblingBlocks(rows(), "y")).toEqual({
      blocks: [
        { start: 1, end: 2 },
        { start: 2, end: 3 },
      ],
      index: 1,
    });
  });

  it("is null for a question the list does not have", () => {
    expect(siblingBlocks(rows(), "zzz")).toBeNull();
  });
});

describe("idsAfterPlace", () => {
  const fields = [question("a"), question("x", "a"), question("y", "a"), question("b"), question("c")];

  it("puts a question at a place among those under the same question, with what hangs under it", () => {
    expect(idsAfterPlace(fields, "a", 2)).toEqual(["b", "c", "a", "x", "y"]);
    expect(idsAfterPlace(fields, "c", 0)).toEqual(["c", "a", "x", "y", "b"]);
    expect(idsAfterPlace(fields, "y", 0)).toEqual(["a", "y", "x", "b", "c"]);
  });

  it("is null where it already is, outside the places, or for a question the list does not have", () => {
    expect(idsAfterPlace(fields, "a", 0)).toBeNull();
    expect(idsAfterPlace(fields, "a", 3)).toBeNull();
    expect(idsAfterPlace(fields, "a", -1)).toBeNull();
    expect(idsAfterPlace(fields, "zzz", 0)).toBeNull();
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
