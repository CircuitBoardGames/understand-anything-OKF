import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { preserveWorktreeArtifacts, resolveProjectContext } from '../../scripts/preserve-worktree-artifacts.mjs';

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const roots = [];

function git(directory, ...args) {
  return execFileSync('git', ['-C', directory, ...args], { encoding: 'utf8' }).trim();
}

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ua-worktree-')));
  roots.push(root);
  const main = join(root, 'main');
  const worktree = join(root, 'feature');
  mkdirSync(main);
  git(main, 'init', '-q', '-b', 'main');
  git(main, 'config', 'user.email', 'test@example.com');
  git(main, 'config', 'user.name', 'Test User');
  writeFileSync(join(main, 'main-only.py'), 'value = "main"\n');
  git(main, 'add', '.');
  git(main, 'commit', '-q', '-m', 'main baseline');
  git(main, 'worktree', 'add', '-q', '-b', 'feature', worktree);
  writeFileSync(join(worktree, 'branch-only.py'), 'value = "branch"\n');
  git(worktree, 'add', '.');
  git(worktree, 'commit', '-q', '-m', 'feature source');
  writeFileSync(join(worktree, 'untracked.py'), 'value = "untracked"\n');
  writeFileSync(join(worktree, 'main-only.py'), 'value = "dirty worktree"\n');
  return { root, main, worktree };
}

function publishFixture(directory, name = '.ua') {
  const data = join(directory, name);
  mkdirSync(join(data, 'intermediate'), { recursive: true });
  const graph = { project: { gitCommitHash: git(directory, 'rev-parse', 'HEAD') }, nodes: [], edges: [] };
  writeFileSync(join(data, 'knowledge-graph.json'), JSON.stringify(graph));
  writeFileSync(join(data, 'meta.json'), JSON.stringify({ gitCommitHash: graph.project.gitCommitHash }));
  writeFileSync(join(data, 'intermediate', 'scan-result.json'), JSON.stringify({ files: [], importMap: {} }));
  return data;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('worktree source and durable artifacts', () => {
  it('scans the requested branch, untracked files and dirty source without redirection', () => {
    const { root, main, worktree } = fixture();
    const context = resolveProjectContext(worktree);
    expect(context.sourceRoot).toBe(realpathSync(worktree));
    expect(context.linkedWorktree).toBe(true);
    const output = join(root, 'scan.json');
    execFileSync(process.execPath, [join(pluginRoot, 'skills/understand/scan-project.mjs'),
      context.sourceRoot, output, '--exclude-analysis-data'], { cwd: main });
    const scan = JSON.parse(readFileSync(output, 'utf8'));
    expect(scan.files.map(file => file.path)).toEqual(['branch-only.py', 'main-only.py', 'untracked.py']);
    expect(readFileSync(join(context.sourceRoot, 'main-only.py'), 'utf8')).toContain('dirty worktree');
  });

  it('keeps requested subdirectories and distinguishes normal and non-Git projects', () => {
    const { root, main, worktree } = fixture();
    const nested = join(worktree, 'packages', 'app');
    mkdirSync(nested, { recursive: true });
    expect(resolveProjectContext(nested).sourceRoot).toBe(realpathSync(nested));
    expect(resolveProjectContext(main).linkedWorktree).toBe(false);
    const detached = join(root, 'non-git');
    mkdirSync(detached);
    expect(resolveProjectContext(detached)).toEqual({ sourceRoot: realpathSync(detached), linkedWorktree: false });
  });

  it.each(['.ua', '.understand-anything'])('preserves %s after worktree deletion without overwriting main artifacts', dataName => {
    const { main, worktree } = fixture();
    const mainData = publishFixture(main);
    const mainBefore = readFileSync(join(mainData, 'knowledge-graph.json'));
    const sourceData = publishFixture(worktree, dataName);
    const sourceBefore = readFileSync(join(sourceData, 'knowledge-graph.json'));
    const result = preserveWorktreeArtifacts(worktree);
    expect(result.sourceHead).toBe(git(worktree, 'rev-parse', 'HEAD'));
    expect(result.sourceHead).not.toBe(git(main, 'rev-parse', 'HEAD'));
    expect(readFileSync(join(mainData, 'knowledge-graph.json'))).toEqual(mainBefore);
    const second = preserveWorktreeArtifacts(worktree);
    expect(second.archive).not.toBe(result.archive);
    rmSync(worktree, { recursive: true });
    expect(readFileSync(join(result.archive, 'knowledge-graph.json'))).toEqual(sourceBefore);
    expect(existsSync(join(result.archive, 'intermediate', 'scan-result.json'))).toBe(true);
    expect(JSON.parse(readFileSync(join(result.archive, 'archive.json'), 'utf8')).sourceRoot).toBe(worktree);
  });

  it.each(['publication.json', '.domain-curation-transaction'])('rejects interrupted %s', marker => {
    const { worktree } = fixture();
    const data = publishFixture(worktree);
    writeFileSync(join(data, marker), '{}');
    expect(() => preserveWorktreeArtifacts(worktree)).toThrow('incomplete publication');
  });

  it('does not create an archive for a main checkout', () => {
    const { main } = fixture();
    expect(preserveWorktreeArtifacts(main).archive).toBeNull();
    expect(existsSync(join(main, '.git', 'understand-anything'))).toBe(false);
  });

  it('keeps both skills source-rooted and archives after successful publication', () => {
    for (const skill of ['understand', 'understand-domain']) {
      const content = readFileSync(join(pluginRoot, 'skills', skill, 'SKILL.md'), 'utf8');
      expect(content).not.toContain('PROJECT_ROOT="$MAIN_ROOT"');
      expect(content).toContain('preserve-worktree-artifacts.mjs');
      expect(content).toContain('requested worktree');
    }
    expect(readFileSync(join(pluginRoot, 'skills/understand/SKILL.md'), 'utf8')).toContain('git -C "$PROJECT_ROOT" rev-parse HEAD');
  });
});
