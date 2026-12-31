import { beforeAll, describe, expect, it } from "vitest";
import { TreeSitterPlugin } from "../../tree-sitter-plugin.js";
import { compareFingerprints, extractFileFingerprint } from "../../../fingerprint.js";

const plugin = new TreeSitterPlugin();
beforeAll(async () => { await plugin.init(); });

describe("CommonJS structural extraction", () => {
  it.each([
    "function run(require, exports, module) { require('./fake'); exports.fake = 1; module.exports = fake; }",
    "const require = loader; const exports = {}; const module = {}; require('./fake'); exports.fake = 1; module.exports = fake;",
    "{ let require = loader; let exports = {}; let module = {}; require('./fake'); exports.fake = 1; module.exports = fake; }",
    "function run({require, exports: renamed}, ...module) { require('./fake'); module.exports = fake; }",
    "function run() { require('./fake'); exports.fake = 1; module.exports = fake; var require, exports, module; }",
    "import require from './loader'; import { exports, module } from './bindings'; require('./fake'); exports.fake = 1; module.exports = fake;",
  ])("does not treat shadowed bindings as CommonJS: %s", source => {
    const analysis = plugin.analyzeFile("index.js", source);
    expect(analysis.imports.filter(imported => imported.isRequire)).toEqual([]);
    expect(analysis.exports).toEqual([]);
  });

  it("keeps unshadowed outer CommonJS bindings after nested shadow scopes", () => {
    const analysis = plugin.analyzeFile("index.js", `function run(require, exports, module) { require('./fake'); exports.fake = 1; module.exports = fake; }
require('./real'); exports.real = 1;`);
    expect(analysis.imports.map(imported => imported.source)).toEqual(["./real"]);
    expect(analysis.exports.map(exported => exported.name)).toEqual(["real"]);
  });

  it.each([
    "for (const require of loaders) require('./fake'); require('./real');",
    "for (let { require, exports, module } of loaders) { require('./fake'); exports.fake = 1; module.exports = fake; } require('./real');",
    "switch (value) { case 1: let require = loader; require('./fake'); break; } require('./real');",
    "switch (value) { case 1: const exports = {}; const module = {}; exports.fake = 1; module.exports = fake; } require('./real');",
  ])("keeps loop and switch lexical bindings local: %s", source => {
    const analysis = plugin.analyzeFile("index.js", source);
    expect(analysis.imports.map(imported => imported.source)).toEqual(["./real"]);
    expect(analysis.exports).toEqual([]);
  });

  it("hoists var loop bindings without inventing a binding for an assignment target", () => {
    expect(plugin.analyzeFile("index.js", "for (var require of loaders) {} require('./fake');").imports).toEqual([]);
    expect(plugin.analyzeFile("index.js", "for (require of loaders) {} require('./real');").imports.map(imported => imported.source)).toEqual(["./real"]);
  });

  it("extracts controller dependencies and exported handlers with stable function identities", () => {
    const source = `const prisma = require('../db');
const { ApiError, wrap: handler, optional = null, ...rest } = require('../utils/errors');
const [first, second] = require('./pair');
require('./register');
exports.list = async (req, res) => { res.json(await prisma.list()); };
module.exports.create = function (req, res) { handler(req); };
exports['remove'] = (req) => prisma.remove(req.id);
module.exports["find"] = require('./find');`;
    const analysis = plugin.analyzeFile("controller.cjs", source);
    expect(analysis.imports.map(imported => [imported.source, imported.specifiers, imported.isRequire])).toEqual([
      ["../db", ["prisma"], true],
      ["../utils/errors", ["ApiError", "handler", "optional", "rest"], true],
      ["./pair", ["first", "second"], true],
      ["./register", [], true],
      ["./find", [], true],
    ]);
    expect(analysis.exports.map(exported => exported.name)).toEqual(["list", "create", "remove", "find"]);
    expect(analysis.functions.map(fn => fn.name)).toEqual(["list", "create", "remove"]);
    expect(plugin.extractCallGraph("controller.cjs", source)).toEqual(expect.arrayContaining([
      expect.objectContaining({ caller: "list", callee: "prisma.list" }),
      expect.objectContaining({ caller: "create", callee: "handler" }),
    ]));
  });

  it("extracts object barrels including methods and literal keys", () => {
    const analysis = plugin.analyzeFile("index.js", `const list = () => {};
module.exports = { list, create: function () {}, async remove(id) {}, 'find-one': () => {}, ["ready"]: true, [dynamicName]: hidden };`);
    expect(analysis.exports.map(exported => exported.name)).toEqual(["list", "create", "remove", "find-one", "ready"]);
    expect(analysis.functions.map(fn => fn.name)).toEqual(["list", "create", "remove", '["find-one"]']);
  });

  it.each([
    ["module.exports = router;", "router"],
    ["module.exports = function () {};", "default"],
    ["module['exports'] = () => {};", "default"],
  ])("extracts default CommonJS assignment %s", (source, name) => {
    expect(plugin.analyzeFile("index.js", source).exports).toEqual([{ name, lineNumber: 1, isDefault: true }]);
  });

  it("ignores computed exports, unrelated members and dynamic requires", () => {
    const source = `const dynamic = require(path); const other = obj.require('./other');
exports[name] = value; someObject.exports = value; module.other.name = value;
const text = "exports.hidden = require('hidden')";`;
    const analysis = plugin.analyzeFile("index.js", source);
    expect(analysis.imports).toEqual([]);
    expect(analysis.exports).toEqual([]);
  });

  it("preserves mixed ES modules and records each require once", () => {
    const analysis = plugin.analyzeFile("mixed.ts", `import value from './value';
export const name = 'mixed';
const { nested: { value: binding } } = require('./nested');
exports.handler = () => binding;
exports.handler = () => value;`);
    expect(analysis.imports.map(imported => [imported.source, imported.specifiers])).toEqual([
      ["./value", ["value"]], ["./nested", ["binding"]],
    ]);
    expect(analysis.exports.map(exported => exported.name)).toEqual(["name", "handler"]);
  });

  it.each([
    ["\nexports.added = existing;", "STRUCTURAL"],
    ["\nconst dependency = require('./new');", "STRUCTURAL"],
    ["\n// documentation", "CONTENT"],
  ])("classifies CommonJS changes from actual parser fingerprints: %s", (edit, expected) => {
    const original = "const existing = () => {}; exports.existing = existing;";
    const fingerprint = (source: string) => extractFileFingerprint("controller.js", source, plugin.analyzeFile("controller.js", source));
    expect(compareFingerprints(fingerprint(original), fingerprint(original + edit)).changeLevel).toBe(expected);
  });
});
