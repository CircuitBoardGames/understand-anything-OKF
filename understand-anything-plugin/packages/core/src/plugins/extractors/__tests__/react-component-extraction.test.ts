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
