import { MessageChannel, receiveMessageOnPort, Worker } from 'node:worker_threads';
import { afterAll } from 'vitest';
import { terminateProcessTree } from './process-tree.mjs';

const processTimeout = 30_000;
let supervisor;

afterAll(async () => {
  if (!supervisor) return;
  supervisor.port.close();
  await supervisor.worker.terminate();
  supervisor = undefined;
});

function runSupervised(command, args, options) {
  if (!supervisor) {
    const { port1, port2 } = new MessageChannel();
    const state = new Int32Array(new SharedArrayBuffer(8));
    const worker = new Worker(new URL('./process-worker.mjs', import.meta.url), {
      workerData: { port: port2, state }, transferList: [port2], execArgv: [],
    });
    worker.unref();
    port1.unref();
    supervisor = { worker, port: port1, state };
  }
  const { port, state } = supervisor;
  Atomics.store(state, 0, 0);
  Atomics.store(state, 1, 0);
  port.postMessage({ command, args, options: { cwd: process.cwd(), env: { ...process.env }, ...options } });
  if (Atomics.wait(state, 0, 0, options.timeout + 20_000) === 'timed-out') {
    const pid = Atomics.load(state, 1);
    if (pid > 0) terminateProcessTree(pid);
    throw new Error(`Process supervisor did not finish ${command} within its deadline`);
  }
  const { result, error } = receiveMessageOnPort(port).message;
  if (error) throw Object.assign(new Error(error.message), error);
  for (const stream of ['stdout', 'stderr']) {
    if (result[stream] === null) continue;
    const buffer = Buffer.from(result[stream]);
    result[stream] = options.encoding && options.encoding !== 'buffer' ? buffer.toString(options.encoding) : buffer;
  }
  result.output = [null, result.stdout, result.stderr];
  return result;
}

export function spawnSyncWithTimeout(command, args, options = {}) {
  const timeout = options.timeout ?? processTimeout;
  if (!Number.isInteger(timeout) || timeout <= 0) throw new RangeError('timeout must be a positive integer');
  const result = runSupervised(command, args, { ...options, timeout });
  if (result.error) {
    throw Object.assign(new Error(result.error.message), result, result.error, {
      message: `${result.error.message}\n${result.stdout ?? ''}\n${result.stderr ?? ''}`,
    });
  }
  if (result.signal) throw new Error(`${command} ${args.join(' ')} terminated by ${result.signal}`);
  return result;
}

export function findPython() {
  for (const command of ['python3', 'python', 'py']) {
    let result;
    try {
      result = spawnSyncWithTimeout(command, ['--version'], { encoding: 'utf8' });
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    if (result.status === 0 && /^Python 3\./.test(result.stdout || result.stderr)) return command;
  }
  throw new Error('Python 3 is required for analysis integration tests');
}

export function execFileSyncWithTimeout(command, args, options = {}) {
  const result = spawnSyncWithTimeout(command, args, options);
  if (result.status !== 0) {
    throw Object.assign(new Error(`Command failed: ${command} ${args.join(' ')}\n${result.stderr ?? ''}`), result);
  }
  return result.stdout;
}
