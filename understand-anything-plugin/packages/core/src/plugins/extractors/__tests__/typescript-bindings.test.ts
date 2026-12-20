import { createRequire } from "node:module";
import { Parser, Language } from "web-tree-sitter";
import { beforeAll, describe, expect, it } from "vitest";
import { createTypeScriptBindings } from "../typescript-bindings.js";

const require = createRequire(import.meta.url);
let language: Language;
beforeAll(async () => {
  await Parser.init();
  language = await Language.load(require.resolve("tree-sitter-typescript/tree-sitter-typescript.wasm"));
});

function wrapperRoles(source: string): boolean[] {
  const parser = new Parser();
  parser.setLanguage(language);
  const tree = parser.parse(source)!;
  try {
    expect(tree.rootNode.hasError).toBe(false);
    const bindings = createTypeScriptBindings(tree.rootNode);
    return tree.rootNode.descendantsOfType("variable_declarator")
      .filter(node => node.childForFieldName("name")?.text === "Card")
      .map(node => bindings.isReactWrapper(node.childForFieldName("value")?.childForFieldName("function") ?? null));
  } finally {
    tree.delete();
    parser.delete();
  }
}

describe("React binding writes in lexical and execution scopes", () => {
  it.each([
    "let cached = require('react').memo; function render() { const Card = cached(() => null); } cached = unrelated;",
    "let cached = require('react').memo; function replace() { cached = unrelated; } cached = require('react').memo; const Card = cached(() => null);",
    "let cached = require('react').memo; function render() { cached = unrelated; const Card = cached(() => null); }",
    "let cached = require('react').memo; for (cached of wrappers) { const Card = cached(() => null); }",
    "let cached = require('react').memo; for (cached in wrappers) { const Card = cached(() => null); }",
    "let cached = require('react').memo; while (condition) { const Card = cached(() => null); cached = unrelated; }",
    "let cached = require('react').memo; do { const Card = cached(() => null); cached = unrelated; } while (condition);",
    "let cached = require('react').memo; for (;;) { const Card = cached(() => null); cached = unrelated; }",
    "let cached = unrelated; for (; condition; cached = require('react').memo) { const Card = cached(() => null); }",
    "let cached = unrelated; if (condition) { cached = require('react').memo; } else { const Card = cached(() => null); }",
    "const React = require('react'); for (React.memo of wrappers) { const Card = React.memo(() => null); }",
    "const React = require('react'); while (condition) { const Card = React.memo(() => null); React.memo = unrelated; }",
    "if (condition) { var cached = require('react').memo; } const Card = cached(() => null);",
    "if (condition) { var cached = require('react').memo; } function render() { const Card = cached(() => null); }",
    "let cached = require('react').memo; ({ cached = fallback } = unrelated); const Card = cached(() => null);",
    "const Library = require('react'); function replace() { Library.memo = unrelated; } Library.memo = require('react').forwardRef; const Card = Library.memo(() => null);",
    "memo = unrelated; const Card = memo(() => null);",
    "React.memo = unrelated; const Card = React.memo(() => null);",
  ])("retains uncertainty for writes that can reach the call: %s", source => {
    expect(wrapperRoles(source)).toEqual([false]);
  });

  it.each([
    "const cached = require('react').memo; function render() { const Card = cached(() => null); }",
    "let cached = require('react').memo; function replace() { cached = require('react').memo; } const Card = cached(() => null);",
    "let cached = require('react').memo; if (condition) { cached = require('react').forwardRef; const Card = cached(() => null); }",
    "function render() { const cached = require('react').memo; const Card = cached(() => null); }",
    "const React = require('react'); let Library = React; Library = unrelated; Library.memo = unrelated; const Card = React.memo(() => null);",
    "const React = require('react'); const saved = React.memo; React.memo = unrelated; React.memo = saved; const Card = React.memo(() => null);",
    "const React = require('react'); function replace(React) { React.memo = unrelated; } const Card = React.memo(() => null);",
    "let cached = require('react').memo; for (let cached of wrappers) {} const Card = cached(() => null);",
  ])("preserves verified React values at the call: %s", source => {
    expect(wrapperRoles(source)).toEqual([true]);
  });

  it("distinguishes shadowed and captured bindings at different call sites", () => {
    const source = `let cached = require('react').memo;
function local(cached) { cached = unrelated; const Card = cached(() => null); }
function captured() { const Card = cached(() => null); }
{ const cached = unrelated; const Card = cached(() => null); }
const Card = cached(() => null);`;
    expect(wrapperRoles(source)).toEqual([false, true, false, true]);
  });
});
