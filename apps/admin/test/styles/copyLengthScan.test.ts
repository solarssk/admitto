import { describe, expect, it } from "vitest";
import { scanCopy } from "./copyLengthScan.js";

const FILE = "apps/admin/src/components/Panel.tsx";
const scan = (source: string) => scanCopy({ [FILE]: source });

describe("copy-length scanner", () => {
  it("counts the words of a Notice, markup inside it included, and says where it is", () => {
    const [copy] = scan(`const a = (
  <Notice variant="info">
    <strong>Before you enable,</strong> run <strong>Test connection</strong>. A wrong URL
    can lock staff out.
  </Notice>
);`);
    expect(copy).toMatchObject({ kind: "Notice", file: FILE, line: 2, words: 13 });
    expect(copy!.text).toBe("Before you enable, run Test connection. A wrong URL can lock staff out.");
  });

  it("reads a hint written as a string, as a string in braces and as a template", () => {
    const copies = scan(`const a = <Input hint="One two three" />;
const b = <Input hint={"Four five"} />;
const c = <Input hint={\`Six \${name} seven\`} />;`);
    expect(copies.map((c) => [c.kind, c.words])).toEqual([["hint", 3], ["hint", 2], ["hint", 3]]);
  });

  it("counts only what is written: a value inside a sentence of a template adds one word, a value or a component on its own adds none", () => {
    expect(scan("const a = <Notice>Saved {count} times {extra}</Notice>;")[0]!.words).toBe(2);
    expect(scan("const a = <Notice>{`Saved ${count} times`}</Notice>;")[0]!.words).toBe(3);
    expect(scan("const a = <Notice>Saved <Icon /> now</Notice>;")[0]!.words).toBe(2);
    expect(scan("const a = <Notice>{message}</Notice>;")).toEqual([]);
  });

  it("takes the longer text of a choice between two", () => {
    const [copy] = scan(`const a = <Notice>{isSa ? <>Ask a superadmin to set one up now.</> : <>Set one.</>}</Notice>;`);
    expect(copy!.words).toBe(8);
  });

  it("ignores a hint that is not text, and other components", () => {
    expect(scan("const a = <Input hint={hint} />;")).toEqual([]);
    expect(scan("const a = <Banner>Plenty of words in here</Banner>;")).toEqual([]);
  });
});
