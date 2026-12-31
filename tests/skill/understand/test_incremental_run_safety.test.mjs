// This fork's guards around prepare and finalize: one run at a time in a checkout (run-lock.mjs),
// and nothing taken from a graph or fingerprints of another commit than the plan's base.
import { describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  closeSync, constants, existsSync, openSync, readFileSync, unlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { spawnSyncWithTimeout as spawnSync } from '../../helpers/process.mjs';
import { stageAnalysisPublication } from '../../../understand-anything-plugin/packages/core/dist/persistence/publication.js';
import { pidSpace } from '../../../understand-anything-plugin/skills/understand/run-lock.mjs';
import {
  commit, finalizeScript, git, prepare, prepareScript, run, setupRepository, skillDir, writeProjectFile,
} from './incremental-scenarios.mjs';

describe('a graph or fingerprints of another commit than meta.json', () => {
  const source = (name, value) => `export function ${name}() { return ${value}; }\n`;

  function finalizeWith(root, analyzedPaths, summary) {
    const intermediate = join(root, '.ua', 'intermediate');
    const retained = JSON.parse(readFileSync(join(intermediate, 'batch-existing.json'), 'utf-8'));
    const analyzed = analyzedPaths.map(filePath => ({
      id: `file:${filePath}`,
      type: 'file',
      name: filePath.split('/').at(-1),
      filePath,
      summary,
      tags: ['fixture'],
      complexity: 'simple',
    }));
    writeFileSync(
      join(intermediate, 'assembled-graph.json'),
      JSON.stringify({ nodes: [...retained.nodes, ...analyzed], edges: retained.edges }),
      'utf-8',
    );
    run(process.execPath, [finalizeScript, root], root);
  }

  // A finalize that ends removes the base graph that prepare preserved; an interrupted one does not.
  function snapshotKeeper(root) {
    const path = join(root, '.ua', 'intermediate', 'incremental-baseline.json');
    return finalize => {
      const snapshot = readFileSync(path, 'utf-8');
      finalize();
      writeFileSync(path, snapshot, 'utf-8');
    };
  }

  // The publication journal undoes a killed finalize. This leaves what it cannot see, such as
  // files restored from git: the graph (and, by default, the fingerprints) of the new commit
  // beside files still at the base.
  async function setupInterruptedRun(unsaved = ['meta.json']) {
    const { root, baseCommit } = await setupRepository(Object.fromEntries(
      ['a', 'b', 'c', 'd', 'e', 'f'].map(name => [`src/${name}.ts`, source(name, 1)]),
    ));
    const before = unsaved.map(name => readFileSync(join(root, '.ua', name), 'utf-8'));
    writeProjectFile(root, 'src/a.ts', source('changedA', 1));
    commit(root, 'change a');
    expect((await prepare(root, baseCommit)).plan.filesToReanalyze).toEqual(['src/a.ts']);
    snapshotKeeper(root)(() => finalizeWith(root, ['src/a.ts'], 'interrupted'));
    unsaved.forEach((name, i) => writeFileSync(join(root, '.ua', name), before[i], 'utf-8'));
    return { root, baseCommit };
  }

  it('reanalyzes the interrupted files together with the next commit', async () => {
    const { root, baseCommit } = await setupInterruptedRun();
    writeProjectFile(root, 'src/b.ts', source('changedB', 1));
    commit(root, 'change b');

    // The graph prepare works from is the preserved base graph, which does not
    // have the new src/a.ts, so skipping it here would lose it for good.
    expect((await prepare(root, baseCommit)).plan.filesToReanalyze).toEqual(['src/a.ts', 'src/b.ts']);
  });

  it('does not carry fingerprints of the abandoned commit into the next baseline', async () => {
    const { root, baseCommit } = await setupInterruptedRun();
    git(root, ['reset', '--hard', baseCommit]);
    writeProjectFile(root, 'src/b.ts', source('changedB', 1));
    const replacement = commit(root, 'change b instead');
    expect((await prepare(root, baseCommit)).plan.filesToReanalyze).toEqual(['src/b.ts']);
    finalizeWith(root, ['src/b.ts'], 'replacement');

    writeProjectFile(root, 'src/a.ts', source('changedA', 1));
    commit(root, 'change a again');
    expect((await prepare(root, replacement)).plan.filesToReanalyze).toEqual(['src/a.ts']);
  });

  it('keeps the fingerprints of unchanged files when the same HEAD is finalized again', async () => {
    const { root, baseCommit } = await setupInterruptedRun();
    expect((await prepare(root, baseCommit)).plan.filesToReanalyze).toEqual(['src/a.ts']);
    finalizeWith(root, ['src/a.ts'], 'retried');

    const { files } = JSON.parse(readFileSync(join(root, '.ua', 'fingerprints.json'), 'utf-8'));
    expect(Object.keys(files).filter(path => path.startsWith('src/'))).toHaveLength(6);
  });

  it('keeps the base layers and tour, not those of an abandoned deletion', async () => {
    const { root, baseCommit } = await setupRepository({
      'src/a.ts': source('a', 1), 'src/b.ts': source('b', 1), 'src/c.ts': source('c', 1),
    });
    const names = ['fingerprints.json', 'meta.json'];
    const before = names.map(name => readFileSync(join(root, '.ua', name), 'utf-8'));
    git(root, ['rm', '-q', 'src/a.ts']);
    commit(root, 'delete a');
    await prepare(root, baseCommit);
    snapshotKeeper(root)(() => finalizeWith(root, [], 'abandoned'));
    names.forEach((name, i) => writeFileSync(join(root, '.ua', name), before[i], 'utf-8'));

    git(root, ['reset', '--hard', baseCommit]);
    writeProjectFile(root, 'src/b.ts', source('changedB', 1));
    commit(root, 'change b instead');
    expect((await prepare(root, baseCommit)).plan.action).toBe('PARTIAL_UPDATE');
    finalizeWith(root, ['src/b.ts'], 'replacement');

    const graph = JSON.parse(readFileSync(join(root, '.ua', 'knowledge-graph.json'), 'utf-8'));
    expect(graph.tour[0].nodeIds).toContain('file:src/a.ts');
    expect(graph.layers.find(layer => layer.id === 'layer:source').nodeIds).toContain('file:src/a.ts');
  });

  it('does not publish the abandoned graph when the next commit needs no analysis', async () => {
    const { root, baseCommit } = await setupInterruptedRun(['fingerprints.json', 'meta.json']);
    git(root, ['reset', '--hard', baseCommit]);
    writeProjectFile(root, 'package-lock.json', '{"b":2}\n');
    const replacement = commit(root, 'change an ignored file, b');
    expect((await prepare(root, baseCommit)).plan.action).toBe('SKIP');
    run(process.execPath, [finalizeScript, root], root);

    const graph = JSON.parse(readFileSync(join(root, '.ua', 'knowledge-graph.json'), 'utf-8'));
    expect(graph.project.gitCommitHash).toBe(replacement);
    expect(graph.nodes.find(node => node.id === 'file:src/a.ts').summary).toBe('src/a.ts');
  });

  it('puts the base graph back when the next commit holds generated files only', async () => {
    const { root, baseCommit } = await setupInterruptedRun(['fingerprints.json', 'meta.json']);
    git(root, ['reset', '--hard', baseCommit]);
    writeProjectFile(root, '.ua/tracked-generated.json', '{}\n');
    commit(root, 'generated output', { forcePaths: ['.ua/tracked-generated.json'] });
    const { plan } = await prepare(root, baseCommit);
    expect(plan.action).toBe('SKIP');
    expect(plan.generatedArtifactFiles).toEqual(['.ua/tracked-generated.json']);
    run(process.execPath, [finalizeScript, root], root);

    const read = name => JSON.parse(readFileSync(join(root, '.ua', name), 'utf-8'));
    const graph = read('knowledge-graph.json');
    expect(graph.nodes.find(node => node.id === 'file:src/a.ts').summary).toBe('src/a.ts');
    expect(graph.project.gitCommitHash).toBe(baseCommit);
    expect(read('meta.json').gitCommitHash).toBe(baseCommit);
  });

  it('keeps a full graph of HEAD whose run stopped before meta.json', async () => {
    const { root, baseCommit } = await setupRepository({ 'src/a.ts': source('a', 1) });
    writeProjectFile(root, '.ua/tracked-generated.json', '{}\n');
    const head = commit(root, 'generated output', { forcePaths: ['.ua/tracked-generated.json'] });
    expect((await prepare(root, baseCommit)).plan.action).toBe('SKIP'); // preserves the base graph
    const graphPath = join(root, '.ua', 'knowledge-graph.json');
    const full = JSON.parse(readFileSync(graphPath, 'utf-8'));
    full.project.gitCommitHash = head;
    full.nodes[0].summary = 'of the full run';
    writeFileSync(graphPath, JSON.stringify(full), 'utf-8');

    expect((await prepare(root, baseCommit)).plan.action).toBe('SKIP');
    run(process.execPath, [finalizeScript, root], root);
    expect(JSON.parse(readFileSync(graphPath, 'utf-8'))).toEqual(full);
  });

  it('does not retry the pending files of an abandoned graph', async () => {
    const { root, baseCommit } = await setupInterruptedRun(['fingerprints.json', 'meta.json']);
    git(root, ['reset', '--hard', baseCommit]);
    const graphPath = join(root, '.ua', 'knowledge-graph.json');
    const graph = JSON.parse(readFileSync(graphPath, 'utf-8'));
    const pending = 'src/c.ts';
    graph.analysis = {
      version: 1,
      runId: randomUUID(),
      status: 'partial',
      expectedFiles: graph.nodes.map(node => node.filePath),
      completedFiles: graph.nodes.map(node => node.filePath).filter(path => path !== pending),
      failures: [{ stage: 'file-analysis', filePath: pending, message: 'of the abandoned run' }],
      recovery: [{ filePath: pending, sourceCommit: graph.project.gitCommitHash, nodes: [], edges: [], dependentFiles: [] }],
    };
    writeFileSync(graphPath, JSON.stringify(graph), 'utf-8');
    writeProjectFile(root, 'package-lock.json', '{"b":2}\n');
    commit(root, 'change an ignored file');
    const { plan } = await prepare(root, baseCommit);
    expect(plan.action).toBe('SKIP');
    expect(plan.filesToReanalyze).toEqual([]);
  });

  it('stops when the preserved base graph is lost and the saved graph is of another commit', async () => {
    const { root, baseCommit } = await setupInterruptedRun(['fingerprints.json', 'meta.json']);
    git(root, ['reset', '--hard', baseCommit]);
    writeProjectFile(root, 'package-lock.json', '{"b":2}\n');
    commit(root, 'change an ignored file, b');
    expect((await prepare(root, baseCommit)).plan.action).toBe('SKIP');
    unlinkSync(join(root, '.ua', 'intermediate', 'incremental-baseline.json'));
    const saved = () => ['knowledge-graph.json', 'fingerprints.json', 'meta.json']
      .map(name => readFileSync(join(root, '.ua', name), 'utf-8'));
    const before = saved();

    const result = spawnSync(process.execPath, [finalizeScript, root], { encoding: 'utf-8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('incremental-baseline.json');
    expect(saved()).toEqual(before);
  });
});

describe('two updates on one checkout', () => {
  const source = (name, value) => `export function ${name}() { return ${value}; }\n`;

  // Every commit here is outside the inventory, so an update is a prepare and a finalize.
  async function setupPlannedUpdate() {
    const { root, baseCommit } = await setupRepository(Object.fromEntries(
      ['a', 'b', 'c', 'd'].map(name => [`src/${name}.ts`, source(name, 1)]),
    ));
    writeProjectFile(root, 'package-lock.json', '{"a":2}\n');
    commit(root, 'change an ignored file, a');
    expect((await prepare(root, baseCommit)).plan.action).toBe('SKIP');
    return {
      root,
      baseCommit,
      lockPath: join(root, '.ua', 'intermediate', 'run.lock'),
      commitOf: name => {
        const json = JSON.parse(readFileSync(join(root, '.ua', name), 'utf-8'));
        return (json.project ?? json).gitCommitHash;
      },
    };
  }

  const attempt = (script, ...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf-8' });

  // Holds a finalize while it has the lock and has published nothing yet: it reads
  // the fingerprints there, and a FIFO in their place makes that read wait.
  async function startHeldFinalize(root) {
    const path = join(root, '.ua', 'fingerprints.json');
    const content = readFileSync(path, 'utf-8');
    unlinkSync(path);
    run('mkfifo', [path], root);
    const child = spawn(process.execPath, [finalizeScript, root], { stdio: 'ignore' });
    const exited = new Promise(done => child.on('exit', done));
    let fd;
    while (fd === undefined) {
      try {
        // Without a reader on the FIFO this open fails with ENXIO.
        fd = openSync(path, constants.O_WRONLY | constants.O_NONBLOCK);
      } catch (error) {
        if (error.code !== 'ENXIO') throw error;
        if (child.exitCode !== null) throw new Error('finalize ended before it read the fingerprints');
        await new Promise(done => setTimeout(done, 10));
      }
    }
    unlinkSync(path);
    writeFileSync(path, content, 'utf-8');
    return {
      child,
      exited,
      release() {
        writeFileSync(fd, content, 'utf-8');
        closeSync(fd);
        return exited;
      },
      close: () => closeSync(fd),
    };
  }

  it.skipIf(process.platform === 'win32')('keeps graph and meta on one commit when a second update starts inside a finalize', async () => {
    const { root, baseCommit, lockPath, commitOf } = await setupPlannedUpdate();
    const first = await startHeldFinalize(root);
    const second = [attempt(prepareScript, root, baseCommit), attempt(finalizeScript, root)];
    expect(await first.release()).toBe(0);

    expect(commitOf('knowledge-graph.json')).toBe(commitOf('meta.json'));
    for (const result of second) {
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Another incremental update');
    }

    // The refused update goes through once the first one has ended.
    expect(existsSync(lockPath)).toBe(false);
    writeProjectFile(root, 'package-lock.json', '{"b":2}\n');
    commit(root, 'change an ignored file, b');
    await prepare(root, commitOf('meta.json'));
    run(process.execPath, [finalizeScript, root], root);
    expect(commitOf('meta.json')).toBe(git(root, ['rev-parse', 'HEAD']));
  });

  it.skipIf(process.platform === 'win32')('takes over the lock of a killed finalize', async () => {
    const { root, baseCommit, lockPath, commitOf } = await setupPlannedUpdate();
    const killed = await startHeldFinalize(root);
    killed.child.kill('SIGKILL');
    await killed.exited;
    killed.close();
    expect(existsSync(lockPath)).toBe(true);

    await prepare(root, baseCommit);
    run(process.execPath, [finalizeScript, root], root);
    expect(commitOf('meta.json')).toBe(git(root, ['rev-parse', 'HEAD']));
    expect(existsSync(lockPath)).toBe(false);
  });

  it.skipIf(process.platform === 'win32')('leaves a lock that another run has taken over', async () => {
    const { root, lockPath } = await setupPlannedUpdate();
    const outlived = await startHeldFinalize(root);
    writeFileSync(lockPath, 'of the next run', 'utf-8');
    expect(await outlived.release()).toBe(0);
    expect(readFileSync(lockPath, 'utf-8')).toBe('of the next run');
  });

  // No process here has this pid, which says nothing about another namespace.
  const endedPid = spawnSync(process.execPath, ['--version']).pid;

  it.each([
    ['whose pid another process has now', { pid: process.pid }],
    ['of another pid namespace or host', { pid: endedPid, pidSpace: 'elsewhere' }],
    ['that was never filled in', null],
    ['whose time a clock jump left in the future', { pid: process.pid }, 11],
  ])('refuses for a recent lock %s, and takes one far off over', async (_name, holder, minutes = -11) => {
    const { root, lockPath, commitOf } = await setupPlannedUpdate();
    // The pid space of this process is the one the scripts write.
    writeFileSync(lockPath, holder ? JSON.stringify({ pidSpace: pidSpace(), ...holder }) : '', 'utf-8');
    const refused = attempt(finalizeScript, root);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('Another incremental update');
    expect(existsSync(lockPath)).toBe(true);

    const farOff = new Date(Date.now() + minutes * 60_000);
    utimesSync(lockPath, farOff, farOff);
    run(process.execPath, [finalizeScript, root], root);
    expect(commitOf('meta.json')).toBe(git(root, ['rev-parse', 'HEAD']));
  });

  // A second run took the journal of a live publication for one of a killed run, and rolled it back.
  it.each([
    ['recover-publication.mjs'],
    ['finalize-full.mjs'],
    ['finalize-review.mjs'],
  ])('%s leaves the journal of a live publication alone', async script => {
    const { root, lockPath } = await setupPlannedUpdate();
    const ua = join(root, '.ua');
    const journalPath = join(ua, 'publication.json');
    const read = name => JSON.parse(readFileSync(join(ua, name), 'utf-8'));
    stageAnalysisPublication(ua, Object.fromEntries(
      ['knowledge-graph.json', 'fingerprints.json', 'meta.json'].map(name => [name, read(name)]),
    ));
    writeFileSync(lockPath, JSON.stringify({ pidSpace: pidSpace(), pid: process.pid }), 'utf-8');
    const refused = attempt(join(skillDir, script), root);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('Another incremental update');
    expect(existsSync(journalPath)).toBe(true);

    unlinkSync(lockPath);
    attempt(join(skillDir, script), root);
    expect(existsSync(journalPath)).toBe(false);
    expect(existsSync(lockPath)).toBe(false);
  });
});
