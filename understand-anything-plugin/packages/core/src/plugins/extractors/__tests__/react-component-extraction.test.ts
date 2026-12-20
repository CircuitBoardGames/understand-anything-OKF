import { beforeAll, describe, expect, it } from "vitest";
import { TreeSitterPlugin } from "../../tree-sitter-plugin.js";

const plugin = new TreeSitterPlugin();
beforeAll(async () => { await plugin.init(); });

describe("React component extraction", () => {
  it.each([
    ["export default function named() {}", ["named"], [], ["named"]],
    ["export default function () {}", ["default"], [], ["default"]],
    ["export default class Named {}", [], ["Named"], ["default"]],
    ["export default class {}", [], ["default"], ["default"]],
    ["export default 42;", [], [], ["default"]],
  ])("retains default export identity without duplicates: %s", (source, functions, classes, exports) => {
    const analysis = plugin.analyzeFile("module.ts", source as string);
    expect(analysis.functions.map(fn => fn.name)).toEqual(functions);
    expect(analysis.classes.map(cls => cls.name)).toEqual(classes);
    expect(analysis.exports.map(exported => exported.name)).toEqual(exports);
  });

  it.each([
    ["import { memo as cached } from 'react'; export const Card = cached(() => <div/>);", "Card"],
    ["import * as R from 'react'; export const Card = R.forwardRef(() => <div/>);", "Card"],
    ["const { memo: cached } = require('react'); export const Card = cached(() => <div/>);", "Card"],
    ["const memo = require('react').memo; export const Card = memo(() => <div/>);", "Card"],
    ["const cached = require('react')['memo']; export const Card = cached(() => <div/>);", "Card"],
    ["import React from 'react'; const { memo } = React; export const Card = memo(() => <div/>);", "Card"],
    ["import * as React from 'react'; const { forwardRef: forwarded } = React; export const Card = forwarded(() => <div/>);", "Card"],
    ["import React from 'react'; const Library = React; const cached = Library.memo; export const Card = cached(() => <div/>);", "Card"],
    ["const memo = require('other').memo; export const Card = memo(() => <div/>);", "Card.arguments[0]"],
    ["import React from 'other'; const { memo } = React; export const Card = memo(() => <div/>);", "Card.arguments[0]"],
    ["const require = custom; const memo = require('react').memo; export const Card = memo(() => <div/>);", "Card.arguments[0]"],
    ["const memo = cached; const cached = memo; export const Card = memo(() => <div/>);", "Card.arguments[0]"],
    ["const { other: React } = require('react'); export const Card = React.memo(() => <div/>);", "Card.arguments[0]"],
    ["import { memo } from 'other'; export const Card = memo(() => <div/>);", "Card.arguments[0]"],
    ["import Other from 'other'; export const Card = Other.memo(() => <div/>);", "Card.arguments[0]"],
    ["const memo = custom; export const Card = memo(() => <div/>);", "Card.arguments[0]"],
    ["const React = custom; export const Card = React.memo(() => <div/>);", "Card.arguments[0]"],
  ])("uses wrapper bindings to establish identity: %s", (source, name) => {
    expect(plugin.analyzeFile("Card.tsx", source).functions.map(fn => fn.name)).toEqual([name]);
  });

  it.each([
    "let cached = require('react').memo; cached = unrelated;",
    "import { memo as original } from 'react'; let cached = original; cached = unrelated;",
    "const React = require('react'); let { memo: cached } = React; cached = unrelated;",
    "let cached = require('react').memo; cached ||= unrelated;",
    "let cached = require('react').memo; cached++;",
    "let cached = require('react').memo; ({ memo: cached } = unrelated);",
    "let cached = require('react').memo; ({ cached } = unrelated);",
    "let cached = require('react').memo; ({ memo: cached = fallback } = unrelated);",
    "let cached = require('react').memo; ({ nested: { memo: cached } } = unrelated);",
    "let cached = require('react').memo; [cached] = unrelated;",
    "let cached = require('react').memo; [...cached] = unrelated;",
    "let cached = require('react').memo; ({ ...cached } = unrelated);",
    "let cached = require('react').memo; for (cached of wrappers) {}",
    "let cached = require('react').memo; for (cached in wrappers) {}",
    "let cached = require('react').memo; { cached = unrelated; }",
    "let cached = require('react').memo; if (condition) cached = unrelated;",
    "let cached = require('react').memo; condition && (cached = unrelated);",
    "let cached = require('react').memo; (cached as Function) = unrelated;",
    "var cached = require('react').memo; var cached = unrelated;",
    "let Library = require('react'); Library = unrelated; const cached = Library.memo;",
    "let Library = require('react'); [Library] = namespaces; const { memo: cached } = Library;",
    "let cached = require('react').memo; function replace() { cached = unrelated; } replace();",
    "let cached = require('react').memo; const replace = () => { cached = unrelated; }; replace();",
    "let cached = require('react').memo; const replacement = { replace() { cached = unrelated; } }; replacement.replace();",
    "require = unrelated; const cached = require('react').memo;",
    "memo = unrelated; const cached = memo;",
    "React = unrelated; const cached = React.memo;",
  ])("does not retain a React role after an unverifiable binding write: %s", source => {
    const content = `${source}\nexport const Card = cached((props: Props) => render(props));`;
    const parsed = plugin.analyzeFileStrict("Card.tsx", content);
    expect(parsed.status).toBe("succeeded");
    const analysis = plugin.analyzeFile("Card.tsx", content);
    expect(analysis.functions.map(fn => fn.name)).toContain("Card.arguments[0]");
    expect(analysis.functions.map(fn => fn.name)).not.toContain("Card");
    expect(plugin.extractCallGraph("Card.tsx", content)).toContainEqual({ caller: "Card.arguments[0]", callee: "render", lineNumber: 2 });
  });

  it.each([
    "Library.memo = unrelated;",
    "Library['memo'] = unrelated;",
    "Library[member] = unrelated;",
    "Library.memo ||= unrelated;",
    "Library.memo++;",
    "delete Library.memo;",
    "({ memo: Library.memo } = unrelated);",
    "[Library.memo] = unrelated;",
    "const Alias = Library; Alias.memo = unrelated;",
    "let Alias = Library; if (condition) Alias = unrelated; Alias.memo = unrelated;",
    "function replace() { Library.memo = unrelated; } replace();",
  ])("invalidates namespace members and subsequent property aliases: %s", mutation => {
    const content = `import React from 'react'; const Library = React; ${mutation}
const { memo: cached } = React;
export const Card = cached((props: Props) => render(props));
export const Panel = Library.memo(() => null);`;
    expect(plugin.analyzeFileStrict("Card.tsx", content).status).toBe("succeeded");
    const names = plugin.analyzeFile("Card.tsx", content).functions.map(fn => fn.name);
    expect(names).toContain("Card.arguments[0]");
    expect(names).toContain("Panel.arguments[0]");
    expect(names).not.toContain("Card");
    expect(names).not.toContain("Panel");
  });

  it.each([
    "let cached = require('react').memo; cached = require('react').memo;",
    "let cached; cached = require('react').memo;",
    "let cached = unrelated; cached = require('react').memo;",
    "let cached = require('react').memo; ({ memo: cached } = require('react'));",
    "let Library = require('react'); Library = require('react'); const cached = Library.memo;",
    "let Library = require('react'); const Alias = Library; Library = unrelated; const cached = Alias.memo;",
    "let original = require('react').memo; const cached = original; original = unrelated;",
    "let cached = require('react').memo; { let cached; cached = unrelated; }",
    "let cached = require('react').memo; function replace(cached) { cached = unrelated; }",
    "let cached = require('react').memo; function replace() { var cached; cached = unrelated; }",
    "let cached = require('react').memo; try { run(); } catch (cached) { cached = unrelated; }",
    "let cached = require('react').memo; for (let cached of wrappers) { cached = unrelated; }",
    "let cached = require('react').memo; if (condition) cached = require('react').forwardRef;",
    "let cached = require('react').memo; cached.displayName = 'Cached';",
    "var cached = require('react').memo; var cached;",
    "const Library = require('react'); Library.other = unrelated; const cached = Library.memo;",
    "const Library = require('react'); const cached = Library.memo; Library.memo = unrelated;",
    "const Library = require('react'); const cached = Library.memo; Library.memo = cached;",
    "const Library = require('react'); { const Library = unrelated; Library.memo = unrelated; } const cached = Library.memo;",
  ])("preserves verified assignments, captured values and independent scopes: %s", source => {
    const content = `${source}\nexport const Card = cached((props: Props) => render(props));`;
    expect(plugin.analyzeFileStrict("Card.tsx", content).status).toBe("succeeded");
    expect(plugin.analyzeFile("Card.tsx", content).functions.map(fn => fn.name)).toContain("Card");
    expect(plugin.extractCallGraph("Card.tsx", content)).toContainEqual({ caller: "Card", callee: "render", lineNumber: 2 });
  });

  it("resolves each use before and after a binding reassignment", () => {
    const source = `let cached = require('react').memo;
export const Before = cached(() => null);
cached = unrelated;
export const After = cached(() => null);`;
    expect(plugin.analyzeFileStrict("Card.tsx", source).status).toBe("succeeded");
    expect(plugin.analyzeFile("Card.tsx", source).functions.map(fn => fn.name)).toEqual(["Before", "After.arguments[0]"]);
  });

  it.each(["Card.js", "Card.jsx", "Card.ts", "Card.tsx"])("invalidates both React wrapper roles with the real grammar for %s", filePath => {
    const source = `let cached = require('react').memo;
let forwarded = require('react').forwardRef;
cached = unrelated;
forwarded = unrelated;
export const Card = cached(() => render());
export const Input = forwarded(() => render());`;
    expect(plugin.analyzeFileStrict(filePath, source).status).toBe("succeeded");
    expect(plugin.analyzeFile(filePath, source).functions.map(fn => fn.name)).toEqual(["Card.arguments[0]", "Input.arguments[0]"]);
    expect(plugin.extractCallGraph(filePath, source)).toEqual(expect.arrayContaining([
      { caller: "Card.arguments[0]", callee: "render", lineNumber: 5 },
      { caller: "Input.arguments[0]", callee: "render", lineNumber: 6 },
    ]));
  });

  it.each(["Card.js", "Card.jsx", "Card.ts", "Card.tsx"])("retains callback ownership after deferred instance-field writes for %s", filePath => {
    const source = `let cached = require('react').memo;
class Replace { value = (cached = unrelated); }
cached = require('react').memo;
new Replace();
export const Card = cached(() => render());`;
    expect(plugin.analyzeFileStrict(filePath, source).status).toBe("succeeded");
    const names = plugin.analyzeFile(filePath, source).functions.map(fn => fn.name);
    expect(names).toContain("Card.arguments[0]");
    expect(names).not.toContain("Card");
    expect(plugin.extractCallGraph(filePath, source)).toContainEqual({ caller: "Card.arguments[0]", callee: "render", lineNumber: 5 });
  });

  it.each([
    ["export const Card = memo((props: Props) => <section>{render(props)}</section>);", "Card"],
    ["export const Card = React.memo(React.forwardRef((props: Props, ref) => <section ref={ref}>{render(props)}</section>));", "Card"],
    ["export default memo((props: Props) => <section>{render(props)}</section>);", "default"],
    ["export default (props: Props) => <section>{render(props)}</section>;", "default"],
  ])("preserves component identity and call ownership for %s", (source, name) => {
    const analysis = plugin.analyzeFile("Card.tsx", source);
    expect(analysis.functions.map(fn => fn.name)).toEqual([name]);
    expect(analysis.exports.map(exported => exported.name)).toEqual([name]);
    expect(analysis.functions[0].params[0]).toBe("props");
    expect(plugin.extractCallGraph("Card.tsx", source)).toContainEqual({ caller: name, callee: "render", lineNumber: 1 });
  });

  it("retains multiline component ranges and separate comparison callbacks", () => {
    const source = `export default React.memo(
  (props: Props) => {
    return <div>{render(props)}</div>;
  },
  (before, after) => equals(before, after),
);`;
    const analysis = plugin.analyzeFile("Card.tsx", source);
    expect(analysis.functions).toEqual([
      expect.objectContaining({ name: "default", lineRange: [1, 6], params: ["props"] }),
      expect.objectContaining({ name: "default.arguments[1]", lineRange: [5, 5], params: ["before", "after"] }),
    ]);
    expect(plugin.extractCallGraph("Card.tsx", source)).toEqual(expect.arrayContaining([
      { caller: "default", callee: "render", lineNumber: 3 },
      { caller: "default.arguments[1]", callee: "equals", lineNumber: 5 },
    ]));
  });
});
