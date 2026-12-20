import type { AnalyzerPlugin, StructuralAnalysis, SectionInfo, StepInfo } from "../../types.js";
import { isAlias, isMap, isNode, isScalar, isSeq, LineCounter, parseAllDocuments } from "yaml";
import type { Document, Node, YAMLMap } from "yaml";

const GITLAB_GLOBAL_KEYS = new Set([
  "default", "include", "stages", "variables", "workflow", "spec",
  "image", "services", "cache", "before_script", "after_script", "types",
]);

type SourceRange = (start: Node, end?: Node) => [number, number];

function scalarText(node: unknown): string | undefined {
  return isScalar(node) && node.value !== null ? String(node.value) : undefined;
}

function resolveNode(node: unknown, document: Document): Node | null {
  if (isAlias(node)) {
    const target = node.resolve(document);
    if (!target) throw new Error(`Unresolved YAML alias: ${node.source}`);
    return target;
  }
  return isNode(node) ? node : null;
}

function stepLabel(node: Node): string | undefined {
  if (isMap(node)) {
    for (const key of ["name", "id", "uses", "run", "script", "step"]) {
      const text = scalarText(node.get(key, true));
      if (text?.trim()) return text.trim().split(/\r?\n/, 1)[0];
    }
    return undefined;
  }
  return scalarText(node)?.trim().split(/\r?\n/, 1)[0];
}

function collectSteps(
  source: unknown,
  prefix: string,
  document: Document,
  range: SourceRange,
  steps: StepInfo[],
  inheritedSource?: Node,
  ancestors = new Set<Node>(),
): void {
  const node = resolveNode(source, document);
  if (!node || (isScalar(node) && node.value === null)) return;
  const sourceOverride = inheritedSource ?? (isAlias(source) ? source : undefined);
  if (node.tag?.startsWith("!") && !node.tag.startsWith("!!")) {
    steps.push({ name: `${prefix}: ${node.tag}`, lineRange: range(sourceOverride ?? node) });
    return;
  }
  if (isSeq(node)) {
    if (ancestors.has(node)) throw new Error(`Cyclic YAML step sequence: ${prefix}`);
    ancestors.add(node);
    node.items.forEach((entry, index) => {
      collectSteps(entry, `${prefix}[${index + 1}]`, document, range, steps, sourceOverride, ancestors);
    });
    ancestors.delete(node);
    return;
  }
  const label = stepLabel(node);
  steps.push({ name: label ? `${prefix}: ${label}` : prefix, lineRange: range(sourceOverride ?? node) });
}

function collectScriptPhases(
  mapping: YAMLMap,
  prefix: string,
  document: Document,
  range: SourceRange,
  steps: StepInfo[],
  sourceOverride?: Node,
): void {
  const phases = prefix ? ["before_script", "script", "after_script", "run"] : ["before_script", "after_script"];
  for (const phase of phases) {
    const source = mapping.get(phase, true);
    if (source === undefined) continue;
    const name = prefix ? `${prefix}.${phase}` : phase;
    const node = resolveNode(source, document);
    collectSteps(source, isSeq(node) && !node.tag ? name : `${name}[1]`, document, range, steps, sourceOverride);
  }
}

export class YAMLConfigParser implements AnalyzerPlugin {
  name = "yaml-config-parser";
  languages = ["yaml", "kubernetes", "docker-compose", "github-actions", "openapi"];

  analyzeFile(filePath: string, content: string): StructuralAnalysis {
    const lineCounter = new LineCounter();
    const documents = parseAllDocuments(content, { lineCounter });
    const sections: SectionInfo[] = [];
    const steps: StepInfo[] = [];
    const normalizedPath = filePath.replaceAll("\\", "/");
    const range: SourceRange = (start, end = start) => {
      const startOffset = start.range![0];
      let endOffset = end.range![1];
      while (endOffset > startOffset && /\s/.test(content[endOffset - 1])) endOffset--;
      return [lineCounter.linePos(startOffset).line, lineCounter.linePos(Math.max(startOffset, endOffset - 1)).line];
    };

    for (const document of documents) {
      if (document.errors.length) {
        throw new Error(`${filePath}: ${document.errors[0].message}`, { cause: document.errors[0] });
      }
      const root = document.contents;
      if (isMap(root)) {
        for (const pair of root.items) {
          if (!isNode(pair.key)) continue;
          const name = scalarText(pair.key);
          if (name !== undefined) {
            sections.push({ name, level: 1, lineRange: range(pair.key, isNode(pair.value) ? pair.value : pair.key) });
          }
        }
        if (/(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/i.test(normalizedPath) || (root.has("on") && root.has("jobs"))) {
          this.collectGitHubJobs(root, document, range, steps);
        } else if (/(^|\/)\.gitlab-ci\.ya?ml$/i.test(normalizedPath)
          || /(^|\/)\.gitlab\/.*\.ya?ml$/i.test(normalizedPath)
          || (root.has("stages") && root.items.some(pair => {
            const job = pair.value;
            return isMap(job) && ["script", "trigger", "run", "extends"].some(key => job.has(key));
          }))) {
          this.collectGitLabJobs(root, document, range, steps);
        }
      } else if (isSeq(root)) {
        root.items.forEach((entry, index) => {
          if (!isNode(entry)) return;
          const name = isMap(entry)
            ? scalarText(entry.get("name", true)) ?? scalarText(entry.get("id", true)) ?? scalarText(entry.get("kind", true))
            : undefined;
          sections.push({ name: name ?? `[${index}]`, level: 1, lineRange: range(entry) });
        });
      }
    }
    return { functions: [], classes: [], imports: [], exports: [], sections, ...(steps.length ? { steps } : {}) };
  }

  private collectGitHubJobs(root: YAMLMap, document: Document, range: SourceRange, steps: StepInfo[]): void {
    const jobs = resolveNode(root.get("jobs", true), document);
    if (!isMap(jobs)) return;
    for (const pair of jobs.items) {
      const jobName = scalarText(pair.key);
      const job = resolveNode(pair.value, document);
      if (jobName === undefined || !isMap(job) || !isNode(pair.key) || !isNode(pair.value)) continue;
      const prefix = `jobs.${jobName}`;
      steps.push({ name: prefix, lineRange: range(pair.key, pair.value) });
      collectSteps(job.get("steps", true), `${prefix}.steps`, document, range, steps, isAlias(pair.value) ? pair.value : undefined);
    }
  }

  private collectGitLabJobs(root: YAMLMap, document: Document, range: SourceRange, steps: StepInfo[]): void {
    collectScriptPhases(root, "", document, range, steps);
    for (const pair of root.items) {
      const jobName = scalarText(pair.key);
      const job = resolveNode(pair.value, document);
      if (jobName === undefined || !isMap(job) || !isNode(pair.key) || !isNode(pair.value)) continue;
      if (jobName === "default") {
        collectScriptPhases(job, jobName, document, range, steps);
      } else if (!GITLAB_GLOBAL_KEYS.has(jobName)) {
        steps.push({ name: jobName, lineRange: range(pair.key, pair.value) });
        collectScriptPhases(job, jobName, document, range, steps, isAlias(pair.value) ? pair.value : undefined);
      }
    }
  }
}
