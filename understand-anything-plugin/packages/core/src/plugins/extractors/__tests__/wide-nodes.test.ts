import { beforeAll, describe, expect, it } from "vitest";
import { TreeSitterPlugin } from "../../tree-sitter-plugin.js";

describe("a file whose tree has one very wide node", () => {
  const parser = new TreeSitterPlugin();
  beforeAll(() => parser.init());

  const ms = (unit: string, count: number, runs: number) => {
    const content = unit.repeat(count);
    let best = Infinity;
    for (let i = 0; i < runs; i++) {
      const start = performance.now();
      parser.analyzeFileFull("a.js", content);
      best = Math.min(best, performance.now() - start);
    }
    return best;
  };

  // Three doublings: linear work grows 8x, quadratic 64x. One run of the large size
  // is enough to fail, so a regression does not take minutes to report. "f();" is a
  // control: its tree was walked in linear time before too.
  it.each(["require(\n", "f();\n"])("is analyzed in linear time (%j)", (unit) => {
    const small = ms(unit, 2_000, 3);
    expect(ms(unit, 16_000, 1)).toBeLessThan(24 * Math.max(small, 5));
  }, 180_000);

  it("keeps calls, requires and exports in source order", () => {
    const { structure, callGraph } = parser.analyzeFileFull("a.js",
      "const a = require('./a');\nfunction f() { g(); }\nexports.f = f;\nh(require('./b'));\n");
    expect(structure.imports.map(entry => entry.source)).toEqual(["./a", "./b"]);
    expect(structure.functions.map(entry => entry.name)).toEqual(["f"]);
    expect(structure.exports.map(entry => entry.name)).toEqual(["f"]);
    expect(callGraph.map(entry => [entry.caller, entry.callee])).toEqual([
      ["<file>", "require"], ["f", "g"], ["<file>", "h"], ["<file>", "require"],
    ]);
  });
});
