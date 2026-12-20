import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { extractStructure } from '../../../understand-anything-plugin/skills/understand/extract-structure.mjs';
import { materializeAnalysis } from '../../../understand-anything-plugin/scripts/lib/materialize-analysis.mjs';
import { assertStructuralRelationships } from '../../../understand-anything-plugin/scripts/lib/source-relationships.mjs';

const roots = [];
const skill = resolve('understand-anything-plugin/skills/understand');
const annotation = id => ({ id, summary: `Source declaration ${id}`, tags: ['source'], complexity: 'simple' });
const edge = (source, target, type) => ({ source, target, type, direction: 'forward', weight: 1 });

async function fixture(sources, fileCategory = 'code', language = 'typescript') {
  const root = mkdtempSync(join(tmpdir(), 'ua-source-relationships-'));
  roots.push(root);
  for (const [path, content] of Object.entries(sources)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  const files = Object.keys(sources).map(path => ({ path, language: path === 'Makefile' ? 'makefile' : language, fileCategory }));
  const extraction = await extractStructure({ projectRoot: root, batchFiles: files });
  expect(extraction.analysisStatus).toBe('complete');
  const annotations = { nodes: extraction.results.flatMap(result => [
    annotation(`${fileCategory === 'infra' ? 'pipeline' : 'file'}:${result.path}`),
    ...(result.functions ?? []).map(declaration => annotation(`function:${result.path}:${declaration.name}`)),
    ...(result.classes ?? []).map(declaration => annotation(`class:${result.path}:${declaration.name}`)),
  ]), edges: [] };
  return { root, extraction, annotations };
}

afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

describe('file-analysis relationship contract', () => {
  it.each([
    ['cpp', 'worker.cpp', 'run', 'class Worker { public: void run(); };\nvoid Worker::run() {}\n'],
    ['rust', 'worker.rs', 'run', 'struct Worker {}\nimpl Worker {\n  fn run(&self) {}\n}\n'],
    ['go', 'worker.go', 'Run', 'package worker\ntype Worker struct {}\nfunc (worker *Worker) Run() {}\n'],
  ])('preserves file containment for %s methods defined outside their type range', async (language, path, methodName, source) => {
    const context = await fixture({ [path]: source }, 'code', language);
    const result = context.extraction.results[0];
    const declaration = result.classes.find(entry => entry.name === 'Worker');
    const method = result.functions.find(entry => entry.name === methodName);
    expect(declaration.methods).toContain(methodName);
    expect(method.startLine).toBeGreaterThan(declaration.endLine);
    const graph = materializeAnalysis(context.root, context.extraction, context.annotations);
    expect(graph.edges).toContainEqual(edge(`file:${path}`, `class:${path}:Worker`, 'contains'));
    expect(graph.edges).toContainEqual(edge(`file:${path}`, `function:${path}:${methodName}`, 'contains'));
    expect(graph.edges).not.toContainEqual(edge(`class:${path}:Worker`, `function:${path}:${methodName}`, 'contains'));
    const ownership = edge(`class:${path}:Worker`, `function:${path}:${methodName}`, 'contains');
    const ownedGraph = materializeAnalysis(context.root, context.extraction, { ...context.annotations, edges: [ownership] });
    expect(ownedGraph.edges).toContainEqual(ownership);
    expect(() => assertStructuralRelationships(ownedGraph.nodes, ownedGraph.edges)).not.toThrow();
  });

  it('preserves both React component owners with dependency and re-export relationships', async () => {
    const context = await fixture({
      'Parent.tsx': "import { Child } from './Child';\nexport function Parent() {\n  return <Child />;\n}\n",
      'Child.tsx': 'export function Child() {\n  return <p />;\n}\n',
    });
    context.annotations.edges = [edge('file:Parent.tsx', 'file:Child.tsx', 'depends_on'),
      edge('file:Parent.tsx', 'function:Child.tsx:Child', 'exports')];
    const graph = materializeAnalysis(context.root, context.extraction, context.annotations);
    for (const name of ['Parent', 'Child']) {
      expect(graph.edges).toContainEqual(edge(`file:${name}.tsx`, `function:${name}.tsx:${name}`, 'contains'));
    }
    expect(graph.edges).toEqual(expect.arrayContaining(context.annotations.edges));
    for (const type of ['contains', 'exports']) {
      expect(() => materializeAnalysis(context.root, context.extraction, { ...context.annotations,
        edges: [edge('function:Parent.tsx:Parent', 'function:Child.tsx:Child', type)] })).toThrow(type);
    }
  });

  it('rejects invalid component ownership through the materialization CLI', async () => {
    const context = await fixture({ 'Parent.tsx': 'export function Parent() { return null; }\n',
      'Child.tsx': 'export function Child() { return null; }\n' });
    const structure = join(context.root, 'structure.json');
    const semantic = join(context.root, 'annotations.json');
    const output = join(context.root, 'batch-1.json');
    writeFileSync(structure, JSON.stringify(context.extraction));
    writeFileSync(semantic, JSON.stringify({ ...context.annotations, edges: [edge('function:Parent.tsx:Parent', 'function:Child.tsx:Child', 'contains')] }));
    const result = spawnSync(process.execPath, [join(skill, 'materialize-batch.mjs'), context.root, structure, semantic, output], { encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Invalid source contains relationship');
    writeFileSync(semantic, JSON.stringify({ ...context.annotations, edges: [edge('file:Parent.tsx', 'file:Child.tsx', 'depends_on')] }));
    const accepted = spawnSync(process.execPath, [join(skill, 'materialize-batch.mjs'), context.root, structure, semantic, output], { encoding: 'utf8' });
    expect(accepted.status, accepted.stderr).toBe(0);
    expect(JSON.parse(readFileSync(output, 'utf8')).edges).toContainEqual(edge('file:Child.tsx', 'function:Child.tsx:Child', 'contains'));
  });

  it('preserves same-file class members and enclosing lexical function declarations', async () => {
    const context = await fixture({ 'model.ts': 'export class Model { run() { return true; } }\nexport function outer() {\n  function inner() { return true; }\n  return inner();\n}\n' });
    context.annotations.nodes.push({ ...annotation('function:model.ts:run'), type: 'function', name: 'run', filePath: 'model.ts', lineRange: [1, 1] });
    context.annotations.edges = [edge('class:model.ts:Model', 'function:model.ts:run', 'contains')];
    const graph = materializeAnalysis(context.root, context.extraction, context.annotations);
    expect(graph.edges).toContainEqual(edge('class:model.ts:Model', 'function:model.ts:run', 'contains'));
    expect(graph.edges).toContainEqual(edge('file:model.ts', 'class:model.ts:Model', 'contains'));
    expect(() => assertStructuralRelationships([
      { id: 'outer', type: 'function', filePath: 'model.ts', lineRange: [2, 5] },
      { id: 'inner', type: 'function', filePath: 'model.ts', lineRange: [3, 3] },
    ], [edge('outer', 'inner', 'contains')])).not.toThrow();
  });

  it('rejects same-file sibling components as source containment', async () => {
    const context = await fixture({ 'components.tsx': 'export function Parent() {\n  return <Child />;\n}\nexport function Child() {\n  return <p />;\n}\n' });
    expect(() => materializeAnalysis(context.root, context.extraction, { ...context.annotations,
      edges: [edge('function:components.tsx:Parent', 'function:components.tsx:Child', 'contains')] })).toThrow('nested declaration range');
  });

  it('keeps Makefile steps as context and rejects reserved domain nodes', async () => {
    const context = await fixture({ Makefile: 'build:\n\tnpm run build\n' }, 'infra');
    expect(context.extraction.results[0].steps).toEqual([expect.objectContaining({ name: 'build' })]);
    expect(materializeAnalysis(context.root, context.extraction, context.annotations).nodes.map(node => node.type)).toEqual(['pipeline']);
    for (const type of ['step', 'flow', 'domain', 'module', 'concept']) {
      const nodes = [...context.annotations.nodes, { ...annotation(`${type}:Makefile:build`), type, name: 'build', filePath: 'Makefile' }];
      expect(() => materializeAnalysis(context.root, context.extraction, { nodes, edges: [] })).toThrow('reserved for higher-level analysis');
    }
  });

  it('allows project and namespace modules to contain source files', () => {
    const nodes = [
      { id: 'module:csharp-project:App.csproj', type: 'module' },
      { id: 'module:csharp-namespace:App.csproj:Shared', type: 'module' },
      { id: 'file:Services/Service.cs', type: 'file', filePath: 'Services/Service.cs' },
    ];
    expect(() => assertStructuralRelationships(nodes, [edge(nodes[0].id, nodes[1].id, 'contains'), edge(nodes[1].id, nodes[2].id, 'contains')])).not.toThrow();
  });

  it('preserves cross-file infrastructure composition without changing code ownership', () => {
    expect(() => assertStructuralRelationships([
      { id: 'service:compose.yaml:api', type: 'service', filePath: 'compose.yaml' },
      { id: 'resource:storage.tf:api-data', type: 'resource', filePath: 'storage.tf' },
    ], [edge('service:compose.yaml:api', 'resource:storage.tf:api-data', 'contains')])).not.toThrow();
  });
});
