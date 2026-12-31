import { execFileSync } from 'node:child_process';
import { win32 } from 'node:path';

export function resolveTaskkillPath(environment = process.env) {
  const systemRoot = Object.entries(environment).find(([name]) => name.toUpperCase() === 'SYSTEMROOT')?.[1];
  if (typeof systemRoot !== 'string' || systemRoot.trim().length === 0) {
    throw new Error('Windows SystemRoot environment variable is required to terminate a process tree');
  }
  return win32.join(systemRoot, 'System32', 'taskkill.exe');
}

export function terminateProcessTree(pid) {
  if (process.platform === 'win32') {
    execFileSync(resolveTaskkillPath(), ['/PID', String(pid), '/T', '/F'], {
      encoding: 'utf8', windowsHide: true, timeout: 10_000, killSignal: 'SIGKILL',
    });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}
