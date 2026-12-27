import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSyncWithTimeout } from '../../helpers/process.mjs';
import { prepareContainerLabels, applyContainerLabels } from '../../../understand-anything-plugin/skills/understand/container-labels.mjs';
import { deriveContainers, getContainerBasis } from '../../../understand-anything-plugin/packages/core/dist/containers.js';
import { validateGraph } from '../../../understand-anything-plugin/packages/core/dist/schema.js';

const roots = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'ua-container-labels-'));
  roots.push(root);
  const intermediate = join(root, '.ua', 'intermediate');
  mkdirSync(intermediate, { recursive: true });
  const nodes = [
    ...Array.from({ length: 12 }, (_, index) => ({
      id: `file:${index}`, type: 'file', name: `file${index}`, filePath: `src/file${index}.ts`,
      summary: `Handles responsibility ${Math.floor(index / 5)}`, tags: [], complexity: 'simple',
    })),
    ...['document', 'config', 'service'].map(type => ({
      id: `${type}:extra`, type, name: type, filePath: `src/${type}`, summary: type, tags: [], complexity: 'simple',
    })),
  ];
  const edges = [];
  for (const members of [nodes.slice(0, 5), nodes.slice(5, 10), nodes.slice(10, 12)]) {
    for (const source of members) {
      for (const target of members) {
        if (source !== target) edges.push({ source: source.id, target: target.id, type: 'imports', direction: 'forward', weight: 1 });
      }
    }
  }
  edges.push({ source: 'file:0', target: 'document:extra', type: 'documents', direction: 'forward', weight: 1 });
  const layers = [
    { id: 'layer:main', name: 'Main', description: 'Main files', nodeIds: [...nodes.slice(0, 10), ...nodes.slice(12)].map(node => node.id) },
    { id: 'layer:small', name: 'Small', description: 'Two files', nodeIds: nodes.slice(10, 12).map(node => node.id) },
  ];
  const graph = {
    version: '1.0.0',
    project: { name: 'Containers', description: 'Container fixture', languages: ['typescript'], frameworks: [], analyzedAt: '2026-12-27', gitCommitHash: 'fixture' },
    nodes, edges, layers, tour: [],
  };
  const write = (name, value) => writeFileSync(join(intermediate, name), JSON.stringify(value));
  write('assembled-graph.json', graph);
  write('layers.json', layers);
  return { root, intermediate, graph, write };
}

function labelsFor(groups) {
  return groups.map(group => ({
    layerId: group.layerId,
    labels: group.containers.map((container, index) => ({
      name: `Responsibility ${index + 1}`, description: `Handles the files in responsibility ${index + 1}.`,
      nodeIds: [...container.nodeIds].reverse(),
    })),
  }));
}

describe('container naming pipeline', () => {
  it('prepares exact file communities and persists descriptions for every displayed box', () => {
    const current = fixture();
    const script = resolve('understand-anything-plugin/skills/understand/container-labels.mjs');
    execFileSyncWithTimeout(process.execPath, [script, 'prepare', current.root]);
    const groups = JSON.parse(readFileSync(join(current.intermediate, 'container-groups.json'), 'utf8'));
    expect(groups.map(group => group.containers.length)).toEqual([2, 1]);
    expect(groups.flatMap(group => group.containers.flatMap(container => container.nodeIds))).toEqual(current.graph.nodes.slice(0, 12).map(node => node.id));
    expect(groups[0].containers[0].nodes[0].summary).toBe(current.graph.nodes[0].summary);
    current.write('container-labels.json', labelsFor(groups));
    execFileSyncWithTimeout(process.execPath, [script, 'apply', current.root]);
    current.graph.layers = JSON.parse(readFileSync(join(current.intermediate, 'layers.json'), 'utf8'));
    const validation = validateGraph(current.graph);
    expect(validation.issues).toEqual([]);
    for (const layer of validation.data.layers) {
      const basis = getContainerBasis(current.graph.nodes, current.graph.edges, layer.nodeIds);
      const { containers } = deriveContainers(basis.nodes, basis.edges, layer.containerLabels, 'Cluster', basis);
      expect(containers).toHaveLength(layer.containerLabels.length);
      for (const label of layer.containerLabels) {
        expect(containers.find(container => container.name === label.name)).toMatchObject({
          name: label.name, description: label.description, nodeIds: expect.arrayContaining(label.nodeIds),
        });
      }
    }
  });

  it.each(['missing group', 'duplicate group', 'foreign member', 'duplicate member', 'missing description', 'duplicate name', 'missing layer', 'unknown layer', 'stale partition'])(
    'rejects %s before changing layers', scenario => {
      const current = fixture();
      const entries = labelsFor(prepareContainerLabels(current.root));
      if (scenario === 'missing group') entries[0].labels.pop();
      if (scenario === 'duplicate group') entries[0].labels.push({ ...entries[0].labels[0], name: 'Duplicate' });
      if (scenario === 'foreign member') entries[0].labels[0].nodeIds.push('document:extra');
      if (scenario === 'duplicate member') entries[0].labels[0].nodeIds.push(entries[0].labels[0].nodeIds[0]);
      if (scenario === 'missing description') delete entries[0].labels[0].description;
      if (scenario === 'duplicate name') entries[0].labels[1].name = entries[0].labels[0].name;
      if (scenario === 'missing layer') entries.pop();
      if (scenario === 'unknown layer') entries[0].layerId = 'layer:unknown';
      if (scenario === 'stale partition') current.write('assembled-graph.json', { ...current.graph, edges: [] });
      current.write('container-labels.json', entries);
      const before = readFileSync(join(current.intermediate, 'layers.json'), 'utf8');
      expect(() => applyContainerLabels(current.root)).toThrow();
      expect(readFileSync(join(current.intermediate, 'layers.json'), 'utf8')).toBe(before);
    },
  );

  it('keeps folder groups and isolated files out of naming input', () => {
    const current = fixture();
    current.graph.nodes = current.graph.nodes.slice(0, 5).map((node, index) => ({
      ...node, filePath: `${index < 2 ? 'auth' : index < 4 ? 'billing' : 'isolated'}/${index}.ts`,
    }));
    current.graph.edges = [];
    current.write('assembled-graph.json', current.graph);
    expect(prepareContainerLabels(current.root)).toEqual([]);
  });
});
