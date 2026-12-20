export function assertStructuralRelationships(nodes, edges) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const nested = (parent, child) => Array.isArray(parent?.lineRange) && Array.isArray(child?.lineRange)
    && parent.lineRange[0] <= child.lineRange[0] && parent.lineRange[1] >= child.lineRange[1];
  for (const edge of edges) {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (edge.type === 'contains') {
      if (edge.source === edge.target) throw new Error(`Invalid contains relationship: ${edge.source} cannot contain itself`);
      if (['module', 'concept'].includes(source?.type)) continue;
      const sourceOwnership = ['file', 'function', 'class'].includes(source?.type) || ['function', 'class'].includes(target?.type);
      if (!source || !target || (sourceOwnership && (!source.filePath || !target.filePath || source.filePath !== target.filePath))) {
        throw new Error(`Invalid source contains relationship: ${edge.source} -> ${edge.target}; use depends_on for component relationships`);
      }
      if (source.type === 'function' && (!['function', 'class'].includes(target.type) || !nested(source, target))) {
        throw new Error(`Function contains requires a nested declaration range: ${edge.source} -> ${edge.target}`);
      }
      if (source.type === 'class' && ['function', 'class'].includes(target.type)
        && source.lineRange && target.lineRange && !nested(source, target)) {
        throw new Error(`Class contains requires a nested declaration range: ${edge.source} -> ${edge.target}`);
      }
    }
    if (edge.type === 'exports') {
      const targetType = target?.type ?? edge.target.split(':', 1)[0];
      if (source?.type !== 'file' || source.id !== `file:${source.filePath}` || !['function', 'class'].includes(targetType)) {
        throw new Error(`Invalid exports relationship: ${edge.source} -> ${edge.target}; exports requires a file and a function or class declaration`);
      }
    }
  }
}
