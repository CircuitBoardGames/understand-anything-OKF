## Phase 6 — REVIEW

Report to the user: `[Phase 6/7] Validating knowledge graph...`

For incremental `--review`, the save gate already copied the published KnowledgeGraph to `assembled-graph.json`. Keep that candidate and continue at step 3 using validation mode `published`. Full analysis assembles its candidate below and uses mode `full`.

Assemble the full KnowledgeGraph JSON object:

```json
{
  "version": "1.0.0",
  "project": {
    "name": "<projectName>",
    "languages": ["<languages>"],
    "frameworks": ["<frameworks>"],
    "description": "<projectDescription>",
    "analyzedAt": "<ISO 8601 timestamp>",
    "gitCommitHash": "<commit hash from Phase 0>"
  },
  "nodes": [<all nodes from assembled-graph.json after Phase 3 review>],
  "edges": [<all edges from assembled-graph.json after Phase 3 review>],
  "layers": [<layers from Phase 4>],
  "tour": [<steps from `$UA_DIR/intermediate/tour.normalized.json` (Phase 5 — full runs; incremental `--review` reruns skip this assembly and keep the tour embedded in the graph the save gate copied)>]
}
```

1. Before writing the assembled graph, validate that:
   - `layers` is an array of objects with these required fields: `id`, `name`, `description`, `nodeIds`
   - `tour` is an array of objects with these required fields: `order`, `title`, `description`, `nodeIds`
   - `tour[*].languageLesson` is allowed as an optional string field
   - Every `layers[*].nodeIds` entry exists in the merged node set
   - Every `tour[*].nodeIds` entry exists in the merged node set

   If validation fails, correct the intermediate candidate and validate it again. Unresolved validation issues stop publication.

2. Write the assembled graph to `$UA_DIR/intermediate/assembled-graph.json`.

3. Run `node "<SKILL_DIR>/validate-review.mjs" "$PROJECT_ROOT" full` for a full run, or use `published` for review-only and incremental review. A non-zero exit stops review and publication. The helper validates current-run batch/failure receipts or the published analysis report, source snapshot, exact file coverage, schema and layer/tour requirements. It writes `review-validation.json` and attaches the validated analysis report to the assembled graph. Only its recorded failed files and phases are exempt from completeness checks. Then check `--review` or `rerunReview` and follow the appropriate path:

---

#### Default path (no `--review`): deterministic validation

Use `review-validation.json` from step 3 as the review result. Read its warnings, then proceed to Phase 7. Do not dispatch a reviewer or read `review.json` on this path.

---

#### `--review` path: full LLM reviewer

If `--review` IS in `$ARGUMENTS`, dispatch the LLM graph-reviewer subagent as follows:

Dispatch a subagent using the `graph-reviewer` agent definition (at `agents/graph-reviewer.md`). Append the following additional context:

> **Additional context from main session:**
>
> Phase 1 scan results (file inventory):
> ```json
> [list of {path, sizeLines} from scan-result.json]
> ```
>
> Phase warnings/errors accumulated during analysis:
> - [list any batch failures, skipped files, or warnings from Phases 2-5]
>
> Validated completeness report: `$UA_DIR/intermediate/review-validation.json`. Validation mode: `<full|published>`. Skill directory: `<SKILL_DIR>`. Run `validate-review.mjs` in that mode before reviewing. Only recorded file failures may be absent; empty layers/tour are permitted only for their recorded failed phases (or domain graphs).
>
> Cross-validate every completed file against its canonical whole-file node. Recorded failed files must have no graph nodes. Flag unaccounted missing files and nodes whose `filePath` is outside the scan inventory. Apply the validated report's phase exemptions without inventing additional ones.

Pass these parameters in the dispatch prompt:

> Validate the knowledge graph at `$UA_DIR/intermediate/assembled-graph.json`.
> Project root: `$PROJECT_ROOT`
> Read the file and validate it for completeness and correctness.
> Write output to: `$UA_DIR/intermediate/review.json`

---

4. For a requested LLM review, retry a failed dispatch once. After two failures, do not read `review.json`. For a full run, record the failure with `record-phase-failure.mjs <projectRoot> review "<actual failure reason>"`, rerun `validate-review.mjs <projectRoot> full`, and proceed to Phase 7 using the deterministic result. For review-only or incremental review, run `finalize-review.mjs <projectRoot> --failure "<actual failure reason>"` to preserve the published graph and record the failure, report partial status, and finish. Read `review.json` only after a successful reviewer dispatch; missing or malformed output counts as a failed dispatch.

5. **If `issues` array is non-empty:**
   - Review the `issues` list
   - Correct the candidate using source evidence and the current run's valid batch results. Preserve required file and symbol coverage; summaries and relationships must describe the source.
   - Re-run `validate-review.mjs` with the same validation mode after corrections.
   - If issues remain, stop before publication and report them. Preserve intermediate results for diagnosis; keep the published graph and baseline unchanged.

6. **If `issues` array is empty:** Proceed to Phase 7.
