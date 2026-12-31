import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifyCoreBuild } from './lib/core-build.mjs';

const defaultPluginRoot = fileURLToPath(new URL('../', import.meta.url));

export async function loadCore(pluginRoot = defaultPluginRoot) {
  const coreRoot = resolve(pluginRoot, 'packages/core');
  verifyCoreBuild(coreRoot);
  const core = await import(pathToFileURL(resolve(coreRoot, 'dist/index.js')).href);
  if (typeof core.TreeSitterPlugin?.prototype?.analyzeFileStrict !== 'function'
    || typeof core.TreeSitterPlugin?.prototype?.analyzeFileFull !== 'function'
    || typeof core.resolveUaDir !== 'function' || !Array.isArray(core.builtinLanguageConfigs)) {
    throw new Error(`Plugin core lacks required analysis APIs. Rebuild with: corepack pnpm --dir ${JSON.stringify(coreRoot)} build`);
  }
  return core;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.length !== 2) throw new Error('Usage: node check-core-build.mjs');
  await loadCore();
  console.log('Plugin core build is current.');
}
