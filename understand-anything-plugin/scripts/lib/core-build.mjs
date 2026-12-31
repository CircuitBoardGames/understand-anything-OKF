import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

export const CORE_BUILD_CONTRACT = 1;
export const CORE_BUILD_STAMP = 'core-build.json';

function fingerprintTree(root, directory, extension, hash) {
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((first, second) => first.name.localeCompare(second.name))) {
    if (entry.name === '__tests__' || entry.name === '__fixtures__') continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) fingerprintTree(root, path, extension, hash);
    else if (entry.name.endsWith(extension) && !entry.name.includes('.test.') && !entry.name.includes('.spec.')) {
      hash.update(relative(root, path).split('\\').join('/')).update('\0').update(readFileSync(path)).update('\0');
    }
  }
}

export function coreBuildFingerprint(coreRoot, tree) {
  const hash = createHash('sha256');
  fingerprintTree(coreRoot, join(coreRoot, tree), tree === 'src' ? '.ts' : '.js', hash);
  if (tree === 'src') {
    for (const file of ['package.json', 'tsconfig.json', 'scripts/build.mjs']) {
      hash.update(file).update('\0').update(readFileSync(join(coreRoot, file))).update('\0');
    }
  }
  return hash.digest('hex');
}

export function writeCoreBuildStamp(coreRoot) {
  const stamp = {
    contract: CORE_BUILD_CONTRACT,
    packageVersion: JSON.parse(readFileSync(join(coreRoot, 'package.json'), 'utf8')).version,
    source: coreBuildFingerprint(coreRoot, 'src'),
    output: coreBuildFingerprint(coreRoot, 'dist'),
  };
  writeFileSync(join(coreRoot, 'dist', CORE_BUILD_STAMP), `${JSON.stringify(stamp, null, 2)}\n`);
  return stamp;
}

export function verifyCoreBuild(coreRoot) {
  const fail = reason => {
    throw new Error(`Plugin core is missing or out of date (${reason}). Rebuild with: corepack pnpm --dir ${JSON.stringify(coreRoot)} build`);
  };
  const stampPath = join(coreRoot, 'dist', CORE_BUILD_STAMP);
  if (!existsSync(stampPath) || !existsSync(join(coreRoot, 'dist', 'index.js'))) fail('build stamp or compiled entry point is missing');
  const stamp = JSON.parse(readFileSync(stampPath, 'utf8'));
  if (stamp.contract !== CORE_BUILD_CONTRACT) fail('build contract does not match');
  if (!existsSync(join(coreRoot, 'src'))) fail('source installation is incomplete');
  const version = JSON.parse(readFileSync(join(coreRoot, 'package.json'), 'utf8')).version;
  if (stamp.packageVersion !== version || stamp.source !== coreBuildFingerprint(coreRoot, 'src')) fail('sources have changed since compilation');
  if (stamp.output !== coreBuildFingerprint(coreRoot, 'dist')) fail('compiled output does not match its build');
  return stamp;
}
