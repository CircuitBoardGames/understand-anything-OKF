import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSyncWithTimeout } from '../../helpers/process.mjs';
import { extractImportMap } from '../../../understand-anything-plugin/skills/understand/extract-import-map.mjs';

const roots = [];
const script = resolve('understand-anything-plugin/skills/understand/extract-import-map.mjs');

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'ua-import-api-'));
  roots.push(root);
  mkdirSync(join(root, '.ua'));
  writeFileSync(join(root, 'main.ts'), "import { value } from './target';\nexport const result = value;\n");
  writeFileSync(join(root, 'target.ts'), 'export const value = 1;\n');
  writeFileSync(join(root, 'other.ts'), 'export const value = 2;\n');
  return { projectRoot: root, files: ['main.ts', 'target.ts', 'other.ts'].map(path => ({ path, language: 'typescript', fileCategory: 'code' })) };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('shared import extraction', () => {
  it.each([undefined, ['main.ts'], []])('matches real CLI output with analysisPaths %j', async analysisPaths => {
    const input = { ...fixture(), analysisPaths };
    const inputPath = join(input.projectRoot, '.ua', 'input.json');
    const cliOutput = join(input.projectRoot, '.ua', 'cli.json');
    const apiOutput = join(input.projectRoot, '.ua', 'api.json');
    writeFileSync(inputPath, JSON.stringify(input));
    execFileSyncWithTimeout(process.execPath, [script, inputPath, cliOutput], { encoding: 'utf8', stdio: 'pipe' });
    const result = await extractImportMap(input, apiOutput);
    expect(result).toEqual(JSON.parse(readFileSync(cliOutput, 'utf8')));
    expect(JSON.parse(readFileSync(apiOutput, 'utf8'))).toEqual(result);
  });

  it('refreshes source changes and keeps separate project state within one process', async () => {
    const first = fixture();
    const second = fixture();
    const output = input => join(input.projectRoot, '.ua', 'imports.json');
    expect((await extractImportMap(first, output(first))).importMap['main.ts']).toEqual(['target.ts']);
    writeFileSync(join(first.projectRoot, 'main.ts'), "import { value } from './other';\nexport const result = value;\n");
    expect((await extractImportMap(first, output(first))).importMap['main.ts']).toEqual(['other.ts']);
    expect((await extractImportMap(second, output(second))).importMap['main.ts']).toEqual(['target.ts']);
  });

  it('returns the persisted empty inventory and rejects invalid selective paths', async () => {
    const input = fixture();
    const output = join(input.projectRoot, '.ua', 'imports.json');
    const empty = await extractImportMap({ projectRoot: input.projectRoot, files: [] }, output);
    expect(empty.stats.filesScanned).toBe(0);
    expect(JSON.parse(readFileSync(output, 'utf8'))).toEqual(empty);
    await expect(extractImportMap({ ...input, analysisPaths: ['../outside.ts'] }, output)).rejects.toThrow('escapes projectRoot');
  });
});
