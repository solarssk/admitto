import { describe, expect, it } from "vitest";
import type { EventCustomFieldDto } from "../../src/api/types.js";
import { droppedOptionsOf, holdersOf } from "../../src/requirements/optionRisk.js";

const select = (options: string[] | null | undefined) => ({ type: "select", options }) as unknown as EventCustomFieldDto;

describe("holdersOf", () => {
  it("is the count of the option, and none while the counts are not read or do not name it", () => {
    expect(holdersOf({ Vegan: 3 }, "Vegan")).toBe(3);
    expect(holdersOf({ Vegan: 3 }, "Other")).toBe(0);
    expect(holdersOf(null, "Vegan")).toBe(0);
  });
});

describe("droppedOptionsOf", () => {
  const counts = { Vegan: 2, Meat: 0 };

  it("names the options that attendees hold when a single choice moves to another type", () => {
    expect(droppedOptionsOf(select(["Vegan", "Meat"]), "text", { counts, hidden: false })).toEqual(["Vegan"]);
  });

  it("names every option for a question whose counts are hidden", () => {
    expect(droppedOptionsOf(select(["Vegan", "Meat"]), "text", { counts, hidden: true })).toEqual(["Vegan", "Meat"]);
  });

  it("names none for a choice that has no options, a field that is not a single choice, a type that stays one, or counts not read", () => {
    expect(droppedOptionsOf(select(null), "text", { counts, hidden: false })).toEqual([]);
    expect(droppedOptionsOf({ type: "text" } as EventCustomFieldDto, "select", { counts, hidden: false })).toEqual([]);
    expect(droppedOptionsOf(null, "text", { counts, hidden: false })).toEqual([]);
    expect(droppedOptionsOf(select(["Vegan"]), "select", { counts, hidden: false })).toEqual([]);
    expect(droppedOptionsOf(select(["Vegan"]), "text", { counts: null, hidden: false })).toEqual([]);
  });
});
