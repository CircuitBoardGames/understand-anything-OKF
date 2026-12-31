import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scanScript = fileURLToPath(new URL('../../../understand-anything-plugin/skills/understand/scan-project.mjs', import.meta.url));
const extractScript = fileURLToPath(new URL('../../../understand-anything-plugin/skills/understand/extract-structure.mjs', import.meta.url));
let projectRoot;

afterEach(() => {
  if (projectRoot) rmSync(projectRoot, { recursive: true, force: true });
});

it('scans .hh headers as C++ and extracts include-guard declarations through the CLI', () => {
  projectRoot = mkdtempSync(join(tmpdir(), 'ua-cpp-header-'));
  writeFileSync(join(projectRoot, 'detector.hh'), `#ifndef DETECTOR_HH
#define DETECTOR_HH
namespace physics {
class Detector {
public:
  int read() const {
    return sample();
  }
};
}
#endif
`);
  const scanPath = join(projectRoot, 'scan.json');
  const scan = spawnSync(process.execPath, [scanScript, projectRoot, scanPath], { encoding: 'utf8' });
  expect(scan.status, scan.stderr).toBe(0);
  const files = JSON.parse(readFileSync(scanPath, 'utf8')).files;
  expect(files).toEqual([expect.objectContaining({ path: 'detector.hh', language: 'cpp', fileCategory: 'code' })]);
  const inputPath = join(projectRoot, 'input.json');
  const outputPath = join(projectRoot, 'output.json');
  writeFileSync(inputPath, JSON.stringify({ projectRoot, batchFiles: files, batchImportData: {} }));
  const extraction = spawnSync(process.execPath, [extractScript, inputPath, outputPath], { encoding: 'utf8' });
  expect(extraction.status, extraction.stderr).toBe(0);
  const output = JSON.parse(readFileSync(outputPath, 'utf8'));
  expect(output.analysisStatus).toBe('complete');
  expect(output.failures).toEqual([]);
  expect(output.filesSkipped).toEqual([]);
  const structure = output.results[0];
  expect(structure.classes).toEqual([expect.objectContaining({ name: 'Detector', methods: ['read'] })]);
  expect(structure.functions).toEqual([expect.objectContaining({ name: 'read', startLine: 6, endLine: 8 })]);
  expect(structure.callGraph).toEqual([{ caller: 'Detector::read', callee: 'sample', lineNumber: 7 }]);
});
