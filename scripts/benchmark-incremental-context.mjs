import { deepStrictEqual } from 'node:assert';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { indexIncrementalGraph } from '../understand-anything-plugin/skills/understand/incremental-graph-context.mjs';

const options = new Map(process.argv.slice(2).map(argument => {
  const match = /^--(graph|plan|iterations)=(.+)$/.exec(argument);
  if (!match) throw new Error(`Unknown argument: ${argument}`);
  return [match[1], match[2]];
}));
if (!options.has('graph') || !options.has('plan')) {
  throw new Error('Usage: node scripts/benchmark-incremental-context.mjs --graph=<baseline-graph.json> --plan=<incremental-plan.json> [--iterations=5]');
}
const iterations = Number(options.get('iterations') ?? 5);
if (!Number.isSafeInteger(iterations) || iterations < 1) throw new Error('iterations must be a positive integer');
const graph = JSON.parse(readFileSync(options.get('graph'), 'utf8'));
const plan = JSON.parse(readFileSync(options.get('plan'), 'utf8'));
if (!Array.isArray(graph.nodes) || !Array.isArray(graph.edges) || !Array.isArray(plan.filesToReanalyze)
  || !Array.isArray(plan.deletedFiles)) throw new Error('A baseline graph and incremental plan are required');
const normalize = value => (process.platform === 'win32' ? value.replaceAll('\\', '/') : value).replace(/^\.\//, '');
const files = plan.filesToReanalyze;
const deleted = new Set(plan.deletedFiles);
const replaced = new Set([...files, ...deleted]);
const current = new Set(graph.nodes.flatMap(node => typeof node.filePath === 'string' && !deleted.has(normalize(node.filePath))
  ? [normalize(node.filePath)] : []));
const retained = new Set(graph.nodes.filter(node => !replaced.has(normalize(node.filePath ?? ''))).map(node => node.id));
const sorted = values => [...new Set(values)].sort();

function repeatedScans() {
  const paths = new Map(graph.nodes.map(node => [node.id, normalize(node.filePath ?? '')]));
  return files.map(filePath => {
    const nodes = graph.nodes.filter(node => normalize(node.filePath ?? '') === filePath);
    const identities = new Set(nodes.map(node => node.id));
    return {
      filePath, nodes,
      edges: graph.edges.filter(edge => identities.has(edge.source) && identities.has(edge.target)),
      inboundEdges: graph.edges.filter(edge => retained.has(edge.source) && identities.has(edge.target) && edge.type !== 'imports'),
      dependentFiles: sorted(graph.edges.filter(edge => edge.type !== 'imports' && identities.has(edge.target) && !identities.has(edge.source))
        .map(edge => paths.get(edge.source)).filter(file => current.has(file))),
    };
  });
}

function indexedScan() {
  const indexed = indexIncrementalGraph(graph, retained, current);
  return files.map(filePath => ({
    filePath, nodes: indexed.nodesByPath.get(filePath) ?? [],
    edges: indexed.internalEdges.get(filePath) ?? [],
    inboundEdges: indexed.inboundEdges.get(filePath) ?? [],
    dependentFiles: sorted(indexed.dependentFiles.get(filePath) ?? []),
  }));
}

deepStrictEqual(indexedScan(), repeatedScans());
const timings = { repeatedScans: [], indexedScan: [] };
for (let iteration = 0; iteration < iterations; iteration++) {
  const operations = iteration % 2 === 0 ? [repeatedScans, indexedScan] : [indexedScan, repeatedScans];
  for (const operation of operations) {
    const start = performance.now();
    operation();
    timings[operation.name].push(performance.now() - start);
  }
}
const median = values => [...values].sort((left, right) => left - right)[Math.floor(values.length / 2)];
console.log(JSON.stringify({
  scope: 'Incremental baseline indexing only; not parser, model, or end-to-end analysis performance',
  input: { graph: options.get('graph'), plan: options.get('plan'), nodes: graph.nodes.length,
    edges: graph.edges.length, reanalyzedFiles: files.length },
  iterations, outputEquivalent: true, milliseconds: timings,
  medianSpeedup: median(timings.repeatedScans) / median(timings.indexedScan),
}, null, 2));
