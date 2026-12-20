import { createRequire } from "node:module";
import { Parser, Language } from "web-tree-sitter";
import { beforeAll, describe, expect, it } from "vitest";
import { createTypeScriptBindings } from "../typescript-bindings.js";

const require = createRequire(import.meta.url);
let language: Language;
let javascript: Language;
beforeAll(async () => {
  await Parser.init();
  language = await Language.load(require.resolve("tree-sitter-typescript/tree-sitter-typescript.wasm"));
  javascript = await Language.load(require.resolve("tree-sitter-javascript/tree-sitter-javascript.wasm"));
});

function wrapperRoles(source: string, callee?: string, grammar = language): boolean[] {
  const parser = new Parser();
  parser.setLanguage(grammar);
  const tree = parser.parse(source)!;
  try {
    expect(tree.rootNode.hasError).toBe(false);
    const bindings = createTypeScriptBindings(tree.rootNode);
    const calls = callee
      ? tree.rootNode.descendantsOfType("call_expression").filter(node => node.childForFieldName("function")?.text === callee)
      : tree.rootNode.descendantsOfType("variable_declarator")
        .filter(node => node.childForFieldName("name")?.text === "Card")
        .map(node => node.childForFieldName("value"));
    return calls.map(node => bindings.isReactWrapper(node?.childForFieldName("function") ?? null));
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

describe.each(["TypeScript", "JavaScript"])("React deferred execution with the real %s grammar", grammarName => {
  it.each([
    "let cached = require('react').memo; class Replace { value = (cached = unrelated); } cached = require('react').memo; new Replace(); const Card = cached(() => null);",
    "let cached = require('react').memo; class Replace { #value = (cached = unrelated); } cached = require('react').memo; new Replace(); const Card = cached(() => null);",
    "let cached = require('react').memo; class Replace { static = (cached = unrelated); } cached = require('react').memo; new Replace(); const Card = cached(() => null);",
    "let cached = require('react').memo; const Replace = class { value = (cached = unrelated); }; cached = require('react').memo; new Replace(); const Card = cached(() => null);",
    "import { memo } from 'react'; const React = require('react'); class Replace { value = (React.memo = unrelated); } React.memo = memo; new Replace(); const Card = React.memo(() => null);",
    "import { memo } from 'react'; const React = require('react'); const Alias = React; class Replace { value = (Alias.memo = unrelated); } React.memo = memo; new Replace(); const Card = React.memo(() => null);",
  ])("retains deferred instance-field writes across a subsequent assignment: %s", source => {
    expect(wrapperRoles(source, undefined, grammarName === "TypeScript" ? language : javascript)).toEqual([false]);
  });

  it.each([
    "let cached = require('react').memo; class Replace { static value = (cached = unrelated); } cached = require('react').memo; new Replace(); const Card = cached(() => null);",
    "let cached = require('react').memo; class Replace { static #value = (cached = unrelated); } cached = require('react').memo; new Replace(); const Card = cached(() => null);",
    "let cached = require('react').memo; class Replace { static { cached = unrelated; } } cached = require('react').memo; new Replace(); const Card = cached(() => null);",
    "let cached = require('react').memo; class Replace { [cached = unrelated] = null; } cached = require('react').memo; new Replace(); const Card = cached(() => null);",
    "let cached = require('react').memo; class Replace { value = ((cached) => { cached = unrelated; })(unrelated); } const Card = cached(() => null);",
    "let cached = require('react').memo; class Replace { value = (cached = require('react').memo); } const Card = cached(() => null);",
    "import { memo } from 'react'; const React = require('react'); class Replace { static value = (React.memo = unrelated); } React.memo = memo; new Replace(); const Card = React.memo(() => null);",
    "import { memo } from 'react'; const React = require('react'); class Replace { [React.memo = unrelated] = null; } React.memo = memo; new Replace(); const Card = React.memo(() => null);",
  ])("preserves eager static and computed-key evaluation and verified instance writes: %s", source => {
    expect(wrapperRoles(source, undefined, grammarName === "TypeScript" ? language : javascript)).toEqual([true]);
  });

  it.each([
    "while (cached(() => null)) { cached = () => false; }",
    "for (; cached(() => null);) { cached = () => false; }",
    "for (;; cached(() => null)) { cached = () => false; }",
    "do { cached = () => false; } while (cached(() => null));",
    "for (; cached(() => null); cached = () => false) {}",
    "while ((cached(() => null), cached = () => false)) {}",
    "for (; (cached(() => null), cached = () => false);) {}",
    "for (;; (cached(() => null), cached = () => false)) {}",
    "for (holder[cached(() => null)] of items) { cached = () => false; }",
  ])("tracks backedges into every repeated loop region: %s", loop => {
    const source = `let cached = require('react').memo; ${loop}`;
    expect(wrapperRoles(source, "cached", grammarName === "TypeScript" ? language : javascript)).toEqual([false]);
  });

  it.each([
    "while (cached(() => null)) { cached = require('react').memo; }",
    "while (cached(() => null)) { let cached = unrelated; cached = other; }",
    "for (cached(() => null); condition;) { cached = () => false; }",
    "for (const item of cached(() => null)) { cached = () => false; }",
    "for (const item in cached(() => null)) { cached = () => false; }",
  ])("preserves one-time loop setup and verified repeated writes: %s", loop => {
    const source = `let cached = require('react').memo; ${loop}`;
    expect(wrapperRoles(source, "cached", grammarName === "TypeScript" ? language : javascript)).toEqual([true]);
  });

  it.each([
    ["while (React.memo(() => null)) { React.memo = unrelated; }", false],
    ["for (;; React.memo(() => null)) { React.memo = unrelated; }", false],
    ["while (React.memo(() => null)) { React[member] = unrelated; }", false],
    ["for (React.memo(() => null); condition;) { React.memo = unrelated; }", true],
    ["for (const item of React.memo(() => null)) { React.memo = unrelated; }", true],
    ["while (React.memo(() => null)) { React.other = unrelated; }", true],
  ])("tracks namespace mutations across loop regions: %s", (loop, expected) => {
    const source = `const React = require('react'); ${loop}`;
    expect(wrapperRoles(source, "React.memo", grammarName === "TypeScript" ? language : javascript)).toEqual([expected]);
  });
});

describe("React namespace write indexing", () => {
  it.each(["memo", "forwardRef"])("keeps dynamic writes ordered with named %s writes", member => {
    const prefix = `const React = require('react'); const original = React.${member}; React.other = unrelated;`;
    const call = `const Card = React.${member}(() => null);`;
    expect(wrapperRoles(`${prefix} React[member] = unrelated; React.${member} = original; ${call}`)).toEqual([true]);
    expect(wrapperRoles(`${prefix} React.${member} = original; React[member] = unrelated; ${call}`)).toEqual([false]);
    expect(wrapperRoles(`${prefix} React.other = original; React[member] = unrelated; ${call}`)).toEqual([false]);
  });

  it("separates writes to known React members", () => {
    expect(wrapperRoles("const React = require('react'); React.forwardRef = unrelated; const Card = React.memo(() => null);")).toEqual([true]);
    expect(wrapperRoles("const React = require('react'); React.memo = unrelated; const Card = React.forwardRef(() => null);")).toEqual([true]);
  });
});
