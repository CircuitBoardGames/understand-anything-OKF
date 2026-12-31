import { describe, it, expect } from "vitest";
import { containmentChain } from "../containment";
import type { GraphEdge } from "@understand-anything/core/types";

const contains = (source: string, target: string) => ({ source, target, type: "contains" as GraphEdge["type"] });

describe("containmentChain", () => {
  it("walks from a function up through its class to its file", () => {
    const graph = {
      edges: [
        contains("file:a.ts", "class:a.ts:A"),
        contains("class:a.ts:A", "function:a.ts:A.run"),
        { source: "file:b.ts", target: "function:a.ts:A.run", type: "calls" as GraphEdge["type"] },
      ],
    };
    expect(containmentChain(graph, "function:a.ts:A.run")).toEqual(["function:a.ts:A.run", "class:a.ts:A", "file:a.ts"]);
  });

  it("returns just the node when nothing contains it", () => {
    expect(containmentChain({ edges: [contains("file:a.ts", "function:a.ts:f")] }, "file:a.ts")).toEqual(["file:a.ts"]);
  });

  it("stops on cycles and at the depth limit", () => {
    expect(containmentChain({ edges: [contains("a", "b"), contains("b", "a")] }, "a")).toEqual(["a", "b"]);
    const deep = { edges: [contains("n1", "n0"), contains("n2", "n1"), contains("n3", "n2"), contains("n4", "n3"), contains("n5", "n4")] };
    expect(containmentChain(deep, "n0", 2)).toEqual(["n0", "n1", "n2"]);
  });

  it("preserves the first parent, ignores other edge types and reuses the graph for repeated queries", () => {
    const graph = {
      edges: [
        { source: "caller", target: "method", type: "calls" as const },
        contains("class", "method"),
        contains("file", "class"),
        contains("other", "method"),
      ],
    };
    for (let iteration = 0; iteration < 20; iteration++) {
      expect(containmentChain(graph, "method")).toEqual(["method", "class", "file"]);
      expect(containmentChain(graph, "class")).toEqual(["class", "file"]);
      expect(containmentChain(graph, "missing")).toEqual(["missing"]);
    }
  });

  it("rebuilds containment for replacement edge snapshots with reused node identifiers", () => {
    const graph = { edges: [contains("old-file", "class")] };
    expect(containmentChain(graph, "class")).toEqual(["class", "old-file"]);
    graph.edges = [contains("new-file", "class")];
    expect(containmentChain(graph, "class")).toEqual(["class", "new-file"]);
    const replacement = { edges: [contains("replacement", "class")] };
    expect(containmentChain(replacement, "class")).toEqual(["class", "replacement"]);
    expect(containmentChain(graph, "class")).toEqual(["class", "new-file"]);
  });
});
