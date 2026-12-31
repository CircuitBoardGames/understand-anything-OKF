import type { GraphEdge } from "@understand-anything/core/types";

type ContainmentEdges = Array<Pick<GraphEdge, "source" | "target" | "type">>;

const parentIndexes = new WeakMap<ContainmentEdges, Map<string, string>>();

function containmentParents(edges: ContainmentEdges): Map<string, string> {
  const cached = parentIndexes.get(edges);
  if (cached) return cached;
  const parents = new Map<string, string>();
  for (const edge of edges) {
    if (edge.type === "contains" && !parents.has(edge.target)) {
      parents.set(edge.target, edge.source);
    }
  }
  parentIndexes.set(edges, parents);
  return parents;
}

/**
 * The node followed by the nodes that contain it, nearest first
 * (function → class → file), joined via "contains" edges.
 *
 * Functions and classes belong to no layer and are only drawn in the class
 * view, so navigating to one, or centering the view on it, falls back to the
 * file that contains it.
 */
export function containmentChain(
  graph: { edges: ContainmentEdges },
  nodeId: string,
  maxDepth = 4,
): string[] {
  const chain = [nodeId];
  let current = nodeId;
  const parents = containmentParents(graph.edges);
  for (let depth = 0; depth < maxDepth; depth++) {
    const parent = parents.get(current);
    if (!parent || chain.includes(parent)) break;
    chain.push(parent);
    current = parent;
  }
  return chain;
}
