import { afterEach, describe, expect, it } from 'vitest';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';

const skillDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../understand-anything-plugin/skills/understand-publish');
const cleanups = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** Publishes a project with this origin to a local server and returns the upload as text and as JSON. */
async function publish(origin) {
  const root = mkdtempSync(join(tmpdir(), 'ua-publish-'));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, '.ua'));
  writeFileSync(join(root, '.ua', 'knowledge-graph.json'), '{"project":{"name":"fixture"},"nodes":[],"edges":[]}');
  execFileSync('git', ['init', '-q', root]);
  execFileSync('git', ['-C', root, 'remote', 'add', 'origin', origin]);
  let upload;
  const server = createServer((request, response) => {
    const chunks = [];
    request.on('data', chunk => chunks.push(chunk)).on('end', () => {
      response.setHeader('content-type', 'application/json');
      if (request.method === 'PUT') {
        upload = gunzipSync(Buffer.concat(chunks)).toString('utf-8');
        response.end(JSON.stringify({ project: { name: 'fixture', visibility: 'private', nodes: 0, url: 'u', manageUrl: 'm' } }));
      } else {
        response.end(JSON.stringify({ login: 'me', workspaces: [{ slug: 'me', name: 'me', kind: 'personal', plan: 'pro', role: 'owner' }] }));
      }
    });
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  cleanups.push(() => new Promise(done => server.close(done)));
  await promisify(execFile)(process.execPath, [join(skillDir, 'publish.mjs'), root], {
    env: { ...process.env, HOME: root, USERPROFILE: root, UA_CLOUD_URL: `http://127.0.0.1:${server.address().port}`, UA_CLOUD_TOKEN: 't' },
  });
  return { text: upload, repoUrl: JSON.parse(upload).repoUrl };
}

describe('understand-publish', () => {
  it.each([
    ['https://user:SECRET@example.com:8443/a/b.git', 'https://example.com:8443/a/b.git'],
    ['https://SECRET@example.com/a/b.git', 'https://example.com/a/b.git'],
    ['https://user:SEC@RET@example.com/a/b.git', 'https://example.com/a/b.git'],
    ['https://example.com/a/b.git?access_token=SECRET#SECRET', 'https://example.com/a/b.git'],
    ['ssh://git:SECRET@example.com:22/a/b.git', 'ssh://example.com:22/a/b.git'],
    ['SECRET@example.com:a/b.git', 'example.com:a/b.git'],
    ['https://user:SEC/RET@example.com/a/b.git', null],
    ['https://SEC/RET@example.com/a/b.git', null],
    ['https://SEC#RET@example.com/a/b.git', null],
    ['https://CORP\\bob:SECRET@example.com/a/b.git', null],
    ['hg::https://user:SECRET@example.com/a', null],
    ['git@example.com:a/b.git', 'git@example.com:a/b.git'],
    ['https://example.com/a/b.git', 'https://example.com/a/b.git'],
  ])('uploads the origin %s without its credentials', async (origin, expected) => {
    const { text, repoUrl } = await publish(origin);
    expect(repoUrl).toBe(expected);
    expect(text).not.toMatch(/SEC|RET/);
  });

  it('is started by a user only', () => {
    const [, frontmatter] = readFileSync(join(skillDir, 'SKILL.md'), 'utf-8').split(/^---$/m);
    expect(frontmatter).toMatch(/^disable-model-invocation: true$/m);
  });
});
