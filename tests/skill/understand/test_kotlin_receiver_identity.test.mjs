import { afterEach, beforeAll, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { TreeSitterPlugin, builtinLanguageConfigs } from '../../../understand-anything-plugin/packages/core/dist/index.js';
import { compareFileSymbols } from '../../../understand-anything-plugin/skills/understand/validate-incremental-symbols.mjs';

const validator = resolve(dirname(fileURLToPath(import.meta.url)), '../../../understand-anything-plugin/skills/understand/validate-incremental-symbols.mjs');
const roots = [];
let parser;

beforeAll(async () => {
  parser = new TreeSitterPlugin(builtinLanguageConfigs.filter(config => config.id === 'kotlin'));
  await parser.init();
});

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
}

it.each([
  ['qualification', 'fun String.save() {}\n', 'fun kotlin.String.save() {}\n', 'String.save'],
  ['import alias', 'import kotlin.String as Text\nfun Text.save() {}\n', 'fun kotlin.String.save() {}\n', 'Text.save'],
  ['renamed import alias', 'import kotlin.String as Text\nfun Text.save() {}\n', 'import kotlin.String as Content\nfun Content.save() {}\n', 'Text.save'],
  ['extension property', 'fun String.save() {}\n', 'val kotlin.String.save: () -> Unit\n get() = {}\n', 'String.save'],
])('blocks the real validation CLI when receiver %s cannot prove deletion', (_label, before, after, name) => {
  const root = mkdtempSync(join(tmpdir(), 'ua-kotlin-receiver-'));
  roots.push(root);
  const intermediate = join(root, '.understand-anything/intermediate');
  mkdirSync(intermediate, { recursive: true });
  git(root, ['init', '-b', 'main']);
  git(root, ['config', 'user.email', 'tests@example.com']);
  git(root, ['config', 'user.name', 'Tests']);
  git(root, ['config', 'commit.gpgsign', 'false']);
  writeFileSync(join(root, 'Timer.kt'), before);
  git(root, ['add', 'Timer.kt']);
  git(root, ['commit', '-m', 'base']);
  const baseCommit = git(root, ['rev-parse', 'HEAD']);
  writeFileSync(join(root, 'Timer.kt'), after);
  git(root, ['add', 'Timer.kt']);
  git(root, ['commit', '-m', 'receiver spelling']);
  const headCommit = git(root, ['rev-parse', 'HEAD']);
  const symbol = { id: `function:Timer.kt:${name}`, name, filePath: 'Timer.kt', type: 'function' };
  const caller = { id: 'file:Caller.kt', name: 'Caller.kt', filePath: 'Caller.kt', type: 'file' };
  const target = { id: 'file:Timer.kt', name: 'Timer.kt', filePath: 'Timer.kt', type: 'file' };
  const inbound = { source: caller.id, target: symbol.id, type: 'calls', direction: 'forward', weight: 1 };
  const published = { nodes: [caller, target, symbol], edges: [inbound] };
  const candidate = { nodes: [caller, target], edges: [] };
  const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value));
  const publishedPath = join(root, '.understand-anything/knowledge-graph.json');
  writeJson(publishedPath, published);
  writeJson(join(intermediate, 'incremental-plan.json'), { baseCommit, headCommit, filesToReanalyze: ['Timer.kt'], deletedFiles: [] });
  writeJson(join(intermediate, 'incremental-symbol-baseline.json'), {
    version: 1, baseCommit, headCommit,
    files: [{ filePath: 'Timer.kt', nodes: [target, symbol], edges: [], inboundEdges: [inbound] }],
  });
  writeJson(join(intermediate, 'assembled-graph.json'), candidate);
  const result = spawnSync(process.execPath, [validator, root], { cwd: root, encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(1);
  const report = JSON.parse(readFileSync(join(intermediate, 'incremental-symbol-report.json'), 'utf8'));
  expect(report).toMatchObject({ ok: false, errors: [], unresolvedFiles: ['Timer.kt'] });
  expect(report.files[0].missing).toEqual([expect.objectContaining({ name, status: 'unknown' })]);
  expect(report.files[0].missing[0].evidence).toContainEqual(expect.objectContaining({
    kind: 'callable', name: 'save', scope: { kind: 'unknown' },
  }));
  expect(report.reconciledInboundEdges).toBeUndefined();
  expect(report.droppedInboundEdges).toBeUndefined();
  expect(JSON.parse(readFileSync(publishedPath, 'utf8'))).toEqual(published);
  expect(JSON.parse(readFileSync(join(intermediate, 'assembled-graph.json'), 'utf8'))).toEqual(candidate);
}, 30000);

it('retains reliable declaration deletion and exact-spelling omission outcomes', () => {
  const before = parser.analyzeFileStrict('Timer.kt', 'fun String.save() {}\n');
  const previous = { filePath: 'Timer.kt', nodes: [{ id: 'function:Timer.kt:String.save', name: 'String.save', type: 'function', filePath: 'Timer.kt' }], edges: [] };
  const current = { ...previous, nodes: [] };
  for (const source of ['', 'fun kotlin.String.persist() {}\n', 'fun keep() {}\n']) {
    const after = parser.analyzeFileStrict('Timer.kt', source);
    expect(after.status).toBe('succeeded');
    expect(compareFileSymbols(previous, current, before, after).missing[0].status).toBe('deleted');
  }
  expect(compareFileSymbols(previous, current, before, before).missing[0].status).toBe('still-present');
});
