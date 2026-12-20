import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CORE_BUILD_STAMP, writeCoreBuildStamp } from '../../../scripts/lib/core-build.mjs';

const coreRoot = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
rmSync(join(coreRoot, 'dist', CORE_BUILD_STAMP), { force: true });
const result = spawnSync(process.execPath, [require.resolve('typescript/bin/tsc'), '--project', join(coreRoot, 'tsconfig.json')], {
  cwd: coreRoot,
  stdio: 'inherit',
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
writeCoreBuildStamp(coreRoot);
