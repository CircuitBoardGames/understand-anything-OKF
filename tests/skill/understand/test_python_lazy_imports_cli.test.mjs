import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../../understand-anything-plugin/skills/understand/extract-import-map.mjs', import.meta.url));
let projectRoot;

afterEach(() => {
  if (projectRoot) rmSync(projectRoot, { recursive: true, force: true });
});

it('resolves lazy Python imports into file dependencies through the import-map CLI', () => {
  projectRoot = mkdtempSync(join(tmpdir(), 'ua-python-lazy-'));
  const sources = {
    'package/__init__.py': '',
    'package/client.py': `def load():
    import package.worker as worker
    from . import models as model_module
    def nested():
        from .nested import helper
    try:
        from .fast import run
    except ImportError:
        from .slow import run
class Client:
    async def load(self):
        from .shared import model
`,
    'package/worker.py': 'def work(): pass\n',
    'package/models.py': 'class Model: pass\n',
    'package/nested.py': 'def helper(): pass\n',
    'package/fast.py': 'def run(): pass\n',
    'package/slow.py': 'def run(): pass\n',
    'package/shared.py': 'model = 1\n',
  };
  for (const [path, content] of Object.entries(sources)) {
    const absolutePath = join(projectRoot, path);
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, content);
  }
  const inputPath = join(projectRoot, 'input.json');
  const outputPath = join(projectRoot, 'output.json');
  writeFileSync(inputPath, JSON.stringify({
    projectRoot,
    files: Object.keys(sources).map(path => ({ path, language: 'python', fileCategory: 'code' })),
  }));
  const result = spawnSync(process.execPath, [script, inputPath, outputPath], { encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  const output = JSON.parse(readFileSync(outputPath, 'utf8'));
  expect(output.failures).toEqual([]);
  expect(output.importMap['package/client.py'].sort()).toEqual([
    'package/fast.py',
    'package/models.py',
    'package/nested.py',
    'package/shared.py',
    'package/slow.py',
    'package/worker.py',
  ]);
});
