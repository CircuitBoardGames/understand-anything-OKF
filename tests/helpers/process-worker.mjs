import { spawn } from 'node:child_process';
import { workerData } from 'node:worker_threads';
import { terminateProcessTree } from './process-tree.mjs';

const { port, state } = workerData;
const serializeError = error => ({ ...error, name: error.name, message: error.message, stack: error.stack });

// SIGKILL is only sent when kill() returns, and 'close' waits for the child, not for what the child started. So wait
// until the whole group is gone, or a caller that looks at once still finds a grandchild and its port.
async function groupGone(pid) {
  if (process.platform === 'win32') return;
  for (const end = Date.now() + 5000; Date.now() < end; await new Promise(done => setTimeout(done, 5))) {
    try { process.kill(-pid, 0); } catch { return; }
  }
}

function run(command, args, options) {
  const { timeout, maxBuffer = 1024 * 1024, input, encoding, ...spawnOptions } = options;
  if (!(maxBuffer > 0)) throw new RangeError('maxBuffer must be positive');
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...spawnOptions, detached: process.platform !== 'win32' });
    Atomics.store(state, 1, child.pid ?? 0);
    let failure;
    const stop = error => {
      if (failure) return;
      failure = error;
      try {
        if (child.pid) terminateProcessTree(child.pid);
      } catch (cleanupError) {
        reject(new Error(`${error.message}; process-tree cleanup failed: ${cleanupError.message}`, { cause: cleanupError }));
      }
    };
    const timer = setTimeout(() => stop(Object.assign(new Error(`${command} ETIMEDOUT: timed out after ${timeout}ms`), { code: 'ETIMEDOUT' })), timeout);
    const capture = stream => {
      if (!stream) return null;
      const chunks = [];
      let length = 0;
      stream.on('data', chunk => {
        if (failure) return;
        const remaining = maxBuffer - length;
        chunks.push(chunk.subarray(0, remaining));
        length += chunk.length;
        if (length > maxBuffer) stop(Object.assign(new Error(`${command} ENOBUFS: output exceeds ${maxBuffer} bytes`), { code: 'ENOBUFS' }));
      });
      stream.once('error', stop);
      return chunks;
    };
    const stdout = capture(child.stdout);
    const stderr = capture(child.stderr);
    child.once('error', error => { failure ??= error; });
    child.once('close', async (status, signal) => {
      clearTimeout(timer);
      if (failure && child.pid) await groupGone(child.pid);
      resolve({
        pid: child.pid, status, signal,
        stdout: stdout && Buffer.concat(stdout), stderr: stderr && Buffer.concat(stderr),
        ...(failure && { error: serializeError(failure) }),
      });
    });
    if (child.stdin) {
      child.stdin.once('error', stop);
      child.stdin.end(input, encoding === 'buffer' ? undefined : encoding);
    }
  });
}

port.on('message', async ({ command, args, options }) => {
  let response;
  try {
    response = { result: await run(command, args, options) };
  } catch (error) {
    response = { error: serializeError(error) };
  }
  port.postMessage(response);
  Atomics.store(state, 0, 1);
  Atomics.notify(state, 0);
});
