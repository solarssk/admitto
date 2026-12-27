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

  it("takes the choice with more words, not the one with more characters", () => {
    // The first choice has 8 words in 15 characters, the second 3 words in over 70: by characters the second would win and the guard would see 3 words.
    const [copy] = scan(
      `const a = <Notice>{isSa ? <>a b c d e f g h</> : <>Supercalifragilisticexpialidocious Pneumonoultramicroscopicsilicovolcanoconiosis Floccinaucinihilipilification</>}</Notice>;`,
    );
    expect(copy!.words).toBe(8);
  });

  it("reads a static hint written as an element of the class at-hint, whatever the tag", () => {
    const copies = scan(`const a = <p className="at-hint">One two three</p>;
const b = <span className="at-hint">Four five</span>;
const c = <div className={"at-hint at-hint--error"}>Six seven eight nine</div>;
const d = <p className={\`at-hint \${tone}\`}>Ten <strong>eleven</strong></p>;`);
    expect(copies.map((c) => [c.kind, c.words, c.line])).toEqual([["hint", 3, 1], ["hint", 2, 2], ["hint", 4, 3], ["hint", 2, 4]]);
  });

  it("finds the class at-hint in every branch of a condition, in a list and in a call that builds a class name", () => {
    // 26 words under a class that a condition chooses: taking the branch with more words would pick the other class and skip this hint.
    const words = Array.from({ length: 26 }, (_, index) => `w${index + 1}`).join(" ");
    const copies = scan(`const a = <p className={hideLabel ? "settings-card-intro" : "at-hint"}>${words}</p>;
const b = <p className={["at-hint", muted && "at-hint--muted"].filter(Boolean).join(" ")}>One two</p>;
const c = <p className={cx("field", loud && "at-hint")}>Three four five</p>;
const d = <p className={ready ? "other" : "again"}>Six</p>;`);
    expect(copies.map((c) => [c.kind, c.words, c.line])).toEqual([["hint", 26, 1], ["hint", 2, 2], ["hint", 3, 3]]);
  });

  it("does not take a class that only looks like at-hint, an element with no static text, or a class that is not text", () => {
    expect(scan(`const a = <p className="at-hinted">One two</p>;`)).toEqual([]);
    expect(scan(`const a = <p className="my-at-hint">One two</p>;`)).toEqual([]);
    expect(scan(`const a = <p className="at-hint">{hint}</p>;`)).toEqual([]);
    expect(scan(`const a = <p className={cls}>One two</p>;`)).toEqual([]);
    expect(scan(`const a = <p>One two</p>;`)).toEqual([]);
  });

  it("ignores a hint that is not text, and other components", () => {
    expect(scan("const a = <Input hint={hint} />;")).toEqual([]);
    expect(scan("const a = <Banner>Plenty of words in here</Banner>;")).toEqual([]);
  });
});
