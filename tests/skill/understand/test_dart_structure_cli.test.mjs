import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../../understand-anything-plugin/skills/understand/extract-structure.mjs', import.meta.url));
let projectRoot;

afterEach(() => {
  if (projectRoot) rmSync(projectRoot, { recursive: true, force: true });
});

it('preserves Dart constructors, complete body ranges and matching call-graph functions through the CLI', () => {
  projectRoot = mkdtempSync(join(tmpdir(), 'ua-dart-structure-'));
  writeFileSync(join(projectRoot, 'widget.dart'), `int add(int left, int right) {
  final sum = left + right;
  return sum;
}
class Widget {
  final String title;
  const Widget({super.key, required this.title});
  Widget.withBody(this.title) {
    validate(title);
  }
  factory Widget.redir(String title) = _SubWidget;
  Widget._internal(this.title);
}
`);
  const inputPath = join(projectRoot, 'input.json');
  const outputPath = join(projectRoot, 'output.json');
  writeFileSync(inputPath, JSON.stringify({
    projectRoot,
    batchFiles: [{ path: 'widget.dart', language: 'dart', fileCategory: 'code' }],
    batchImportData: {},
  }));
  const result = spawnSync(process.execPath, [script, inputPath, outputPath], { encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  const output = JSON.parse(readFileSync(outputPath, 'utf8'));
  expect(output.analysisStatus).toBe('complete');
  expect(output.failures).toEqual([]);
  expect(output.filesSkipped).toEqual([]);
  const structure = output.results[0];
  expect(structure.classes[0].methods).toEqual(['Widget', 'Widget.withBody', 'Widget.redir', 'Widget._internal']);
  expect(structure.functions.map(fn => [fn.name, fn.startLine, fn.endLine])).toEqual([
    ['add', 1, 4],
    ['Widget', 7, 7],
    ['Widget.withBody', 8, 10],
    ['Widget.redir', 11, 11],
    ['Widget._internal', 12, 12],
  ]);
  expect(structure.exports.map(entry => entry.name)).not.toContain('Widget._internal');
  expect(structure.callGraph).toEqual([{ caller: 'Widget.withBody', callee: 'validate', lineNumber: 9 }]);
});
