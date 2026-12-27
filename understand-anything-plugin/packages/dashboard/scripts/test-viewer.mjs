import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { prepareContainerLabels, applyContainerLabels } from '../../../skills/understand/container-labels.mjs';

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const releaseDirectory = resolve(process.argv[2] ?? join(repoRoot, '.private', 'validation'));
const manifest = JSON.parse(readFileSync(new URL('../../viewer/package.json', import.meta.url), 'utf8'));
const archive = join(releaseDirectory, `${manifest.name}-${manifest.version}.tgz`);
const directory = mkdtempSync(join(tmpdir(), 'ua-packed-viewer-'));
let viewer;
let browser;

try {
  execFileSync('tar', ['-xzf', archive, '-C', directory]);
  const project = join(directory, 'project');
  const intermediate = join(project, '.ua', 'intermediate');
  mkdirSync(intermediate, { recursive: true });
  const files = ['cart', 'checkout', 'payment', 'login', 'session', 'token'].map(name => ({
    id: `file:${name}`, type: 'file', name: `${name}.ts`, filePath: `src/${name}.ts`,
    summary: `Implements ${name}.`, tags: [], complexity: 'simple',
  }));
  const nonFiles = ['document', 'document', 'document', 'config', 'config', 'service', 'service'].map((type, index) => ({
    id: `${type}:${index}`, type, name: `${type}${index}`, filePath: `${type}${index}.txt`,
    summary: 'Supporting material.', tags: [], complexity: 'simple',
  }));
  const nodes = [...files, ...nonFiles];
  const edges = [];
  for (const group of [files.slice(0, 3), files.slice(3)]) {
    for (const source of group) {
      for (const target of group) {
        if (source !== target) edges.push({ source: source.id, target: target.id, type: 'imports', direction: 'forward', weight: 1 });
      }
    }
  }
  const layer = { id: 'layer:services', name: 'Services', description: 'Project services.', nodeIds: nodes.map(node => node.id) };
  const graph = {
    version: '1.0.0',
    project: { name: 'Container labels', description: 'Viewer verification.', languages: ['typescript'], frameworks: [], analyzedAt: '2026-12-27', gitCommitHash: '' },
    nodes, edges, layers: [layer], tour: [],
  };
  const save = (name, value) => writeFileSync(join(intermediate, name), JSON.stringify(value));
  save('assembled-graph.json', graph);
  save('layers.json', graph.layers);
  const groups = prepareContainerLabels(project);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].containers.length, 2);
  save('container-labels.json', [{
    layerId: layer.id,
    labels: [
      { name: 'Checkout', description: 'Builds carts and processes payments.', nodeIds: files.slice(0, 3).map(node => node.id) },
      { name: 'Authentication', description: 'Authenticates users and manages sessions.', nodeIds: files.slice(3).map(node => node.id) },
    ],
  }]);
  graph.layers = applyContainerLabels(project);
  const graphPath = join(project, '.ua', 'knowledge-graph.json');
  writeFileSync(graphPath, JSON.stringify(graph));
  viewer = spawn(process.execPath, [join(directory, 'package', 'bin', 'viewer.mjs'), project, '--no-open', '--port', '0'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const url = await new Promise((resolveUrl, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`Viewer startup timed out: ${output}`)), 10_000);
    const onData = chunk => {
      output += chunk.toString();
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[a-f0-9]+/);
      if (match) {
        clearTimeout(timer);
        resolveUrl(match[0]);
      }
    };
    viewer.stdout.on('data', onData);
    viewer.stderr.on('data', onData);
    viewer.once('error', error => {
      clearTimeout(timer);
      reject(error);
    });
    viewer.once('exit', code => {
      clearTimeout(timer);
      reject(new Error(`Viewer exited with ${code}: ${output}`));
    });
  });
  browser = await chromium.launch({
    headless: true,
    channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const failure = Promise.withResolvers();
  page.on('pageerror', error => failure.reject(error));
  await Promise.race([failure.promise, (async () => {
    for (const legacy of [false, true]) {
      if (legacy) {
        graph.layers[0].containerLabels[0].nodeIds.push(...nonFiles.map(node => node.id));
        writeFileSync(graphPath, JSON.stringify(graph));
      }
      await page.goto(`${url}&onboard=off`);
      await page.locator('.react-flow__node[data-id="layer:services"]').click();
      const checkout = page.getByRole('button', { name: /^Checkout container,/ });
      const authentication = page.getByRole('button', { name: /^Authentication container,/ });
      await checkout.waitFor();
      await authentication.waitFor();
      assert.equal(await page.locator('.react-flow__node-container').count(), 2);
      for (const container of [checkout, authentication]) {
        const description = await container.getAttribute('title');
        assert.ok(description?.length > 0);
        assert.equal(await container.getAttribute('aria-description'), description);
      }
      assert.equal(await checkout.getAttribute('title'), 'Builds carts and processes payments.');
      await checkout.click();
      await page.locator('.react-flow__node[data-id="file:cart"]').waitFor();
      assert.equal(await checkout.getAttribute('aria-expanded'), 'true');
    }
  })()]);
  console.log(`Packed viewer passed: exact communities, legacy mixed labels, descriptions and expansion (${browser.version()}).`);
} finally {
  try {
    await browser?.close();
  } finally {
    if (viewer && viewer.exitCode === null && viewer.signalCode === null) {
      const exited = once(viewer, 'exit');
      viewer.kill();
      await exited;
    }
    rmSync(directory, { recursive: true, force: true });
  }
}
