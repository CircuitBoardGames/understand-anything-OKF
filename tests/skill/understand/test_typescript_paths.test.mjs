import { describe, expect, it } from 'vitest';
import { posix, win32 } from 'node:path';
import typescript from 'typescript';
import { createTypeScriptFileLookup } from '../../../understand-anything-plugin/skills/understand/extract-import-map.mjs';

describe('TypeScript project file identity', () => {
  it.each([
    { name: 'Windows drive', pathApi: win32, projectRoot: 'D:\\workspace\\project' },
    { name: 'Windows forward slashes', pathApi: win32, projectRoot: 'D:/workspace/project' },
    { name: 'Windows mixed separators', pathApi: win32, projectRoot: 'D:\\workspace/project' },
    { name: 'Windows UNC', pathApi: win32, projectRoot: '\\\\server\\share\\project' },
    { name: 'POSIX', pathApi: posix, projectRoot: '/workspace/project' },
  ])('matches real TypeScript parser filenames for $name paths', ({ pathApi, projectRoot }) => {
    const relativePath = 'src/Nested Folder/组件.ts';
    const source = typescript.parseJsonText(pathApi.join(projectRoot, 'tsconfig.json'), JSON.stringify({
      files: [relativePath, 'src/not-scanned.ts', '../outside.ts'],
      compilerOptions: {
        module: 'nodenext',
        customConditions: ['development'],
        paths: { '@/*': ['./src/*'] },
      },
    }));
    const parsed = typescript.parseJsonSourceFileConfigFileContent(source, typescript.sys, projectRoot);
    expect(parsed.errors).toEqual([]);
    expect(parsed.fileNames).toHaveLength(3);
    expect(parsed.fileNames.every(filename => !filename.includes('\\'))).toBe(true);
    const findProjectFile = createTypeScriptFileLookup(projectRoot, [{ path: relativePath }], pathApi);
    expect(findProjectFile(parsed.fileNames[0])).toBe(relativePath);
    expect(findProjectFile(pathApi.resolve(projectRoot, relativePath))).toBe(relativePath);
    expect(findProjectFile(parsed.fileNames[1])).toBeUndefined();
    expect(findProjectFile(parsed.fileNames[2])).toBeUndefined();
  });

  it('keeps POSIX literal backslashes and filename casing distinct', () => {
    const findProjectFile = createTypeScriptFileLookup('/workspace/project', [
      { path: 'src\\main.ts' },
      { path: 'src/Main.ts' },
    ], posix);
    expect(findProjectFile('/workspace/project/src\\main.ts')).toBe('src\\main.ts');
    expect(findProjectFile('/workspace/project/src/Main.ts')).toBe('src/Main.ts');
    expect(findProjectFile('/workspace/project/src/main.ts')).toBeUndefined();
  });
});
