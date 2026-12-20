import { describe, expect, it } from 'vitest';
import { indexIncrementalGraph } from '../../../understand-anything-plugin/skills/understand/incremental-graph-context.mjs';

describe('incremental graph context', () => {
  it('indexes retained pathless sources by the target file without creating source-file context', () => {
    const nodes = [
      { id: 'module:auth', type: 'module' },
      { id: 'concept:authentication', type: 'concept' },
      { id: 'file:auth.ts', type: 'file', filePath: 'auth.ts' },
    ];
    const edges = [
      { source: 'module:auth', target: 'file:auth.ts', type: 'contains' },
      { source: 'concept:authentication', target: 'file:auth.ts', type: 'depends_on' },
    ];
    const context = indexIncrementalGraph(
      { nodes, edges },
      new Set(nodes.map(node => node.id)),
      new Set(['auth.ts']),
    );

    expect(context.inboundEdges.get('auth.ts')).toEqual(edges);
    expect(context.nodesByPath.size).toBe(1);
    expect(context.internalEdges.size).toBe(0);
    expect(context.dependentFiles.size).toBe(0);
    expect(context.semanticTargets.size).toBe(0);
  });

  it('excludes removed sources, import edges and targets without file paths', () => {
    const nodes = [
      { id: 'module:auth', type: 'module' },
      { id: 'concept:authentication', type: 'concept' },
      { id: 'file:auth.ts', type: 'file', filePath: 'auth.ts' },
    ];
    const edges = [
      { source: 'concept:authentication', target: 'file:auth.ts', type: 'depends_on' },
      { source: 'module:auth', target: 'file:auth.ts', type: 'imports' },
      { source: 'module:auth', target: 'concept:authentication', type: 'contains' },
    ];
    const context = indexIncrementalGraph(
      { nodes, edges },
      new Set(['module:auth']),
      new Set(['auth.ts']),
    );

    expect(context.inboundEdges.size).toBe(0);
    expect(context.semanticTargets.size).toBe(0);
  });
});
