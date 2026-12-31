import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { recoverAnalysisPublication } from '../../packages/core/dist/persistence/publication.js';
import { resolveUaDir } from '../../packages/core/dist/persistence/data-directory.js';
import { withRunLock } from './run-lock.mjs';

if (process.argv.length !== 3) throw new Error('Usage: node recover-publication.mjs <projectRoot>');
const uaDir = resolveUaDir(realpathSync(process.argv[2]));
// The journal of a live run is not one of an interrupted run, so recovery takes the lock too.
if (existsSync(join(uaDir, 'publication.json'))
  && await withRunLock(process.argv[2], () => recoverAnalysisPublication(uaDir))) {
  process.stdout.write('Recovered the previous analysis baseline\n');
}
