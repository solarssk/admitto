import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * A system mail carries an uploaded logo inside itself only when the process has given mail the way to read it (`setMailUploadReader`). Nothing fails
 * when it has not: the logo stays a link. So the wiring is pinned here, where deleting it would otherwise go unseen. The worker is a command of this entry point.
 */
describe("the CLI entry point", () => {
  it("gives mail the way to read a branding upload, from the same storage the app writes it to", () => {
    const source = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
    expect(source).toContain("setMailUploadReader((key) => getDefaultStorage().get(key))");
  });
});
