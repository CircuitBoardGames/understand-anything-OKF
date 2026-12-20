import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../../understand-anything-plugin/skills/understand/extract-structure.mjs', import.meta.url));
let projectRoot;

afterEach(() => {
  if (projectRoot) rmSync(projectRoot, { recursive: true, force: true });
});

function extract(files) {
  projectRoot = mkdtempSync(join(tmpdir(), 'ua-yaml-workflow-'));
  for (const [path, source] of Object.entries(files)) {
    const absolutePath = join(projectRoot, path);
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, source);
  }
  const inputPath = join(projectRoot, 'input.json');
  const outputPath = join(projectRoot, 'output.json');
  writeFileSync(inputPath, JSON.stringify({
    projectRoot,
    batchFiles: Object.keys(files).map(path => ({ path, language: 'yaml', fileCategory: 'config' })),
    batchImportData: {},
  }));
  const result = spawnSync(process.execPath, [script, inputPath, outputPath], { encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(readFileSync(outputPath, 'utf8'));
}

describe('YAML workflow structure CLI', () => {
  it('publishes GitHub and GitLab jobs and steps using the existing structural context shape', () => {
    const output = extract({
      '.github/workflows/ci.yml': `name: CI
on: push
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - name: Test
        run: |
          npm ci
          npm test
`,
      '.gitlab-ci.yml': `stages: [test]
test:
  stage: test
  script:
    - npm ci
    - npm test
`,
    });
    expect(output.analysisStatus).toBe('complete');
    expect(output.failures).toEqual([]);
    expect(output.filesSkipped).toEqual([]);
    expect(output.results.map(result => [result.path, result.steps])).toEqual([
      ['.github/workflows/ci.yml', [
        { name: 'jobs.test', startLine: 4, endLine: 10 },
        { name: 'jobs.test.steps[1]: Test', startLine: 7, endLine: 10 },
      ]],
      ['.gitlab-ci.yml', [
        { name: 'test', startLine: 2, endLine: 6 },
        { name: 'test.script[1]: npm ci', startLine: 5, endLine: 5 },
        { name: 'test.script[2]: npm test', startLine: 6, endLine: 6 },
      ]],
    ]);
    expect(output.results.every(result => !Object.hasOwn(result, 'nodes'))).toBe(true);
  });

  it('reports malformed workflow YAML as a failed extraction instead of empty successful structure', () => {
    const output = extract({
      '.github/workflows/broken.yml': 'jobs: { build: [\n',
      '.gitlab-ci.yml': 'test:\n  script: npm test\n',
    });
    expect(output.analysisStatus).toBe('partial');
    expect(output.filesSkipped).toEqual([]);
    expect(output.failures).toEqual([
      expect.objectContaining({ stage: 'structure', filePath: '.github/workflows/broken.yml' }),
    ]);
    expect(output.failures[0].message).toContain('.github/workflows/broken.yml:');
    expect(output.results.map(result => result.path)).toEqual(['.gitlab-ci.yml']);
  });
});
