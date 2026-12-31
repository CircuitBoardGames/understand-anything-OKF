import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { FINGERPRINT_ANALYSIS_POLICY } from '../../../understand-anything-plugin/packages/core/dist/index.js';

const skillRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../understand-anything-plugin/skills/understand');
const roots = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
  expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
  return result.stdout.trim();
}

it('reanalyzes an unchanged published raw-bytes-v2 baseline with CommonJS and Kotlin source', () => {
  const projectRoot = mkdtempSync(join(tmpdir(), 'ua-fingerprint-policy-'));
  roots.push(projectRoot);
  const dataDir = join(projectRoot, '.ua');
  const intermediate = join(dataDir, 'intermediate');
  mkdirSync(intermediate, { recursive: true });
  const files = {
    'index.cjs': 'module.exports = { save: function () { return 1; } };\n',
    'TimerTest.kt': 'class TimerTest {\n @Test fun `saves a timer`() {}\n}\n',
  };
  writeFileSync(join(projectRoot, '.gitignore'), '.ua/\n');
  for (const [path, source] of Object.entries(files)) writeFileSync(join(projectRoot, path), source);
  run('git', ['init', '-b', 'main'], projectRoot);
  run('git', ['config', 'user.email', 'tests@example.com'], projectRoot);
  run('git', ['config', 'user.name', 'Tests'], projectRoot);
  run('git', ['config', 'commit.gpgsign', 'false'], projectRoot);
  run('git', ['add', '.'], projectRoot);
  run('git', ['commit', '-m', 'baseline'], projectRoot);
  const head = run('git', ['rev-parse', 'HEAD'], projectRoot);
  const scanPath = join(intermediate, 'scan-result.json');
  run(process.execPath, [join(skillRoot, 'scan-project.mjs'), projectRoot, scanPath, '--exclude-analysis-data'], projectRoot);
  const scan = JSON.parse(readFileSync(scanPath, 'utf8'));
  const paths = scan.files.map(file => file.path).sort();
  const fingerprintInput = join(intermediate, 'fingerprint-input.json');
  writeFileSync(fingerprintInput, JSON.stringify({ projectRoot, filePaths: paths, gitCommitHash: head }));
  run(process.execPath, [join(skillRoot, 'build-fingerprints.mjs'), fingerprintInput], projectRoot);
  const fingerprintPath = join(dataDir, 'fingerprints.json');
  const fingerprints = JSON.parse(readFileSync(fingerprintPath, 'utf8'));
  expect(fingerprints.analysisPolicy).toBe(FINGERPRINT_ANALYSIS_POLICY);
  expect(FINGERPRINT_ANALYSIS_POLICY).not.toBe('raw-bytes-v2');
  const currentBaseline = readFileSync(fingerprintPath, 'utf8');
  fingerprints.analysisPolicy = 'raw-bytes-v2';
  writeFileSync(fingerprintPath, JSON.stringify(fingerprints));
  const nodes = paths.map(path => ({ id: `file:${path}`, type: 'file', name: path, filePath: path,
    summary: path, tags: [], complexity: 'simple' }));
  const graph = {
    version: '1.0.0',
    project: { name: 'Policy migration', description: 'Parser policy migration fixture', languages: ['javascript', 'kotlin'],
      frameworks: [], analyzedAt: '2026-12-20T00:00:00.000Z', gitCommitHash: head },
    nodes, edges: [], layers: [], tour: [],
  };
  writeFileSync(join(dataDir, 'knowledge-graph.json'), JSON.stringify(graph));
  writeFileSync(join(dataDir, 'meta.json'), JSON.stringify({ gitCommitHash: head, analyzedFiles: nodes.length, version: '1.0.0' }));
  const publishedPaths = ['fingerprints.json', 'knowledge-graph.json', 'meta.json'].map(name => join(dataDir, name));
  const published = publishedPaths.map(path => readFileSync(path, 'utf8'));
  run(process.execPath, [join(skillRoot, 'prepare-incremental.mjs'), projectRoot, head], projectRoot);
  const planPath = join(intermediate, 'incremental-plan.json');
  const plan = JSON.parse(readFileSync(planPath, 'utf8'));
  expect(plan.action).toBe('FULL_UPDATE');
  expect(plan.filesToReanalyze).toEqual(paths);
  expect(plan.reason).toContain('analysis policy');
  expect(publishedPaths.map(path => readFileSync(path, 'utf8'))).toEqual(published);
  writeFileSync(planPath, JSON.stringify({ ...plan, action: 'SKIP', filesToReanalyze: [] }));
  const rejected = spawnSync(process.execPath, [join(skillRoot, 'finalize-incremental.mjs'), projectRoot], { cwd: projectRoot, encoding: 'utf8' });
  expect(rejected.status).not.toBe(0);
  expect(rejected.stderr).toContain('analysis policy');
  expect(publishedPaths.map(path => readFileSync(path, 'utf8'))).toEqual(published);
  writeFileSync(fingerprintPath, currentBaseline);
  run(process.execPath, [join(skillRoot, 'prepare-incremental.mjs'), projectRoot, head], projectRoot);
  expect(JSON.parse(readFileSync(planPath, 'utf8')).action).toBe('SKIP');
}, 60000);
