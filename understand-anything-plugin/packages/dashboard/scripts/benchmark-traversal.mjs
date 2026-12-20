import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { cpus } from "node:os";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import ts from "typescript";

const { values } = parseArgs({ options: {
  baseline: { type: "string", default: "a8e7295a024648a918c4b6da1e3baed26c7d1a77" },
  sizes: { type: "string", default: "10000,50000,100000" },
  queries: { type: "string", default: "256" },
  samples: { type: "string", default: "7" },
} });
const sizes = values.sizes.split(",").map(Number);
const queryCount = Number(values.queries);
const samples = Number(values.samples);
for (const count of [...sizes, queryCount, samples]) assert.ok(Number.isSafeInteger(count) && count > 0);

const repository = fileURLToPath(new URL("../../../../", import.meta.url));
const sourcePath = "understand-anything-plugin/packages/dashboard/src/utils/containment.ts";
const git = (...args) => execFileSync("git", args, { cwd: repository, encoding: "utf8" }).trim();
const baselineCommit = git("rev-parse", "--verify", `${values.baseline}^{commit}`);
const baselineSource = git("show", `${baselineCommit}:${sourcePath}`);
const currentSource = await readFile(new URL("../src/utils/containment.ts", import.meta.url), "utf8");

async function loadImplementation(source) {
  const result = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
    reportDiagnostics: true,
  });
  assert.deepEqual(result.diagnostics, []);
  return (await import(`data:text/javascript;base64,${Buffer.from(result.outputText).toString("base64")}`)).containmentChain;
}

const baseline = await loadImplementation(baselineSource);
const current = await loadImplementation(currentSource);

function makeGraph(fileCount) {
  const edges = [];
  for (let index = 0; index < fileCount; index++) {
    edges.push({ source: `file:${index}`, target: `file:${(index + 1) % fileCount}`, type: "imports" });
    edges.push({ source: `file:${index}`, target: `class:${index}`, type: "contains" });
    edges.push({ source: `class:${index}`, target: `method:${index}`, type: "contains" });
  }
  return { edges };
}

function runQueries(implementation, graph, queries) {
  return queries.map(nodeId => implementation(graph, nodeId));
}

function timed(run) {
  const start = performance.now();
  const result = run();
  return { milliseconds: performance.now() - start, result };
}

function median(times) {
  const ordered = [...times].sort((left, right) => left - right);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

const results = [];
for (const fileCount of sizes) {
  const graph = makeGraph(fileCount);
  const queries = Array.from({ length: queryCount }, (_unused, ordinal) => `method:${Math.floor(ordinal * fileCount / queryCount)}`);
  const coldBaseline = timed(() => baseline(graph, queries[0]));
  const coldCurrent = timed(() => current(graph, queries[0]));
  assert.deepEqual(coldCurrent.result, coldBaseline.result);
  const expected = runQueries(baseline, graph, queries);
  assert.deepEqual(runQueries(current, graph, queries), expected);
  for (let warmup = 0; warmup < 3; warmup++) {
    runQueries(baseline, graph, queries);
    runQueries(current, graph, queries);
  }
  const baselineTimes = [];
  const currentTimes = [];
  for (let sample = 0; sample < samples; sample++) {
    const implementations = sample % 2 ? [current, baseline] : [baseline, current];
    for (const implementation of implementations) {
      const measurement = timed(() => runQueries(implementation, graph, queries));
      assert.deepEqual(measurement.result, expected);
      (implementation === baseline ? baselineTimes : currentTimes).push(measurement.milliseconds);
    }
  }
  const replacement = { edges: [...graph.edges, { source: "replacement", target: "file:0", type: "contains" }] };
  assert.deepEqual(runQueries(current, replacement, queries), runQueries(baseline, replacement, queries));
  results.push({
    fileCount, edgeCount: graph.edges.length, queryCount, parity: true,
    coldFirstQueryMs: { baseline: coldBaseline.milliseconds, currentIncludingIndex: coldCurrent.milliseconds },
    warmedBatchMs: { baseline: baselineTimes, current: currentTimes },
    warmedBatchMedianMs: { baseline: median(baselineTimes), current: median(currentTimes) },
    warmedTraversalSpeedup: median(baselineTimes) / median(currentTimes),
  });
}
console.log(JSON.stringify({
  scope: "Containment ancestry queries on one immutable graph snapshot; excludes search, React rendering, ELK layout and browser interaction",
  baselineCommit, currentCommit: git("rev-parse", "HEAD"), sourcePath,
  node: process.version, platform: process.platform, architecture: process.arch,
  cpu: cpus()[0].model, results,
}, null, 2));
