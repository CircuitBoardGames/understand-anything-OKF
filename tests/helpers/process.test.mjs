import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { execFileSyncWithTimeout, spawnSyncWithTimeout } from './process.mjs';
import { resolveTaskkillPath, terminateProcessTree } from './process-tree.mjs';

describe('Windows process-tree command resolution', () => {
  it.each(['SystemRoot', 'SYSTEMROOT', 'systemroot', 'sYsTeMrOoT'])('resolves the system executable from %s', name => {
    expect(resolveTaskkillPath({ [name]: 'C:\\Windows' })).toBe('C:\\Windows\\System32\\taskkill.exe');
  });

  it.each([{}, { SYSTEMROOT: undefined }, { SYSTEMROOT: '' }, { SYSTEMROOT: ' ' }])('rejects a missing system directory: %j', environment => {
    expect(() => resolveTaskkillPath(environment)).toThrow('Windows SystemRoot environment variable is required');
  });
});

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

  it('preserves binary output, input, environment and working directory', () => {
    const result = spawnSyncWithTimeout(process.execPath, ['-e', 'process.stdin.pipe(process.stdout); process.stderr.write(process.cwd() + "\\n" + process.env.UA_PROCESS_TEST)'], {
      input: Buffer.from([0, 128, 255]), cwd: tmpdir(), env: { ...process.env, UA_PROCESS_TEST: 'real-child' },
    });
    expect(result.stdout).toEqual(Buffer.from([0, 128, 255]));
    expect(result.stderr.toString()).toBe(`${tmpdir()}\nreal-child`);
    expect(result.output).toEqual([null, result.stdout, result.stderr]);
  });

  it('preserves exec failure status and stderr', () => {
    expect(() => execFileSyncWithTimeout(process.execPath, ['-e', 'process.stderr.write("rejected"); process.exit(7)'], { encoding: 'utf8' }))
      .toThrow(expect.objectContaining({ status: 7, stderr: 'rejected' }));
  });

  it.each([
    { name: 'spawn', run: spawnSyncWithTimeout, stdio: 'inherit' },
    { name: 'spawn', run: spawnSyncWithTimeout, stdio: 'ignore' },
    { name: 'exec', run: execFileSyncWithTimeout, stdio: 'inherit' },
    { name: 'exec', run: execFileSyncWithTimeout, stdio: 'ignore' },
  ])('$name stops children and grandchildren with $stdio stdio before returning a timeout', async ({ run, stdio }) => {
    const directory = mkdtempSync(join(tmpdir(), 'ua-process-tree-'));
    let child;
    let stopped = false;
    try {
      expect(() => run(process.execPath, [fileURLToPath(new URL('./fixtures/process-tree.mjs', import.meta.url)), directory, 'child', stdio], { timeout: 1500 }))
        .toThrow(expect.objectContaining({ code: 'ETIMEDOUT' }));
      child = JSON.parse(readFileSync(join(directory, 'child.json'), 'utf8'));
      const grandchild = JSON.parse(readFileSync(join(directory, 'grandchild.json'), 'utf8'));
      expect(grandchild.pid).not.toBe(child.pid);
      for (const { port } of [child, grandchild]) {
        await new Promise((resolve, reject) => {
          const server = createServer();
          server.once('error', reject);
          server.listen(port, '127.0.0.1', () => server.close(resolve));
        });
      }
      const heartbeat = role => readFileSync(join(directory, `${role}.heartbeat`), 'utf8');
      const before = [heartbeat('child'), heartbeat('grandchild')];
      await setTimeout(100);
      expect([heartbeat('child'), heartbeat('grandchild')]).toEqual(before);
      stopped = true;
    } finally {
      if (!stopped && child) terminateProcessTree(child.pid);
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
