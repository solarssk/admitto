import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "@typescript-eslint/parser";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const SCAN_ROOT = "apps/admin/src";

/** A notice or a hint says one thing, and a reader takes it in at a glance: about this many words at most (docs/dev/error-and-notice-copy.md, rule 8). */
export const MAX_WORDS = 25;

export interface Copy {
  kind: "Notice" | "hint";
  /** Repo-relative, `/`-separated. */
  file: string;
  line: number;
  words: number;
  text: string;
}

type Node = { type: string; loc?: { start: { line: number } }; [key: string]: unknown };

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string";
}

/** Keys that point back up the tree or hold source positions, not children. */
const NOT_CHILDREN = new Set(["parent", "loc", "range", "tokens", "comments"]);

/**
 * The text of a piece of JSX as the reader sees it: JSX text, string literals, the parts of a template (each `${...}` counts as one word, because
 * what it holds is not known), and for a choice between two texts the longer one. A component or a value on its own (`{message}`) adds nothing.
 */
function textOf(node: unknown): string {
  if (!isNode(node)) return "";
  switch (node.type) {
    case "JSXText":
      return node.value as string;
    case "Literal":
      return typeof node.value === "string" ? node.value : "";
    case "TemplateLiteral": {
      const quasis = node.quasis as { value: { cooked: string } }[];
      const expressions = node.expressions as unknown[];
      return quasis.map((quasi, index) => quasi.value.cooked + (index < expressions.length ? " X " : "")).join("");
    }
    case "JSXExpressionContainer":
      return textOf(node.expression);
    case "JSXElement":
    case "JSXFragment":
      return (node.children as unknown[]).map(textOf).join("");
    case "ConditionalExpression": {
      // By words, not characters: the guard is about words, and a text with more words can have fewer characters.
      const [consequent, alternate] = [textOf(node.consequent), textOf(node.alternate)];
      return countWords(consequent) >= countWords(alternate) ? consequent : alternate;
    }
    case "LogicalExpression":
      return textOf(node.right);
    case "BinaryExpression":
      return textOf(node.left) + textOf(node.right);
    default:
      return "";
  }
}

function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

function jsxName(name: unknown): string | undefined {
  return isNode(name) && name.type === "JSXIdentifier" ? (name.name as string) : undefined;
}

/** Every piece of text written inside a piece of code, in all of its branches: a class name that a condition chooses, or that is built from a list, is found whichever way it goes. */
function stringsIn(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(stringsIn);
  if (!isNode(node)) return [];
  if (node.type === "Literal") return typeof node.value === "string" ? [node.value] : [];
  if (node.type === "TemplateElement") return [(node.value as { cooked: string }).cooked];
  return Object.entries(node).flatMap(([key, child]) => (NOT_CHILDREN.has(key) ? [] : stringsIn(child)));
}

/** True for an element that can carry the class `at-hint`, the grey line a field's hint is drawn in, whether it is a `<p>`, a `<span>` or any other tag, and whatever way its class name is put together. */
function isHintElement(element: Node): boolean {
  const attributes = (element.openingElement as { attributes: Node[] }).attributes;
  const className = attributes.find((attribute) => attribute.type === "JSXAttribute" && jsxName(attribute.name) === "className");
  return className?.value ? stringsIn(className.value).some((text) => text.split(/\s+/).includes("at-hint")) : false;
}

/** Every `<Notice>`, every `hint="..."` and every element of the class `at-hint` of a source, with the words it shows. */
function copiesOf(source: string, file: string): Copy[] {
  const found: Copy[] = [];
  let ast: unknown;
  try {
    ast = parse(source, { jsx: true, range: true, loc: true });
  } catch (error) {
    throw new Error(`copy-length scanner could not parse ${file}: ${String(error)}`, { cause: error });
  }
  const add = (kind: Copy["kind"], node: Node, text: string) => {
    const clean = text.replaceAll(/\s+/g, " ").trim();
    if (clean) found.push({ kind, file, line: node.loc?.start.line ?? 0, words: countWords(clean), text: clean });
  };
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (!isNode(value)) return;
    if (value.type === "JSXElement" && jsxName((value.openingElement as Node).name) === "Notice") add("Notice", value, textOf(value));
    if (value.type === "JSXElement" && isHintElement(value)) add("hint", value, textOf(value));
    if (value.type === "JSXAttribute" && jsxName(value.name) === "hint" && value.value) add("hint", value, textOf(value.value));
    for (const [key, child] of Object.entries(value)) if (!NOT_CHILDREN.has(key)) walk(child);
  };
  walk(ast);
  return found;
}

/** The notices and hints of the given sources (repo-relative path to text). */
export function scanCopy(files: Record<string, string>): Copy[] {
  return Object.entries(files).flatMap(([file, source]) => copiesOf(source, file));
}

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return tsxFiles(path);
    return entry.name.endsWith(".tsx") ? [path] : [];
  });
}

/** The notices and hints of every `.tsx` file of the admin app. */
export function scanAdminCopy(): Copy[] {
  const files: Record<string, string> = {};
  for (const full of tsxFiles(join(REPO_ROOT, SCAN_ROOT))) {
    files[relative(REPO_ROOT, full).split(sep).join("/")] = readFileSync(full, "utf8");
  }
  return scanCopy(files);
}
