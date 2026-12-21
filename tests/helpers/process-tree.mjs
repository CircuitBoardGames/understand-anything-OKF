import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

export function terminateProcessTree(pid) {
  if (process.platform === 'win32') {
    execFileSync(join(process.env.SystemRoot, 'System32', 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'], {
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
