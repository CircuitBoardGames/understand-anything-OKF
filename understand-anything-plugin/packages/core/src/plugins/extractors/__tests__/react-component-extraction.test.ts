import { beforeAll, describe, expect, it } from "vitest";
import { TreeSitterPlugin } from "../../tree-sitter-plugin.js";

const plugin = new TreeSitterPlugin();
beforeAll(async () => { await plugin.init(); });

describe("React component extraction", () => {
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
