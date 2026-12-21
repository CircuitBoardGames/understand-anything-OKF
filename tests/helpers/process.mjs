import { execFileSync, spawnSync } from 'node:child_process';

const processTimeout = 30_000;

export function spawnSyncWithTimeout(command, args, options = {}) {
  const timeout = options.timeout ?? processTimeout;
  const result = spawnSync(command, args, { ...options, timeout, killSignal: 'SIGKILL' });
  if (result.error?.code === 'ETIMEDOUT') {
    throw new Error(`${command} ${args.join(' ')} timed out after ${timeout}ms\n${result.stdout ?? ''}\n${result.stderr ?? ''}`, { cause: result.error });
  }
  if (result.error) throw result.error;
  if (result.signal) throw new Error(`${command} ${args.join(' ')} terminated by ${result.signal}`);
  return result;
}

export function findPython() {
  for (const command of ['python3', 'python', 'py']) {
    const result = spawnSync(command, ['--version'], { encoding: 'utf8', timeout: processTimeout, killSignal: 'SIGKILL' });
    if (result.error?.code === 'ENOENT') continue;
    if (result.error) throw result.error;
    if (result.signal) throw new Error(`${command} terminated by ${result.signal}`);
    if (result.status === 0 && /^Python 3\./.test(result.stdout || result.stderr)) return command;
  }
  throw new Error('Python 3 is required for analysis integration tests');
}

export function execFileSyncWithTimeout(command, args, options = {}) {
  return execFileSync(command, args, { ...options, timeout: options.timeout ?? processTimeout, killSignal: 'SIGKILL' });
}
