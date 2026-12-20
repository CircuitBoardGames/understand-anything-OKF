import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { assembleScanResult, assertScanResult } from '../../../understand-anything-plugin/skills/understand/scan-result-contract.mjs';

const skill = resolve('understand-anything-plugin/skills/understand');
const roots = [];
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const save = (path, value) => writeFileSync(path, JSON.stringify(value));
const narrative = { name: 'fixture', description: 'Dependency contract fixture', languages: ['typescript'], frameworks: [] };
const run = (script, ...args) => spawnSync(process.execPath, [join(skill, script), ...args], { encoding: 'utf8' });

function fixture(sources) {
  const root = mkdtempSync(join(tmpdir(), 'ua-scan-contract-'));
  roots.push(root);
  const intermediate = join(root, '.ua', 'intermediate');
  mkdirSync(intermediate, { recursive: true });
  for (const [path, content] of Object.entries(sources)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  const inventoryPath = join(intermediate, 'inventory.json');
  const importsPath = join(intermediate, 'imports.json');
  const narrativePath = join(intermediate, 'narrative.json');
  const outputPath = join(intermediate, 'scan-result.json');
  const scanned = run('scan-project.mjs', root, inventoryPath, '--exclude-analysis-data');
  expect(scanned.status, scanned.stderr).toBe(0);
  const inventory = read(inventoryPath);
  const inputPath = join(intermediate, 'import-input.json');
  save(inputPath, { projectRoot: root, files: inventory.files });
  const extracted = run('extract-import-map.mjs', inputPath, importsPath);
  expect(extracted.status, extracted.stderr).toBe(0);
  save(narrativePath, narrative);
  const assemble = () => run('assemble-scan-result.mjs', inventoryPath, importsPath, narrativePath, outputPath);
  const assembled = assemble();
  expect(assembled.status, assembled.stderr).toBe(0);
  return { root, inventoryPath, importsPath, outputPath, inventory, scan: read(outputPath), assemble };
}

afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

describe('validated final scan assembly', () => {
  it('retains complete concrete topology and non-code entries from real scan and extraction', () => {
    const result = fixture({ 'src/main.ts': "import { value } from './value';\nexport const answer = value;\n",
      'src/value.ts': 'export const value = 42;\n', 'README.md': '# Example\n', 'settings.json': '{}\n' });
    expect(result.scan.importMap).toEqual({ 'README.md': [], 'settings.json': [], 'src/main.ts': ['src/value.ts'], 'src/value.ts': [] });
    expect(result.scan.files).toEqual(result.inventory.files);
    expect(result.scan.contentDigest).toBe(result.inventory.contentDigest);
    expect(result.scan).toMatchObject({ ...narrative, totalFiles: 4, importFailures: [] });
    expect(result.scan).not.toHaveProperty('scriptCompleted');
    expect(result.scan).not.toHaveProperty('stats');
    const batch = run('compute-batches.mjs', result.root);
    expect(batch.status, batch.stderr).toBe(0);
  });

  it.each([
    ['missing', scan => { delete scan.importMap; }, 'importMap must be an object'],
    ['null', scan => { scan.importMap = null; }, 'importMap must be an object'],
    ['array', scan => { scan.importMap = []; }, 'importMap must be an object'],
    ['incomplete', scan => { delete scan.importMap['src/main.ts']; }, 'missing scanned path src/main.ts'],
    ['foreign key', scan => { scan.importMap['missing.ts'] = []; }, 'unscanned path missing.ts'],
    ['invalid value', scan => { scan.importMap['src/main.ts'] = {}; }, 'must be an array'],
    ['foreign target', scan => { scan.importMap['src/main.ts'] = ['missing.ts']; }, 'is not scanned'],
    ['self import', scan => { scan.importMap['src/main.ts'] = ['src/main.ts']; }, 'self-import'],
    ['duplicate target', scan => { scan.importMap['src/main.ts'] = ['src/value.ts', 'src/value.ts']; }, 'duplicate target'],
    ['non-code import', scan => { scan.importMap['README.md'] = ['src/main.ts']; }, 'non-code file'],
    ['duplicate inventory', scan => { scan.files.push(scan.files[0]); scan.totalFiles++; }, 'duplicate scanned path'],
    ['wrong count', scan => { scan.totalFiles++; }, 'totalFiles'],
  ])('rejects %s contract data', (_label, change, message) => {
    const scan = { totalFiles: 3, files: [
      { path: 'src/main.ts', fileCategory: 'code' }, { path: 'src/value.ts', fileCategory: 'code' },
      { path: 'README.md', fileCategory: 'docs' },
    ], importMap: { 'src/main.ts': ['src/value.ts'], 'src/value.ts': [], 'README.md': [] } };
    change(scan);
    expect(() => assertScanResult(scan)).toThrow(message);
  });

  it('refuses invalid extraction without overwriting a previous final artifact', () => {
    const result = fixture({ 'main.ts': 'export const value = 1;\n' });
    const previous = readFileSync(result.outputPath, 'utf8');
    const extraction = read(result.importsPath);
    delete extraction.importMap;
    save(result.importsPath, extraction);
    const rejected = result.assemble();
    expect(rejected.status).not.toBe(0);
    expect(rejected.stderr).toContain('importMap must be an object');
    expect(readFileSync(result.outputPath, 'utf8')).toBe(previous);
  });

  it('retains per-file parser failures and rejects global extraction failures', () => {
    const inventory = { scriptCompleted: true, files: [{ path: 'main.ts', fileCategory: 'code' }], totalFiles: 1, failures: [] };
    const failure = { path: 'main.ts', stage: 'file-analyze', message: 'Unsupported syntax' };
    const extraction = { scriptCompleted: true, importMap: { 'main.ts': [] }, failures: [failure] };
    expect(assembleScanResult(inventory, extraction, narrative).importFailures).toEqual([failure]);
    expect(() => assembleScanResult(inventory, { ...extraction, failures: [{ path: null, stage: 'tree-sitter-init', message: 'Parser unavailable' }] }, narrative))
      .toThrow('invalid or global failures');
    expect(() => assembleScanResult({ ...inventory, failures: [{ path: 'main.ts', message: 'Unreadable' }] }, extraction, narrative))
      .toThrow('inventory has unresolved failures');
  });

  it('preserves validated project-qualified namespace metadata without expanding concrete imports', () => {
    const files = [{ path: 'App.csproj', fileCategory: 'config', language: 'xml' },
      { path: 'Consumer.cs', fileCategory: 'code', language: 'csharp' },
      { path: 'Service.cs', fileCategory: 'code', language: 'csharp' }];
    const namespaceId = 'module:csharp-namespace:App.csproj:Shared';
    const inventory = { scriptCompleted: true, files, totalFiles: files.length, failures: [] };
    const extraction = { scriptCompleted: true, importMap: Object.fromEntries(files.map(file => [file.path, []])),
      namespaceImportMap: { 'App.csproj': [], 'Consumer.cs': [namespaceId], 'Service.cs': [] },
      csharpNamespaces: { [namespaceId]: { name: 'Shared', projectPath: 'App.csproj', declaringFiles: ['Service.cs'] } } };
    const scan = assembleScanResult(inventory, extraction, narrative);
    expect(scan.namespaceImportMap).toEqual(extraction.namespaceImportMap);
    expect(scan.csharpNamespaces).toEqual(extraction.csharpNamespaces);
    expect(scan.importMap['Consumer.cs']).toEqual([]);
    for (const change of [
      value => { delete value.namespaceImportMap['Consumer.cs']; },
      value => { value.namespaceImportMap['Consumer.cs'].push('module:csharp-namespace:other:Missing'); },
      value => { value.namespaceImportMap['App.csproj'] = [namespaceId]; },
      value => { value.csharpNamespaces[namespaceId].declaringFiles = ['missing.cs']; },
      value => { value.csharpNamespaces[namespaceId].declaringFiles = ['Service.cs', 'Service.cs']; },
      value => { value.csharpNamespaces[namespaceId].projectPath = 'Missing.csproj'; },
      value => { delete value.csharpNamespaces; },
    ]) {
      const invalid = structuredClone(scan);
      change(invalid);
      expect(() => assertScanResult(invalid)).toThrow('Invalid scan-result');
    }
  });
});
