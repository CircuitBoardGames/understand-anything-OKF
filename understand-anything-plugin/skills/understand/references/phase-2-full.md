### Full analysis path

Load `$UA_DIR/intermediate/batches.json` and dispatch its batches in the order recorded in `analysis-schedule.json`.

Report: `[Phase 2/7] Analyzing files — <totalFiles> files in <totalBatches> batches (up to 5 concurrent)...`

For each batch, dispatch a subagent using the `file-analyzer` agent definition (at `agents/file-analyzer.md`). Run up to **5 subagents concurrently**. Append the following additional context:

> **Additional context from main session:**
>
> Project: `<projectName>` — `<projectDescription>`
> Languages: `<languages from Phase 1>`
>
> $LANGUAGE_DIRECTIVE

Dispatch prompt template (fill in batch-specific values from `batches.json[i]`):

Include the `Full analysis completion` line only for full-analysis dispatches. For incremental and symbol-retry prompts, replace it with `Incremental completion: run node "<SKILL_DIR>/complete-incremental-batch.mjs" "$PROJECT_ROOT" <batchIndex> <partCount> [failures.json] after materialization; report success only after the receipt command succeeds.` Explicitly identify those dispatches as incremental.

> Analyze these files and produce GraphNode and GraphEdge objects.
> Project root: `$PROJECT_ROOT`
> Project: `<projectName>`
> Languages: `<languages>`
> Batch: `<batchIndex>/<totalBatches>`
> Skill directory (for bundled scripts): `<SKILL_DIR>`
> Prepared structure: `$UA_DIR/intermediate/structure-<batchIndex>.json`. Use this run's evidence and write semantic annotations to `$UA_DIR/intermediate/semantic-<batchIndex>.json`; run `materialize-batch.mjs` to generate the complete batch output and its part count.
> Output: `materialize-batch.mjs` writes `$UA_DIR/intermediate/batch-<batchIndex>.json` or numbered `batch-<batchIndex>-part-<k>.json` files according to the output limits.
> Full analysis completion: after all output parts for this batch are written, run `node "<SKILL_DIR>/complete-batch.mjs" "$PROJECT_ROOT" <batchIndex> <partCount>`. A single output uses partCount 1. Do not report success until this command succeeds. It records the run ID and exact output parts for the merge and publication checks.
>
> Pre-resolved import data for this batch (use directly — do NOT re-resolve imports from source):
> ```json
> <batchImportData JSON from batches.json[i].batchImportData>
> ```
>
> Cross-batch neighbors with their exported symbols (confidence boost for cross-batch edges):
> ```json
> <neighborMap JSON from batches.json[i].neighborMap>
> ```
>
> Outgoing semantic candidates: `<batches.json[i].semanticContext>`. These are surviving target identities from previous relationships of the changed files, not current edges. Read the changed source and emit a relationship only when current content supports it. Do not copy historical summaries, relation types, or deleted relationships into the output.
>
> Files to analyze in this batch (every entry MUST be passed through to `batchFiles` with all four fields — `path`, `language`, `sizeLines`, `fileCategory`):
> 1. `<path>` (<sizeLines> lines, language: `<language>`, fileCategory: `<fileCategory>`)
> 2. `<path>` (<sizeLines> lines, language: `<language>`, fileCategory: `<fileCategory>`)
> ...

**Output naming is per-batchIndex.** When multiple batches share one dispatch, write each original `batchIndex` separately using `batch-<batchIndex>.json` or `batch-<batchIndex>-part-<k>.json`. Full analysis rejects unexpected filenames and requires a completion receipt for each batch. After each dispatch returns, verify every assigned batch completed successfully.

After every batch has a completion receipt, run `node "<SKILL_DIR>/validate-full-analysis.mjs" "$PROJECT_ROOT"`. Report the command's completed/expected file counts and complete/partial status. Unaccounted batches, incomplete parts, changed outputs, and unaccounted file coverage stop publication.

**Bounded retries and partial results:** Retry a failed file-analysis dispatch once. After that attempt, retain valid results for successful files and write a JSON array of unresolved failures to `$UA_DIR/tmp/failures-<batchIndex>.json`: `[{"stage":"file-analysis","filePath":"src/example.ts","message":"<actual failure reason>"}]`. Preserve extraction failures with their `structure` or `call-graph` stage. Include every failed assigned file. Remove failed files' nodes and edges from the batch output; never represent them with successful stub nodes. Archive unusable output parts outside `intermediate/` for diagnosis. Run `complete-batch.mjs <projectRoot> <batchIndex> <partCount> <failures.json>` to bind the failure list and successful parts to this run. Use partCount `0` only when all files in that batch failed and no output parts remain. A failure receipt is required even when the entire batch failed. Do not begin another retry loop during this invocation.

Include `scan-result.json.importFailures` in each affected batch's context. An unresolved import parser failure requires a `structure` failure record with the original message; do not emit that file as completed. Incremental preparation records these errors directly in `incremental-failures.json` and excludes their paths from `changed-files.json`. Keep those records intact throughout this invocation. The next preparation retries the parser and schedules file analysis if parsing succeeds.

Run the merge-and-normalize script bundled with this skill (located next to SKILL.md (the skill directory) — use the skill directory path, not the project root):
```bash
python "<SKILL_DIR>/merge-batch-graphs.py" "$PROJECT_ROOT"
```

This script reads all `batch-*.json` files (including `batch-<i>-part-<k>.json` produced by file-analyzers that split their output) from `$UA_DIR/intermediate/`, then in one pass:
- Combines all nodes and edges across batches
- Normalizes node IDs (strips double prefixes, project-name prefixes, adds missing prefixes)
- Normalizes complexity values (`low`→`simple`, `medium`→`moderate`, `high`→`complex`, etc.)
- Rewrites edge references to match corrected node IDs
- Deduplicates nodes by ID (keeps last occurrence) and edges by `(source, target, type)`
- Drops dangling edges referencing missing nodes
- Logs all corrections and dropped items to stderr

The merge script also runs a `tested_by` linker that canonicalizes test-coverage edges in two passes. **Pass 1** walks LLM-emitted `tested_by` edges and flips inverted ones in place; semantically broken edges (test↔test, prod↔prod, orphan endpoints) are dropped. **Pass 2** supplements with path-convention pairings. Production nodes that end up sourcing any `tested_by` edge get a `"tested"` tag. All resulting edges run `production → test`.

Output: `$UA_DIR/intermediate/assembled-graph.json`

Include the script's warnings in `$PHASE_WARNINGS` for the reviewer.
