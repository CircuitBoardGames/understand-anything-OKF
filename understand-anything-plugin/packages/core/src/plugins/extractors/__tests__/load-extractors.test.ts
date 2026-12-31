import { describe, expect, it } from "vitest";
import { loadExtractors } from "../load-extractors.js";
import { TypeScriptExtractor } from "../typescript-extractor.js";
import { TreeSitterPlugin } from "../../tree-sitter-plugin.js";

describe("language-scoped extractor loading", () => {
  it("deduplicates shared extractors and keeps all language aliases", async () => {
    const extractors = await loadExtractors(["typescript", "javascript", "vue", "c", "cpp", "python"]);
    expect(extractors).toHaveLength(3);
    expect(extractors.flatMap(extractor => extractor.languageIds).sort()).toEqual(["c", "cpp", "javascript", "python", "typescript"]);
  });

  it("does not load extractors for unsupported languages", async () => {
    expect(await loadExtractors(["unsupported"])).toEqual([]);
  });

  it("retains explicitly registered extractors during initialization", async () => {
    const parser = new TreeSitterPlugin();
    const extractor = new TypeScriptExtractor();
    parser.registerExtractor(extractor);
    await parser.init();
    expect(Reflect.get(parser, "extractors").get("typescript")).toBe(extractor);
    expect(parser.analyzeFile("main.ts", "export const value = 7;").exports[0].name).toBe("value");
  });
});
