import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { TreeSitterPlugin, builtinLanguageConfigs } from '../../../understand-anything-plugin/packages/core/dist/index.js';
import { compareFileSymbols } from '../../../understand-anything-plugin/skills/understand/validate-incremental-symbols.mjs';

const skillRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../understand-anything-plugin/skills/understand');
let parser;
const directories = [];

beforeAll(async () => {
  parser = new TreeSitterPlugin(builtinLanguageConfigs.filter(config => config.id === 'kotlin'));
  await parser.init();
});

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

const parse = source => parser.analyzeFileStrict('Timer.kt', source);
const graph = names => ({
  filePath: 'Timer.kt',
  nodes: names.map(name => ({ id: `function:Timer.kt:${name}`, filePath: 'Timer.kt', name, type: 'function' })),
  edges: [],
});

describe('Kotlin declaration evidence', () => {
  it.each(['\n', '\r\n'])('extracts Compose functions and validates renamed/deleted symbols with %j newlines', newline => {
    const before = ['@Preview(name = "中文 😀")', '@Composable', 'private fun TimerPreview() {',
      '    TimerScreen()', '}', '@Composable', 'fun TimerScreen() { LaunchedEffect(Unit) { saveAndFinalize() } }',
      'fun saveAndFinalize() {}', 'fun obsolete() {}', ''].join(newline);
    const after = before.replace('saveAndFinalize()', 'persistAndClose()')
      .replace('fun saveAndFinalize() {}', 'fun persistAndClose() {}').replace('fun obsolete() {}', 'fun hydrateTimer() {}');
    const base = parse(before);
    const head = parse(after);
    expect(base.status).toBe('succeeded');
    expect(head.status).toBe('succeeded');
    expect(head.structure.functions.map(fn => fn.name)).toEqual(['TimerPreview', 'TimerScreen', 'persistAndClose', 'hydrateTimer']);
    expect(head.symbolEvidence.coverage.gaps).toEqual([]);
    const result = compareFileSymbols(graph(['TimerPreview', 'TimerScreen', 'saveAndFinalize', 'obsolete']),
      graph(['TimerPreview', 'TimerScreen', 'persistAndClose', 'hydrateTimer']), base, head);
    expect(result.missing.map(entry => [entry.name, entry.status])).toEqual([
      ['saveAndFinalize', 'deleted'], ['obsolete', 'deleted'],
    ]);
    const omitted = compareFileSymbols(graph(['TimerPreview', 'TimerScreen']), graph(['TimerScreen']), base, head);
    expect(omitted.missing).toEqual([expect.objectContaining({ name: 'TimerPreview', status: 'still-present' })]);
  });

  it('verifies deletion of the last declaration without treating syntax errors as absence', () => {
    const base = parse('fun obsolete() {}\n');
    for (const source of ['', 'package timer\n', '// no declarations\n']) {
      const head = parse(source);
      expect(head.status).toBe('succeeded');
      expect(compareFileSymbols(graph(['obsolete']), graph([]), base, head).missing[0].status).toBe('deleted');
    }
    const malformed = parse('fun obsolete( {');
    expect(malformed.status).toBe('failed');
    expect(compareFileSymbols(graph(['obsolete']), graph([]), base, malformed).missing[0].status).toBe('unknown');
  });

  it('tracks JUnit quoted methods, nested test classes, companion objects and singleton methods', () => {
    const source = ['class TimerTest {', ' @Test fun `saves a timer`() {}',
      ' @Nested inner class Hydration {', '  @Test fun restores() {}', ' }',
      ' companion object {', '  @JvmStatic fun fixtures() {}', ' }', '}',
      'object Timers {', ' fun reset() {}', '}', ''].join('\n');
    const evidence = parse(source);
    expect(evidence.status).toBe('succeeded');
    expect(evidence.structure.classes.map(cls => cls.name)).toEqual(['TimerTest', 'TimerTest.Hydration', 'TimerTest.Companion', 'Timers']);
    expect(evidence.symbolEvidence.functions.map(fn => [fn.name, fn.scope])).toEqual([
      ['saves a timer', { kind: 'class', name: 'TimerTest' }],
      ['restores', { kind: 'class', name: 'TimerTest.Hydration' }],
      ['fixtures', { kind: 'class', name: 'TimerTest.Companion' }],
      ['reset', { kind: 'class', name: 'Timers' }],
    ]);
    expect(evidence.symbolEvidence.coverage.gaps).toEqual([]);
    const after = parse(source.replace('`saves a timer`', '`persists a timer`').replace('restores()', 'hydrates()'));
    const result = compareFileSymbols(graph(['TimerTest.`saves a timer`', 'TimerTest.Hydration.restores', 'Timers.reset']),
      graph(['TimerTest.persists a timer', 'TimerTest.Hydration.hydrates', 'Timers.reset']), evidence, after);
    expect(result.missing.map(entry => entry.status)).toEqual(['deleted', 'deleted']);
    expect(compareFileSymbols(graph(['TimerTest.`saves a timer`']), graph([]), evidence, evidence).missing[0].status).toBe('still-present');
  });

  it('keeps extension receivers distinct and retains callable property uncertainty', () => {
    const before = parse('fun String.save() {}\nfun keep() {}\n');
    expect(before.symbolEvidence.functions[0].scope).toEqual({ kind: 'class', name: 'String' });
    const moved = parse('fun Int.save() {}\nfun keep() {}\n');
    expect(compareFileSymbols(graph(['String.save']), graph(['Int.save']), before, moved).missing[0].status).toBe('unknown');
    const renamed = parse('fun Int.persist() {}\nfun keep() {}\n');
    expect(compareFileSymbols(graph(['String.save']), graph(['Int.persist']), before, renamed).missing[0].status).toBe('deleted');
    const extensionProperty = parse('val String.save: () -> Unit\n get() = {}\n');
    expect(extensionProperty.status).toBe('succeeded');
    expect(compareFileSymbols(graph(['String.save']), graph([]), before, extensionProperty).missing[0].status).toBe('unknown');
    const base = parse('fun save() {}\n');
    const property = parse('val save: () -> Unit = {}\n');
    expect(compareFileSymbols(graph(['save']), graph([]), base, property).missing[0].status).toBe('unknown');
    const local = parse('fun outer() {\n fun save() {}\n}\n');
    expect(compareFileSymbols(graph(['save']), graph(['outer']), base, local).missing[0].status).toBe('deleted');
  });
});

function runGit(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
}

it('runs the real structure and symbol-validation CLIs across Kotlin revisions without inventing graph symbols', () => {
  const projectRoot = mkdtempSync(join(tmpdir(), 'ua-kotlin-incremental-'));
  directories.push(projectRoot);
  const intermediate = join(projectRoot, '.understand-anything/intermediate');
  mkdirSync(intermediate, { recursive: true });
  runGit(projectRoot, ['init', '-b', 'main']);
  runGit(projectRoot, ['config', 'user.email', 'tests@example.com']);
  runGit(projectRoot, ['config', 'user.name', 'Tests']);
  runGit(projectRoot, ['config', 'commit.gpgsign', 'false']);
  writeFileSync(join(projectRoot, 'Timer.kt'), '@Composable\nfun Screen() { saveAndFinalize() }\nfun saveAndFinalize() {}\n');
  runGit(projectRoot, ['add', 'Timer.kt']);
  runGit(projectRoot, ['commit', '-m', 'base']);
  const baseCommit = runGit(projectRoot, ['rev-parse', 'HEAD']);
  writeFileSync(join(projectRoot, 'Timer.kt'), '@Composable\nfun Screen() { persistAndClose() }\nfun persistAndClose() {}\n');
  runGit(projectRoot, ['add', 'Timer.kt']);
  runGit(projectRoot, ['commit', '-m', 'rename']);
  const headCommit = runGit(projectRoot, ['rev-parse', 'HEAD']);
  const writeJson = (name, value) => writeFileSync(join(intermediate, name), JSON.stringify(value));
  writeJson('incremental-plan.json', { baseCommit, headCommit, filesToReanalyze: ['Timer.kt'], deletedFiles: [] });
  writeJson('incremental-symbol-baseline.json', { version: 1, baseCommit, headCommit, files: [graph(['Screen', 'saveAndFinalize'])] });
  writeJson('assembled-graph.json', graph(['Screen', 'persistAndClose']));
  writeJson('structure-input.json', { projectRoot, batchFiles: [{ path: 'Timer.kt', language: 'kotlin', fileCategory: 'code' }], batchImportData: {} });
  const structure = spawnSync(process.execPath, [join(skillRoot, 'extract-structure.mjs'),
    join(intermediate, 'structure-input.json'), join(intermediate, 'structure-output.json')], { encoding: 'utf8' });
  expect(structure.status, structure.stderr).toBe(0);
  expect(JSON.parse(readFileSync(join(intermediate, 'structure-output.json'), 'utf8')).results[0].functions.map(fn => fn.name))
    .toEqual(['Screen', 'persistAndClose']);
  const validate = () => spawnSync(process.execPath, [join(skillRoot, 'validate-incremental-symbols.mjs'), projectRoot], { encoding: 'utf8' });
  const accepted = validate();
  expect(accepted.status, accepted.stderr).toBe(0);
  const report = JSON.parse(readFileSync(join(intermediate, 'incremental-symbol-report.json'), 'utf8'));
  expect(report).toMatchObject({ ok: true, errors: [], unresolvedFiles: [] });
  expect(report.files[0].missing).toEqual([expect.objectContaining({ name: 'saveAndFinalize', status: 'deleted' })]);
  const omittedGraph = graph(['persistAndClose']);
  writeJson('assembled-graph.json', omittedGraph);
  const rejected = validate();
  expect(rejected.status).toBe(1);
  const blocked = JSON.parse(readFileSync(join(intermediate, 'incremental-symbol-report.json'), 'utf8'));
  expect(blocked.unresolvedFiles).toEqual(['Timer.kt']);
  expect(blocked.files[0].missing).toContainEqual(expect.objectContaining({ name: 'Screen', status: 'still-present' }));
  expect(JSON.parse(readFileSync(join(intermediate, 'assembled-graph.json'), 'utf8'))).toEqual(omittedGraph);
}, 30000);
