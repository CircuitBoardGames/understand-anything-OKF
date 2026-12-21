import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSyncWithTimeout } from '../../helpers/process.mjs';
import { scanProject } from '../../../understand-anything-plugin/skills/understand/scan-project.mjs';
import { verifySourceSnapshot } from '../../../understand-anything-plugin/skills/understand/full-analysis-contract.mjs';

const script = resolve(dirname(fileURLToPath(import.meta.url)), '../../../understand-anything-plugin/skills/understand/scan-project.mjs');
const roots = [];

function fixture({ legacy = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ua-scanner-api-'));
  roots.push(root);
  const files = {
    '.gitignore': '.ua/\n.understand-anything/\nignored/\n',
    '.understandignore': 'private/\n',
    'src/main.ts': 'export const value = 1;\r\n',
    'README.md': '# Unicode 文档\n',
    'excluded/note.md': '# Excluded\n',
    'private/note.md': '# Private\n',
    'ignored/note.md': '# Ignored\n',
    '.ua/intermediate/old.json': '{}\n',
  };
  if (legacy) files['.understand-anything/intermediate/old.json'] = '{}\n';
  for (const [filename, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, filename)), { recursive: true });
    writeFileSync(join(root, filename), content);
  }
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('shared scanner API', () => {
  it.each([true, false])('matches the CLI inventory and byte digest with Git=%s', withGit => {
    const root = fixture({ legacy: true });
    if (withGit) execFileSyncWithTimeout('git', ['init', '-q'], { cwd: root });
    const options = { excludePatterns: ['excluded/'], excludeAnalysisData: true };
    const direct = scanProject(root, options);
    const output = execFileSyncWithTimeout(process.execPath, [script, root, '-', '--exclude-analysis-data', '--exclude', 'excluded/'], { encoding: 'utf8' });
    expect(JSON.parse(output)).toEqual(direct);
    expect(direct.failures).toEqual([]);
    expect(direct.files.map(file => file.path)).toContain('src/main.ts');
    expect(direct.files.some(file => /^\.ua\/|^\.understand-anything\/|^excluded\/|^private\//.test(file.path))).toBe(false);
  });

  it.each(['.ua', '.understand-anything'])('rescans real bytes during read-only verification without writing under %s', dataDirectory => {
    const root = fixture({ legacy: dataDirectory === '.understand-anything' });
    const scan = scanProject(root, { excludeAnalysisData: true });
    const output = join(root, dataDirectory, 'intermediate', 'publication-scan.json');
    expect(verifySourceSnapshot(root, scan, null, { readOnly: true })).toEqual(scan.files.map(file => file.path));
    expect(existsSync(output)).toBe(false);
    writeFileSync(join(root, 'src/main.ts'), 'export const value = 2;\r\n');
    expect(() => verifySourceSnapshot(root, scan, null, { readOnly: true })).toThrow('Source inventory changed');
    expect(existsSync(output)).toBe(false);
  });

  it.each(['.ua', '.understand-anything'])('persists the complete verification inventory under %s', dataDirectory => {
    const root = fixture({ legacy: dataDirectory === '.understand-anything' });
    const scan = scanProject(root, { excludeAnalysisData: true });
    verifySourceSnapshot(root, scan, null);
    expect(JSON.parse(readFileSync(join(root, dataDirectory, 'intermediate', 'publication-scan.json'), 'utf8'))).toEqual(scan);
  });

  it('throws for missing roots and regular-file roots', () => {
    const root = fixture();
    expect(() => scanProject(join(root, 'absent'))).toThrow('projectRoot does not exist');
    expect(() => scanProject(join(root, 'README.md'))).toThrow('projectRoot is not a directory');
  });
});
