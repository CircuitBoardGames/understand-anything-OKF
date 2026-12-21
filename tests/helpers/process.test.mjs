import { describe, expect, it } from 'vitest';
import { execFileSyncWithTimeout, spawnSyncWithTimeout } from './process.mjs';

describe('bounded integration subprocesses', () => {
  it('returns real output and the exit status of a successful child', () => {
    const result = spawnSyncWithTimeout(process.execPath, ['-e', 'process.stdout.write("completed")'], { encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('completed');
    expect(result.error).toBeUndefined();
  });

  it('preserves application failures for contract assertions', () => {
    const result = spawnSyncWithTimeout(process.execPath, ['-e', 'process.stderr.write("invalid input"); process.exit(7)'], { encoding: 'utf8' });
    expect(result.status).toBe(7);
    expect(result.stderr).toBe('invalid input');
  });

  it('throws on a missing executable instead of accepting a null exit status', () => {
    expect(() => spawnSyncWithTimeout('ua-nonexistent-integration-executable', [], { encoding: 'utf8' }))
      .toThrow(/ENOENT/);
  });

  it('throws on output capture failures', () => {
    expect(() => spawnSyncWithTimeout(process.execPath, ['-e', 'process.stdout.write("x".repeat(65536))'], { maxBuffer: 1024 }))
      .toThrow(/ENOBUFS/);
  });

  it('throws when a child times out instead of returning a failing application status', () => {
    expect(() => spawnSyncWithTimeout(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { timeout: 100 }))
      .toThrow('timed out after 100ms');
  });

  it('bounds execFileSync children and preserves successful output', () => {
    expect(execFileSyncWithTimeout(process.execPath, ['-e', 'process.stdout.write("completed")'], { encoding: 'utf8' })).toBe('completed');
    expect(() => execFileSyncWithTimeout(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { timeout: 100 }))
      .toThrow(/ETIMEDOUT/);
  });
});
