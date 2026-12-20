import { readFileSync } from 'node:fs';
import { isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { camelize, singularize } from 'inflection';

function nearest(path, entries) {
  let directory = posix.dirname(path);
  while (directory !== '.') {
    if (entries.has(directory)) return directory;
    directory = posix.dirname(directory);
  }
  return entries.has('') ? '' : undefined;
}

function constantName(path, inflections, acronyms, project) {
  return path.split('/').map(segment => inflections.get(`${project}\0${segment}`)
    ?? segment.split('_').map(word => acronyms.get(`${project}\0${word.toLowerCase()}`) ?? camelize(word)).join('')).join('::');
}

export async function buildRubyContext(projectRoot, files, runtime) {
  const rubyFiles = files.filter(file => file.language === 'ruby' && file.fileCategory === 'code');
  const rubyAnalyses = new Map();
  const rubyConstantIndex = new Map();
  const rubyProjects = new Map();
  const rubyInflections = new Map();
  const rubyAcronyms = new Map();
  const projectRoots = new Set(['']);
  const roots = new Map();
  for (const file of rubyFiles) {
    if (file.path === 'config/application.rb') continue;
    if (file.path.endsWith('/config/application.rb')) projectRoots.add(file.path.slice(0, -'/config/application.rb'.length));
  }
  await runtime.prepare(rubyFiles);
  for (const file of rubyFiles) {
    const project = nearest(file.path, projectRoots) ?? '';
    rubyProjects.set(file.path, project);
    const content = readFileSync(join(projectRoot, file.path), 'utf8');
    const { analysis } = await runtime.analyze(file, content, failure => { throw new Error(`${file.path}: ${failure.message}`); });
    const ruby = analysis?.ruby;
    if (!ruby) throw new Error(`Ruby structural metadata missing for ${file.path}`);
    rubyAnalyses.set(file.path, ruby);
    for (const [stem, name] of ruby.inflections) rubyInflections.set(`${project}\0${stem}`, name);
    for (const acronym of ruby.acronyms) rubyAcronyms.set(`${project}\0${acronym.toLowerCase()}`, acronym);
    for (const diagnostic of ruby.diagnostics) process.stderr.write(`Warning: extract-import-map: ${file.path}: ${diagnostic}\n`);
    for (const entry of ruby.loadPaths) {
      const absolute = resolve(projectRoot, project, entry.path);
      const path = relative(projectRoot, absolute).split(sep).join('/');
      if (isAbsolute(path) || path === '..' || path.startsWith('../')) throw new Error(`Ruby autoload path escapes projectRoot: ${entry.path}`);
      roots.set(path, { project, namespace: entry.namespace });
    }
    const parts = file.path.split('/');
    const app = parts.lastIndexOf('app');
    if (app >= 0 && parts.length > app + 2) {
      const directory = parts.slice(0, app + 2).join('/');
      if (!roots.has(directory)) roots.set(directory, { project, namespace: '' });
      if (parts[app + 2] === 'concerns') {
        const concerns = parts.slice(0, app + 3).join('/');
        if (!roots.has(concerns)) roots.set(concerns, { project, namespace: '' });
      }
    }
    const lib = project ? `${project}/lib` : 'lib';
    if (!roots.has(lib)) roots.set(lib, { project, namespace: '' });
  }
  for (const file of rubyFiles) {
    const root = nearest(file.path, roots);
    if (root === undefined) continue;
    const { project, namespace } = roots.get(root);
    const path = file.path.slice(root ? root.length + 1 : 0).replace(/\.rb$/, '');
    const expected = [namespace, constantName(path, rubyInflections, rubyAcronyms, project)].filter(Boolean).join('::');
    for (const name of rubyAnalyses.get(file.path).definitions) {
      if (name !== expected && !name.startsWith(`${expected}::`)) continue;
      const key = `${project}\0${name}`;
      if (!rubyConstantIndex.has(key)) rubyConstantIndex.set(key, []);
      rubyConstantIndex.get(key).push(file.path);
    }
  }
  for (const [key, paths] of rubyConstantIndex) {
    paths.sort();
    if (paths.length > 1) process.stderr.write(`Warning: extract-import-map: ambiguous Ruby constant ${key.split('\0')[1]}: ${paths.join(', ')}\n`);
  }
  return { rubyAnalyses, rubyConstantIndex, rubyProjects, rubyInflections, rubyAcronyms };
}

export function resolveRubyDependencies(file, ruby, ctx) {
  const project = ctx.rubyProjects.get(file.path) ?? '';
  const resolved = new Set();
  const lookup = (name, nesting) => {
    const candidates = name.startsWith('::') ? [name.slice(2)] : [...nesting.map(scope => `${scope}::${name}`), name];
    for (const candidate of candidates) {
      const paths = ctx.rubyConstantIndex.get(`${project}\0${candidate}`);
      if (!paths) continue;
      if (paths.length === 1 && paths[0] !== file.path) resolved.add(paths[0]);
      return;
    }
  };
  for (const reference of ruby.references) lookup(reference.name, reference.nesting);
  for (const association of ruby.associations) {
    if (association.polymorphic) continue;
    const name = association.className ?? constantName(association.plural ? singularize(association.name) : association.name,
      ctx.rubyInflections, ctx.rubyAcronyms, project);
    const nesting = [];
    for (const scope of association.nesting) {
      let current = scope;
      while (current) {
        nesting.push(current);
        current = current.includes('::') ? current.slice(0, current.lastIndexOf('::')) : '';
      }
    }
    lookup(name, [...new Set(nesting)]);
  }
  return [...resolved];
}
