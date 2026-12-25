/**
 * One prepare or finalize at a time in a checkout.
 *
 * Both read and write intermediate/, and finalize saves the graph, the
 * fingerprints and meta.json one after the other. Two at once can leave those
 * three at different commits.
 *
 * The lock is a file that is removed when the process exits. A killed process
 * leaves it behind, so a lock counts as abandoned when its process is gone, or
 * when it is older than MAX_AGE_MS. The age covers what the pid cannot tell: a
 * pid that another process has now, or one of another container or host.
 */

import { mkdirSync, readFileSync, readlinkSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';

// Far above the time one prepare or finalize takes. They run no LLM phase.
const MAX_AGE_MS = 10 * 60_000;

/** Where a pid has a meaning: the host and, on Linux, the pid namespace. */
export function pidSpace() {
  try {
    return `${hostname()} ${readlinkSync('/proc/self/ns/pid')}`;
  } catch {
    return hostname();
  }
}

function isAbandoned(lockPath) {
  // Either way: after a clock jump the lock can have a time in the future.
  if (Math.abs(Date.now() - statSync(lockPath).mtimeMs) > MAX_AGE_MS) return true;
  let holder;
  try {
    holder = JSON.parse(readFileSync(lockPath, 'utf-8'));
  } catch {
    return false; // Created, but not filled in yet.
  }
  if (holder?.pidSpace !== pidSpace()) return false;
  try {
    process.kill(holder.pid, 0);
    return false;
  } catch (error) {
    return error.code === 'ESRCH';
  }
}

/** Takes the lock until this process exits, or throws when another run has it. */
export function acquireRunLock(intermediateDir) {
  mkdirSync(intermediateDir, { recursive: true });
  const lockPath = join(intermediateDir, 'run.lock');
  const own = JSON.stringify({
    pid: process.pid,
    pidSpace: pidSpace(),
    startedAt: new Date().toISOString(),
  });
  const create = () => writeFileSync(lockPath, own, { encoding: 'utf-8', flag: 'wx' });
  try {
    try {
      create();
    } catch (error) {
      if (error.code !== 'EEXIST' || !isAbandoned(lockPath)) throw error;
      process.stderr.write(`Taking over the lock of an interrupted run: ${lockPath}\n`);
      // Two runs that find the same abandoned lock within this instant could both
      // pass; every later run sees the new lock.
      unlinkSync(lockPath);
      create();
    }
  } catch (error) {
    // ENOENT: the other run removed its lock between two of the calls above.
    if (error.code !== 'EEXIST' && error.code !== 'ENOENT') throw error;
    throw new Error(
      `Another incremental update is running in this checkout (${lockPath}); nothing was changed. ` +
      `Run this again when it has ended. The lock of an interrupted run expires after ` +
      `${MAX_AGE_MS / 60_000} minutes.`,
    );
  }
  process.once('exit', () => {
    try {
      // A run that outlived MAX_AGE_MS may have lost the lock to another one.
      if (readFileSync(lockPath, 'utf-8') === own) unlinkSync(lockPath);
    } catch {
      // Already gone; nothing to release.
    }
  });
}
