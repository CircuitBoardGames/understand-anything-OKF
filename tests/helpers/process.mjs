import { execFileSync, spawnSync } from 'node:child_process';

const processTimeout = 30_000;

export function spawnSyncWithTimeout(command, args, options = {}) {
  const timeout = options.timeout ?? processTimeout;
  const result = spawnSync(command, args, { ...options, timeout, killSignal: 'SIGKILL' });
  if (result.error?.code === 'ETIMEDOUT') {
    throw new Error(`${command} ${args.join(' ')} timed out after ${timeout}ms\n${result.stdout ?? ''}\n${result.stderr ?? ''}`, { cause: result.error });
  }
  if (result.signal) throw new Error(`${command} ${args.join(' ')} terminated by ${result.signal}`);
  return result;
}

export function execFileSyncWithTimeout(command, args, options = {}) {
  return execFileSync(command, args, { ...options, timeout: options.timeout ?? processTimeout, killSignal: 'SIGKILL' });
}
