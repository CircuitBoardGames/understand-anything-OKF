import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const skillDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../understand-anything-plugin/skills/understand');

// This fork keeps the phases a run does not always reach in references/ (.upstream-provenance.json).
describe('references/ split', () => {
  it('SKILL.md points at every reference file, and every pointer resolves', () => {
    const main = readFileSync(resolve(skillDir, 'SKILL.md'), 'utf-8');
    const named = new Set([...main.matchAll(/references\/([\w.-]+\.md)/g)].map(m => m[1]));
    const present = new Set(readdirSync(resolve(skillDir, 'references')));
    expect([...named].filter(f => !present.has(f))).toEqual([]);
    expect([...present].filter(f => !named.has(f))).toEqual([]);
  });

  it('every script SKILL.md and its references run exists beside them', () => {
    const text = ['SKILL.md', ...readdirSync(resolve(skillDir, 'references')).map(f => `references/${f}`)]
      .map(f => readFileSync(resolve(skillDir, f), 'utf-8')).join('\n');
    const scripts = new Set([...text.matchAll(/<SKILL_DIR>\/([\w.-]+\.(?:mjs|py))/g)].map(m => m[1]));
    const present = new Set(readdirSync(skillDir));
    expect(scripts.size).toBeGreaterThan(10);
    expect([...scripts].filter(f => !present.has(f))).toEqual([]);
  });
});
