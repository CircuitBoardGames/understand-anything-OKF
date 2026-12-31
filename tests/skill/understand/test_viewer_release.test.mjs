import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = path => readFileSync(resolve(root, path), 'utf-8');

describe('the prebuilt viewer that understand-dashboard downloads', () => {
  const { viewer_release: release } = JSON.parse(read('.upstream-provenance.json'));
  const skill = read('understand-anything-plugin/skills/understand-dashboard/SKILL.md');

  it('is the release this fork records as existing, and no other', () => {
    expect(release).toMatch(/^v\d+\.\d+\.\d+$/);
    expect([...skill.matchAll(/releases\/download\/([^/\s"]+)\//g)].map(match => match[1])).toEqual([release]);
  });

  it('is not newer than the plugin', () => {
    const parts = version => version.replace(/^v/, '').split('.').map(Number);
    const plugin = parts(JSON.parse(read('understand-anything-plugin/package.json')).version);
    const difference = parts(release).map((part, i) => part - plugin[i]).find(part => part !== 0) ?? 0;
    expect(difference).toBeLessThanOrEqual(0);
  });
});
