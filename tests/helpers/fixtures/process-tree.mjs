import { spawn } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [directory, role, stdio] = process.argv.slice(2);
const server = createServer();
server.listen(0, '127.0.0.1', () => {
  writeFileSync(join(directory, `${role}.json`), JSON.stringify({ pid: process.pid, port: server.address().port }));
  appendFileSync(join(directory, `${role}.heartbeat`), '.');
  setInterval(() => appendFileSync(join(directory, `${role}.heartbeat`), '.'), 10);
  if (role === 'child') {
    spawn(process.execPath, [fileURLToPath(import.meta.url), directory, 'grandchild', stdio], { stdio }).unref();
  }
});
process.on('SIGTERM', () => {});
setTimeout(() => process.exit(1), 10_000);
