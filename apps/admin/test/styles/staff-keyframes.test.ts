import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const staff = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../src/staff.css"), "utf8");

describe("staff.css animations", () => {
  it("defines the keyframes of every animation it names, so that removing one rule cannot stop another element from moving", () => {
    const defined = new Set([...staff.matchAll(/@keyframes\s+([\w-]+)/g)].map((match) => match[1]));
    const used = [...staff.matchAll(/\banimation(?:-name)?:\s*([\w-]+)/g)].map((match) => match[1]).filter((name) => name !== "none");
    expect(used.length).toBeGreaterThan(0);
    for (const name of used) expect(defined.has(name), `no @keyframes ${name}`).toBe(true);
  });
});
