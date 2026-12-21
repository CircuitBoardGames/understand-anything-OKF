import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach } from 'vitest';

export function createProjectFixture(prefix, build) {
  const templates = new Map();
  const templateRoots = [];
  const roots = [];

  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });
  afterAll(() => {
    for (const root of templateRoots) rmSync(root, { recursive: true, force: true });
  });

  return (input) => {
    const key = JSON.stringify(input);
    if (!templates.has(key)) {
      const root = mkdtempSync(join(tmpdir(), `${prefix}template-`));
      templateRoots.push(root);
      const metadata = build(root, input);
      templates.set(key, { root, metadata });
    }
    const template = templates.get(key);
    const root = mkdtempSync(join(tmpdir(), prefix));
    roots.push(root);
    cpSync(template.root, root, { recursive: true });
    return { ...structuredClone(template.metadata), root };
  };
}
