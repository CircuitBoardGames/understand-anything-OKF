import { describe, expect, it } from 'vitest';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)),
  '../../../understand-anything-plugin/skills/understand/extract-import-map.mjs');

describe('extract-import-map.mjs — regex passes stay linear on hostile files', () => {
  // Best of three, so one scheduler pause does not decide the result.
  function bestMs(fn, content) {
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const start = performance.now();
      fn(content);
      best = Math.min(best, performance.now() - start);
    }
    return best;
  }

  // Three doublings: linear work grows 8x, quadratic 64x. The bound sits
  // between them, and the 1 ms floor keeps timer noise out of the small size.
  it.each([
    ['unclosed /* in Rust', 'extractRustModSources', n => '/* '.repeat(n)],
    ['blank lines in Rust', 'extractRustModSources', n => '\n'.repeat(n)],
    ['unclosed pub( in Rust', 'extractRustModSources', n => 'pub(\n'.repeat(n)],
    ['blank lines in Kotlin', 'extractKotlinSources', n => '\n'.repeat(n)],
    ['slashes before a lone CR in go.mod', 'goModuleName', n => `${'/'.repeat(n)}\rx\nmodule m\n`],
  ])('%s', { timeout: 60_000 }, async (_name, exportName, build) => {
    const fn = (await import(pathToFileURL(SCRIPT).href))[exportName];
    const small = bestMs(fn, build(2_000));
    const large = bestMs(fn, build(16_000));
    expect(large).toBeLessThan(24 * Math.max(small, 1));
  });

  it('reads the module path of a go.mod as before', async () => {
    const { goModuleName } = await import(pathToFileURL(SCRIPT).href);
    expect(goModuleName('// module no\r\n  module example.com/a // why\r\ngo 1.21\n')).toBe('example.com/a');
    expect(goModuleName('go 1.21\n')).toBe('');
  });

  it('strips the same comments as before', async () => {
    const { extractRustModSources } = await import(pathToFileURL(SCRIPT).href);
    const mod = name => `\nmod ${name};\n`;
    expect(extractRustModSources(`/* ${mod('a')} */ ${mod('b')}`)).toEqual(['self::b']);
    expect(extractRustModSources(`/*/ ${mod('a')} */ ${mod('b')}`)).toEqual(['self::b']);
    expect(extractRustModSources(`/**/${mod('a')}/* x${mod('b')} **/${mod('c')}`)).toEqual(['self::a', 'self::c']);
    // An unterminated block comment strips nothing.
    expect(extractRustModSources(`${mod('a')} /* ${mod('b')}`)).toEqual(['self::a', 'self::b']);
    // String contents are not honored: markers inside a string still count.
    expect(extractRustModSources(`x = "/*"; ${mod('a')}; y = "*/"; ${mod('b')}`)).toEqual(['self::b']);
    expect(extractRustModSources('// mod a;\nmod b;\n')).toEqual(['self::b']);
  });
});
