import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFingerprintRegistry } from '../../../understand-anything-plugin/scripts/lib/fingerprint-runtime.mjs';
import { buildFingerprintStore } from '../../../understand-anything-plugin/packages/core/dist/fingerprint.js';
import { builtinLanguageConfigs } from '../../../understand-anything-plugin/packages/core/dist/languages/configs/index.js';
import { PluginRegistry } from '../../../understand-anything-plugin/packages/core/dist/plugins/registry.js';
import { TreeSitterPlugin } from '../../../understand-anything-plugin/packages/core/dist/plugins/tree-sitter-plugin.js';
import { registerAllParsers } from '../../../understand-anything-plugin/packages/core/dist/plugins/parsers/index.js';

const roots = [];
const completeRegistry = new PluginRegistry();
const configs = builtinLanguageConfigs.filter(config => config.treeSitter);
const completeLanguages = new Set(configs.map(config => config.id));

beforeAll(async () => {
  const parser = new TreeSitterPlugin(configs);
  await parser.init();
  completeRegistry.register(parser);
  await registerAllParsers(completeRegistry);
});

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('file-scoped fingerprint parsers', () => {
  it.each([
    ['typescript', { 'main.ts': 'export function calculate() { return 7; }', 'view.tsx': 'export const View = () => <main />;' }],
    ['javascript', { 'main.cjs': 'module.exports = { calculate() { return 7; } };' }],
    ['python', { 'main.py': 'def calculate():\n    return 7\n' }],
    ['ruby', { 'main.rb': 'class Service\n  def calculate; 7; end\nend\n' }],
    ['kotlin', { 'Main.kt': 'class Service { fun calculate(): Int = 7 }' }],
    ['csharp', { 'Main.cs': 'class Service { public int Calculate() { return 7; } }' }],
    ['vue', { 'View.vue': '<script setup lang="ts">function calculate() { return 7; }</script><template><main /></template>' }],
  ])('preserves the complete fingerprint for %s', async (language, sources) => {
    const root = mkdtempSync(join(tmpdir(), 'ua-fingerprint-runtime-'));
    roots.push(root);
    const files = { ...sources, 'README.md': '# Project\r\n', 'config.json': '{"enabled":true}\n' };
    for (const [filename, source] of Object.entries(files)) writeFileSync(join(root, filename), source);
    const paths = Object.keys(files);
    const { registry, structuralFingerprintLanguages } = await createFingerprintRegistry(paths);
    expect([...structuralFingerprintLanguages]).toEqual([language]);
    const actual = buildFingerprintStore(root, paths, registry, 'baseline', { structuralFingerprintLanguages });
    const expected = buildFingerprintStore(root, paths, completeRegistry, 'baseline', { structuralFingerprintLanguages: completeLanguages });
    expect({ ...actual, generatedAt: null }).toEqual({ ...expected, generatedAt: null });
    for (const path of Object.keys(sources)) expect(actual.files[path].hasStructuralAnalysis).toBe(true);
    expect(actual.files['README.md'].hasStructuralAnalysis).toBe(false);
    expect(actual.files['config.json'].hasStructuralAnalysis).toBe(false);
  });

  it('handles empty and non-code inventories without registering a default parser', async () => {
    for (const paths of [[], ['README.md', 'config.json', 'unknown.xyz']]) {
      const { registry, structuralFingerprintLanguages } = await createFingerprintRegistry(paths);
      expect(structuralFingerprintLanguages.size).toBe(0);
      expect(registry.getPluginForFile('main.ts')).toBeNull();
      expect(registry.getPluginForFile('config.json')).toBeNull();
    }
  });

  it('registers every language in a mixed inventory and deduplicates extensions', async () => {
    const { registry, structuralFingerprintLanguages } = await createFingerprintRegistry(['main.ts', 'other.ts', 'main.py']);
    expect([...structuralFingerprintLanguages]).toEqual(['typescript', 'python']);
    expect(registry.analyzeFile('main.ts', 'export function calculate() { return 7; }').functions[0].name).toBe('calculate');
    expect(registry.analyzeFile('main.py', 'def calculate():\n    return 7\n').functions[0].name).toBe('calculate');
    expect(registry.getPluginForFile('main.rb')).toBeNull();
  });
});
