import { createHash, randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const artifactNames = [
  'knowledge-graph.json', 'domain-graph.json', 'domain-graph.generated.json',
  'domain-curated.json', 'meta.json', 'fingerprints.json', 'config.json',
  'code-lessons.json', 'merge-report.json', '.understandignore',
  'intermediate/scan-result.json',
];

export function resolveProjectContext(projectRoot) {
  const sourceRoot = realpathSync(resolve(projectRoot));
  const result = spawnSync('git', [
    '-C', sourceRoot, 'rev-parse', '--path-format=absolute',
    '--git-dir', '--git-common-dir', '--show-toplevel',
  ], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (result.status === 128 && /not a git repository/.test(result.stderr)) {
      return { sourceRoot, linkedWorktree: false };
    }
    throw new Error(`Cannot resolve Git context for ${sourceRoot}: ${result.stderr.trim()}`);
  }
  const [gitDirectory, commonDirectory, checkoutRoot] = result.stdout.trim().split(/\r?\n/);
  if (!gitDirectory || !commonDirectory || !checkoutRoot) throw new Error('Incomplete Git directory metadata');
  const gitRoot = realpathSync(gitDirectory);
  const commonRoot = realpathSync(commonDirectory);
  return {
    sourceRoot,
    checkoutRoot: realpathSync(checkoutRoot),
    gitDirectory: gitRoot,
    commonDirectory: commonRoot,
    linkedWorktree: gitRoot !== commonRoot,
  };
}

function assertPublished(directory) {
  for (const name of ['publication.json', '.domain-curation-transaction']) {
    if (lstatSync(join(directory, name), { throwIfNoEntry: false })) {
      throw new Error(`Cannot preserve an incomplete publication: ${name}`);
    }
  }
}

function fileIdentity(status) {
  return [status.dev, status.ino, status.size, status.mtimeNs, status.ctimeNs].join(':');
}

export function preserveWorktreeArtifacts(projectRoot) {
  const context = resolveProjectContext(projectRoot);
  if (!context.linkedWorktree) return { ...context, archive: null };
  const dataDirectory = join(context.sourceRoot,
    existsSync(join(context.sourceRoot, '.understand-anything')) ? '.understand-anything' : '.ua');
  assertPublished(dataDirectory);
  const artifacts = [];
  for (const name of artifactNames) {
    const path = join(dataDirectory, name);
    const status = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (!status) continue;
    if (!status.isFile()) throw new Error(`Artifact must be a regular file: ${path}`);
    artifacts.push({ name, path, identity: fileIdentity(status), content: readFileSync(path) });
  }
  if (!artifacts.some(artifact => ['knowledge-graph.json', 'domain-graph.json'].includes(artifact.name))) {
    throw new Error(`No published graph to preserve at ${dataDirectory}`);
  }
  const sourceHead = execFileSync('git', ['-C', context.sourceRoot, 'rev-parse', '--verify', 'HEAD'],
    { encoding: 'utf8' }).trim();
  assertPublished(dataDirectory);
  for (const artifact of artifacts) {
    const current = lstatSync(artifact.path, { bigint: true });
    if (!current.isFile() || fileIdentity(current) !== artifact.identity) {
      throw new Error(`Artifact changed while preserving worktree: ${artifact.name}`);
    }
  }
  const sourceKey = createHash('sha256').update(context.sourceRoot).digest('hex');
  const archiveRoot = join(context.commonDirectory, 'understand-anything', 'worktree-archives', sourceKey);
  const snapshotId = `${Date.now()}-${randomUUID()}`;
  const pending = join(archiveRoot, `.pending-${snapshotId}`);
  const archive = join(archiveRoot, snapshotId);
  mkdirSync(pending, { recursive: true });
  for (const artifact of artifacts) {
    const destination = join(pending, artifact.name);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, artifact.content, { flag: 'wx', flush: true });
  }
  const manifest = {
    version: 1, sourceRoot: context.sourceRoot, checkoutRoot: context.checkoutRoot,
    sourceHead, archivedAt: new Date().toISOString(), files: artifacts.map(artifact => artifact.name),
  };
  writeFileSync(join(pending, 'archive.json'), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx', flush: true });
  renameSync(pending, archive);
  return { ...context, archive, sourceHead, files: manifest.files };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw new Error('Usage: node preserve-worktree-artifacts.mjs <projectRoot>');
  console.log(JSON.stringify(preserveWorktreeArtifacts(process.argv[2]), null, 2));
}
