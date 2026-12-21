import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createProjectFixture } from './project-fixture.mjs';
import { execFileSyncWithTimeout } from './process.mjs';

const git = (root, args) => execFileSyncWithTimeout('git', args, { cwd: root, encoding: 'utf8' }).trim();
let builds = 0;
const fixture = createProjectFixture('ua-project-fixture-', (root, content) => {
  builds++;
  writeFileSync(join(root, 'main.ts'), content);
  git(root, ['init', '-b', 'main']);
  git(root, ['add', '.']);
  git(root, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', 'commit', '-m', 'baseline']);
  return { commit: git(root, ['rev-parse', 'HEAD']), nested: { values: ['baseline'] } };
});

describe('reusable project baselines', () => {
  it('builds one real baseline and isolates the files, Git index, and metadata of each copy', () => {
    const initialBuilds = builds;
    const first = fixture('export const value = 1;\n');
    writeFileSync(join(first.root, 'main.ts'), 'export const value = 2;\n');
    git(first.root, ['add', '.']);
    first.nested.values.push('changed');
    const second = fixture('export const value = 1;\n');
    expect(builds).toBe(initialBuilds + 1);
    expect(second.root).not.toBe(first.root);
    expect(second.commit).toBe(first.commit);
    expect(git(second.root, ['rev-parse', 'HEAD'])).toBe(second.commit);
    expect(git(second.root, ['status', '--porcelain'])).toBe('');
    expect(readFileSync(join(second.root, 'main.ts'), 'utf8')).toBe('export const value = 1;\n');
    expect(second.nested.values).toEqual(['baseline']);
  });

  it('builds a distinct baseline when source inputs change', () => {
    const current = fixture('export const value = 3;\n');
    expect(readFileSync(join(current.root, 'main.ts'), 'utf8')).toBe('export const value = 3;\n');
    expect(git(current.root, ['show', 'HEAD:main.ts'])).toBe('export const value = 3;');
  });
});
