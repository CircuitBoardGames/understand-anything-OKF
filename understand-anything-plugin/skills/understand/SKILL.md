---
name: understand
description: Analyze a codebase to produce an interactive knowledge graph for understanding architecture, components, and relationships
argument-hint: ["[path] [--full|--auto-update|--no-auto-update|--review|--language <lang>|--exclude <patterns>]"]
---

# /understand

Analyze the current codebase and produce a `knowledge-graph.json` file in the project's data directory (`.ua/`, or the legacy `.understand-anything/` when it already exists). This file powers the interactive dashboard for exploring the project's architecture.

## Options

For focused questions about an existing published graph, read
`$PLUGIN_ROOT/skills/graph-retrieval.md` after resolving `PLUGIN_ROOT` in Phase 0.
Run `node "$PLUGIN_ROOT/scripts/query-graph.mjs" --project "$PROJECT_ROOT" --
"<question>"` to retrieve ranked context from the published baseline, and repeat
after successful publication for questions about the new graph. Carry its
freshness and completeness warnings into answers. The analysis pipeline below
continues to use its complete scan, batches, validation, and publication inputs.

- `$ARGUMENTS` may contain:
  - `--full` — Force a full rebuild, ignoring any existing graph
  - `--auto-update` — Enable automatic graph updates on commit (writes `autoUpdate: true` to `$UA_DIR/config.json`)
  - `--no-auto-update` — Disable automatic graph updates (writes `autoUpdate: false` to `$UA_DIR/config.json`)
  - `--review` — Run full LLM graph-reviewer instead of inline deterministic validation
  - `--language <lang>` — Generate all textual content (summaries, descriptions, tags, titles, languageNotes, languageLesson) in the specified language. Accepts ISO 639-1 codes (`zh`, `ja`, `ko`, `en`, `es`, `fr`, `de`, etc.) or friendly names (`chinese`, `japanese`, `korean`, `english`, `spanish`, etc.). Locale variants supported: `zh-TW`, `zh-HK`, etc. Defaults to `en` (English). Stores preference in `$UA_DIR/config.json` for consistency across incremental updates.
  - `--exclude <patterns>` — Comma-separated glob patterns for additional files/directories to exclude from analysis (e.g., `--exclude "tests/*,docs/*"`). These patterns take highest priority over built-in defaults and `.understandignore` rules. Supports gitignore syntax including `!` negation.
  - A directory path (e.g. `/path/to/repo` or `../other-project`) — Analyze the given directory instead of the current working directory

---

## Progress Reporting

Throughout execution, report progress to the user at each phase transition and during batch processing. This keeps users informed on large codebases where analysis can take a long time.

- **Phase transitions:** At the start of each phase, print a status line:
  > `[Phase N/7] <phase name>...`
  >
  > Example: `[Phase 2/7] Analyzing files (12 batches)...`

- **Batch progress:** During Phase 2, report each batch with its index and total:
  > `Analyzing batch X/N (files: foo.ts, bar.ts, ...)` (list up to 3 filenames, then `...` if more)

- **Phase completion:** When a phase finishes, briefly confirm:
  > `Phase N complete. <one-line summary of result>`
  >
  > Example: `Phase 1 complete. Found 247 files across 3 languages.`

---

## Phase 0 — Pre-flight

Determine whether to run a full analysis or incremental update.

1. **Resolve `PROJECT_ROOT`:**
   - Parse `$ARGUMENTS` for a non-flag token (any argument that does not start with `--`). If found, treat it as the target directory path.
     - If the path is relative, resolve it against the current working directory.
     - Verify the resolved path exists and is a directory (run `test -d <path>`). If it does not exist or is not a directory, report an error to the user and **STOP**.
     - Set `PROJECT_ROOT` to the resolved absolute path.
   - If no directory path argument is found, set `PROJECT_ROOT` to the current working directory.
   - **Preserve the requested source.** Keep `PROJECT_ROOT` at the requested worktree or subdirectory throughout scanning, analysis, Git metadata reads, and publication. Branch-only files and local edits belong to that source. Do not replace it with the main checkout. After successful publication, the worktree preservation helper exports artifacts into a separate durable archive under Git's common directory without changing the main checkout's graph.
1.5. **Verify the compiled plugin.** Later phases invoke Node scripts that import `@understand-anything/core`. Verify that the installed source, compiled output, and required APIs belong to the same successful build before starting analysis.

   **Important:** do **not** assume the plugin root is simply two directories above the skill path string. In many installations `~/.agents/skills/understand` is a symlink into the real plugin checkout. Prefer runtime-provided plugin roots first (for Claude), then fall back to universal symlinks, skill symlink resolution, and common clone-based install paths.

   Resolve the plugin root like this. Substitute `<SKILL_DIR>` with this skill's directory (the base directory your platform reported when loading this skill) — this is how plugin installs with no fixed location, such as Devin's, are found:

   ```bash
   SKILL_DIR_RELATIVE=$(cd -P "<SKILL_DIR>" 2>/dev/null && cd ../.. && pwd || echo "")
   SKILL_REAL=$(realpath ~/.agents/skills/understand 2>/dev/null || readlink -f ~/.agents/skills/understand 2>/dev/null || echo "")
   SELF_RELATIVE=$([ -n "$SKILL_REAL" ] && cd "$SKILL_REAL/../.." 2>/dev/null && pwd || echo "")
   COPILOT_SKILL_REAL=$(realpath ~/.copilot/skills/understand 2>/dev/null || readlink -f ~/.copilot/skills/understand 2>/dev/null || echo "")
   COPILOT_SELF_RELATIVE=$([ -n "$COPILOT_SKILL_REAL" ] && cd "$COPILOT_SKILL_REAL/../.." 2>/dev/null && pwd || echo "")

   PLUGIN_ROOT=""
   for candidate in \
     "${CLAUDE_PLUGIN_ROOT}" \
     "${DEVIN_PLUGIN_ROOT}" \
     "$SKILL_DIR_RELATIVE" \
     "$HOME/.understand-anything-plugin" \
     "$SELF_RELATIVE" \
     "$COPILOT_SELF_RELATIVE" \
     "$HOME/.codex/understand-anything/understand-anything-plugin" \
     "$HOME/.opencode/understand-anything/understand-anything-plugin" \
     "$HOME/.pi/understand-anything/understand-anything-plugin" \
     "$HOME/understand-anything/understand-anything-plugin"; do
     if [ -n "$candidate" ] && [ -f "$candidate/package.json" ] && [ -f "$candidate/pnpm-workspace.yaml" ]; then
       PLUGIN_ROOT="$candidate"
       break
     fi
   done

   if [ -z "$PLUGIN_ROOT" ]; then
     echo "Error: Cannot find the understand-anything plugin root."
     echo "Checked:"
     echo "  - ${CLAUDE_PLUGIN_ROOT:-<unset CLAUDE_PLUGIN_ROOT>}"
     echo "  - ${DEVIN_PLUGIN_ROOT:-<unset DEVIN_PLUGIN_ROOT>}"
     echo "  - ${SKILL_DIR_RELATIVE:-<unresolved path derived from the skill directory>}"
     echo "  - $HOME/.understand-anything-plugin"
     echo "  - ${SELF_RELATIVE:-<unresolved path derived from ~/.agents/skills/understand>}"
     echo "  - ${COPILOT_SELF_RELATIVE:-<unresolved path derived from ~/.copilot/skills/understand>}"
     echo "  - $HOME/.codex/understand-anything/understand-anything-plugin"
     echo "  - $HOME/.opencode/understand-anything/understand-anything-plugin"
     echo "  - $HOME/.pi/understand-anything/understand-anything-plugin"
     echo "  - $HOME/understand-anything/understand-anything-plugin"
     echo "Make sure the plugin is installed correctly."
     exit 1
   fi

   node "$PLUGIN_ROOT/scripts/check-core-build.mjs"
   ```

   A failed check stops analysis before any baseline is changed. Follow the diagnostic to rebuild the installed plugin's core, then require this check to succeed before restarting. If dependencies are missing, install the plugin's locked dependencies first. Do not accept the mere presence of `dist/index.js`, a previous successful invocation, or a matching package version as build evidence. A current build does not need recompilation. Node.js ≥ 22 and pnpm ≥ 10 are required for installation and rebuilding.

1.7. **Resolve the data directory `$UA_DIR`.** All Understand-Anything artifacts live in the project's data directory. Resolve it once, now that `$PROJECT_ROOT` is known, and reuse `$UA_DIR` for every read and write in later phases:
   ```bash
   UA_DIR="$PROJECT_ROOT/$([ -d "$PROJECT_ROOT/.understand-anything" ] && echo .understand-anything || echo .ua)"
   ```
   This keeps the legacy `.understand-anything/` directory when it already exists (existing projects keep working with no migration) and uses the new `.ua/` otherwise. Because each phase may run in a fresh shell, treat `$UA_DIR` — like `$PROJECT_ROOT` — as a value you carry forward and substitute; re-resolve it with the line above if a later command block needs it in a new shell.

1.8. Run `node "<SKILL_DIR>/recover-publication.mjs" "$PROJECT_ROOT"` before reading the published baseline. This restores all three artifacts if a previous publication was interrupted. A non-zero exit stops this invocation.

2. Get the current git commit hash:
   ```bash
   git -C "$PROJECT_ROOT" rev-parse HEAD
   ```
3. Create the intermediate and temp output directories:
   ```bash
   mkdir -p "$UA_DIR/intermediate"
   mkdir -p "$UA_DIR/tmp"
   ```
3.1. **Purge stale trash dirs.** Phase 7 cleanup `mv`s scratch dirs into `.trash-<timestamp>/` rather than `rm -rf`ing them directly (see issue #301), so that destructive-action gates on hardened hosts don't trip on just-created paths. Reclaim the space here once the trash is older than 7 days — by this point any freshness-window check has long since stopped caring about those dirs:
   ```bash
   find "$UA_DIR/" -maxdepth 1 -type d -name '.trash-*' -mtime +7 -exec rm -rf {} + 2>/dev/null || true
   ```
3.5. **Auto-update configuration:**
    - If `--auto-update` is in `$ARGUMENTS`: write `{"autoUpdate": true}` to `$UA_DIR/config.json`
    - If `--no-auto-update` is in `$ARGUMENTS`: write `{"autoUpdate": false}` to `$UA_DIR/config.json`
    - These flags only set the config — analysis proceeds normally regardless.

 3.6. **Language configuration:**
    - Parse `$ARGUMENTS` for `--language <lang>` flag. If found, extract the language code.
    - **Language code normalization:** Map friendly names to ISO codes:
      - `chinese` → `zh`, `japanese` → `ja`, `korean` → `ko`, `english` → `en`, `spanish` → `es`, `french` → `fr`, `german` → `de`, `portuguese` → `pt`, `russian` → `ru`, `vietnamese` → `vi`, `arabic` → `ar`, etc.
      - Locale variants: `zh-TW`, `zh-HK`, `zh-CN`, `pt-BR`, etc. are preserved as-is.
    - If `--language` is NOT specified:
      - **Stored preference wins.** If `$UA_DIR/config.json` has an `outputLanguage` field, set `$OUTPUT_LANGUAGE` to it and skip the rest.
      - **Otherwise detect (first run only).** Infer the predominant language of the user's conversation as an ISO 639-1 code (`$DETECTED_LANG`). If it is `en` or cannot be confidently determined, set `$OUTPUT_LANGUAGE=en` and proceed silently — no prompt (English users see no change).
      - **If `$DETECTED_LANG` ≠ `en`, confirm once before analyzing:** tell the user you detected `<language>` and ask whether to generate all content in it; they press Enter/"yes" to accept, or type another language code/name to override (normalize via the friendly-name map above). If running non-interactively (no reply possible), skip the wait, use `$DETECTED_LANG`, and print a one-line notice instead of blocking.
      - **Persist** the resolved `$OUTPUT_LANGUAGE` (including `en`) into `config.json` so it never re-prompts for this project.
    - If `--language` IS specified:
      - Update `$UA_DIR/config.json` with the new language: merge `{"outputLanguage": "<lang>"}` into existing config.
      - Store as `$OUTPUT_LANGUAGE` for use throughout all phases.
    - **Language directive template:** Store as `$LANGUAGE_DIRECTIVE`:
      ```markdown
      > **Language directive**: Generate all textual content (summaries, descriptions, tags, titles, languageNotes, languageLesson) in **{language}**. Maintain technical accuracy while using natural, native-level phrasing in the target language. Keep technical terms in English when no standard translation exists (e.g., "middleware", "hook", "barrel").
      ```

 3.7. **Exclude patterns:**
    - Parse `$ARGUMENTS` for `--exclude <patterns>` flag. If found, extract the comma-separated patterns string.
    - Split on commas, trim whitespace from each pattern, and filter out empty entries.
    - Store the patterns as `$EXCLUDE_PATTERNS` (comma-joined for passing to downstream scripts: `"tests/*,docs/*"`).
    - These patterns take highest priority — they are applied on top of default patterns and `.understandignore` rules. Use `!` prefix to force-include files that would otherwise be excluded.
    - Incremental preparation re-scans the current inventory, so newly supplied exclusions take effect immediately and remove any previously analyzed files they now cover.

 3.8. **Analysis configuration:** Write `$UA_DIR/intermediate/analysis-config.json` before preparation or batching. Record the effective `outputLanguage`, `exclude` patterns, `review` setting, full/incremental mode, and any model or analysis options actually supplied to file analyzers. Use resolved values, not placeholders. Keep the same configuration throughout this run. The helpers bind resumable batches to this configuration, current source, scan metadata, prompt/helper versions, and compiled core. Changing any of those inputs invalidates completed work for reuse.

4. **Check for subdomain knowledge graphs to merge:**
   List all `*knowledge-graph*.json` files in `$UA_DIR/` **excluding** `knowledge-graph.json` itself (e.g. `frontend-knowledge-graph.json`, `backend-knowledge-graph.json`). If any subdomain graphs exist, run the merge script bundled with this skill (located next to this SKILL.md file — use the skill directory path, not the project root):
   ```bash
   python "<SKILL_DIR>/merge-subdomain-graphs.py" "$PROJECT_ROOT"
   ```
   The script discovers subdomain graphs, loads the existing `knowledge-graph.json` as a base (if present), and merges everything into `knowledge-graph.json` (deduplicating nodes and edges). Report the merge summary to the user, then continue with the merged graph.

5. Check if `$UA_DIR/knowledge-graph.json` exists. If it does, read it.
6. Check if `$UA_DIR/meta.json` exists. If it does, read its `gitCommitHash` and store it as `$LAST_COMMIT_HASH`.
   Read `analysisPolicy` from `$UA_DIR/fingerprints.json` when it exists. A missing policy or a value other than `raw-bytes-v3` requires a full rebuild, including when HEAD is unchanged.
7. **Decision logic:**

   | Condition | Action |
   |---|---|
   | `--full` flag in `$ARGUMENTS` | Full analysis (all phases) |
   | No existing graph or meta | Full analysis (all phases) |
   | Fingerprint `analysisPolicy` is missing or differs from `raw-bytes-v3` | Full analysis (all phases), rebuilding the semantic baseline before any incremental update or review |
   | Existing graph + explicit `--exclude` | Run deterministic incremental preparation even when the commit hash is unchanged, so the new inventory rules take effect immediately |
   | Existing graph with `analysis.status: partial` | Run deterministic incremental preparation even when HEAD is unchanged. Retry pending files and phases; honor `rerunReview` as an explicit review request. |
   | `--review` flag + existing graph + unchanged commit hash | Skip to Phase 6 (review-only — reuse existing assembled graph) |
   | Existing graph + unchanged commit hash | Ask the user: "The graph is up to date at this commit. Would you like to: **(a)** run a full rebuild (`--full`), **(b)** run the LLM graph reviewer (`--review`), or **(c)** do nothing?" Then follow their choice. If they pick (c), STOP. |
   | Existing graph + changed files | Run deterministic incremental preparation below |

   **Review-only path:** Copy the existing `knowledge-graph.json` to `$UA_DIR/intermediate/assembled-graph.json`, then jump directly to Phase 6 step 3 (in `references/phase-6-review.md`).

   For incremental updates, do **not** construct the changed-file list by hand. Run the bundled reconciliation helper with the previous analyzed commit. Pass `--exclude "$EXCLUDE_PATTERNS"` only when the option is non-empty:
   ```bash
   node "<SKILL_DIR>/prepare-incremental.mjs" \
     "$PROJECT_ROOT" \
     "$LAST_COMMIT_HASH" \
     --analysis-config "$UA_DIR/intermediate/analysis-config.json"
   ```

   With explicit exclusions:
   ```bash
   node "<SKILL_DIR>/prepare-incremental.mjs" \
     "$PROJECT_ROOT" \
     "$LAST_COMMIT_HASH" \
     --exclude "$EXCLUDE_PATTERNS" \
     --analysis-config "$UA_DIR/intermediate/analysis-config.json"
   ```

   The helper uses parameterized `git diff --name-status -z`, performs a fresh deterministic scan with the current `.understandignore` / `--exclude` rules, compares structural fingerprints, selectively refreshes imports, and atomically writes:
   - `$UA_DIR/intermediate/incremental-plan.json`
   - `$UA_DIR/intermediate/scan-result.json`
   - `$UA_DIR/intermediate/changed-files.json`
   - `$UA_DIR/intermediate/batch-existing.json` for partial/architecture updates
   - `$UA_DIR/intermediate/incremental-symbol-baseline.json`, the previous node inventory for reanalyzed files and the previous edges into them from other files, bound to the base/head commits

   Read `incremental-plan.json` and store its `action`, `filesToReanalyze`, `deletedFiles`, `rerunArchitecture`, and `rerunTour` values. Follow this gate:

   | Prepared action | Next step |
   |---|---|
   | `SKIP` | Run `node "<SKILL_DIR>/finalize-incremental.mjs" "$PROJECT_ROOT"`. It updates graph metadata, scan, fingerprints, and meta only when analyzed content is unchanged, and intentionally advances nothing for generated-artifact-only commits. Without `--review`, report zero LLM tokens spent and **STOP**. With explicit `--review`, copy `$UA_DIR/knowledge-graph.json` to `$UA_DIR/intermediate/assembled-graph.json` and jump to the `--review` graph-reviewer path in Phase 6 instead of stopping. |
   | `PARTIAL_UPDATE` | Skip Phase 0.5 and Phase 1; continue with the incremental Phase 1.5/2 path. |
   | `ARCHITECTURE_UPDATE` | Skip Phase 0.5 and Phase 1; continue with incremental analysis, then rerun Phase 4 and Phase 5. |
   | `FULL_UPDATE` | Switch to the existing full pipeline beginning at Phase 0.5. Do not patch fingerprints or metadata from the incremental helper. |

   If any of these scripts says that another incremental update is running, report that and **STOP**. Do not delete `run.lock`: the lock of an interrupted run expires by itself.

   `filesToReanalyze` contains current, non-ignored files with content or structural changes. Implementation, comment, and formatting changes require analysis because signatures do not prove semantic equivalence. Deletions, newly ignored files, and generated artifacts are never passed to file-analyzer.

   Treat `rerunReview === true` as a review request for all subsequent `--review` branches. Honor `rerunArchitecture` and `rerunTour` separately when recovering a failed phase.

   **Resume gate:** Set `analysis-config.json.mode` to the final selected `full` or `incremental` mode before batching; a `FULL_UPDATE` transition requires the full value. Run `node "<SKILL_DIR>/analysis-status.mjs" "$PROJECT_ROOT"` and read its JSON `{status, mode, runId, pending, completed}`. A non-zero exit stops this invocation without discarding checkpoints. For `status: active` and `mode: full`, retain the existing `scan-result.json`, including its narrative, and jump to Phase 1.5; do not rerun the project-scanner agent. `--full` selects the complete inventory and still resumes valid same-input checkpoints. For active incremental work, continue with the prepared incremental plan. `pending: []` means only that batches are complete; merge, review, and publication checks must still run. `absent` and `published` statuses follow the selected pipeline normally. Never delete active intermediate artifacts to conceal an identity mismatch.

8. **Collect project context for subagent injection:**
   - Read `README.md` (or `README.rst`, `readme.md`) from `$PROJECT_ROOT` if it exists. Store as `$README_CONTENT` (first 3000 characters).
   - Read the primary package manifest (`package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `pom.xml`) if it exists. Store as `$MANIFEST_CONTENT`.
   - Capture the top-level directory tree:
     ```bash
     find "$PROJECT_ROOT" -maxdepth 2 -type f -not -path '*/node_modules/*' -not -path '*/.git/*' -not -path '*/dist/*' | head -100
     ```
     Store as `$DIR_TREE`.
   - Detect the project entry point by checking for common patterns (in order): `src/index.ts`, `src/main.ts`, `src/App.tsx`, `index.js`, `main.py`, `manage.py`, `app.py`, `wsgi.py`, `asgi.py`, `run.py`, `__main__.py`, `main.go`, `cmd/*/main.go`, `src/main.rs`, `src/lib.rs`, `src/main/java/**/Application.java`, `Program.cs`, `config.ru`, `index.php`. Store first match as `$ENTRY_POINT`.

---

## Phase 0.5 — Ignore Configuration (full analysis only)

Set up and verify the `.understandignore` file before a full scan. Incremental preparation already applies the current ignore rules and must skip this confirmation phase.

For a full analysis, read `references/full-scan.md` (beside this file) and run Phase 0.5 and Phase 1 from it.

---

## Phase 1 — SCAN (Full analysis only)

In `references/full-scan.md`, after Phase 0.5.

---

## Phase 1.5 — BATCH

Report: `[Phase 1.5/7] Computing semantic batches...`

For a full analysis, run the bundled batching script:
```bash
node "<SKILL_DIR>/compute-batches.mjs" "$PROJECT_ROOT" \
  --analysis-config="$UA_DIR/intermediate/analysis-config.json"
```

For `PARTIAL_UPDATE` or `ARCHITECTURE_UPDATE`, inspect `filesToAnalyze` from the prepared plan. This dispatch list excludes this run's prepared parser failures; `filesToReanalyze` remains the full coverage and symbol-validation inventory. Read `preparedFailures` and include them in the run summary. Do not dispatch those failed files or emit their nodes; a new preparation retries their parser against the current source.

Recovery also schedules source files whose semantic edges previously targeted a failed file. Analyze those sources against the recovered targets and regenerate their current relationships. Pending symbols and their source revisions survive in `analysis.recovery`; they are validation evidence only and must never be copied into the result as current nodes.

- If it is empty, skip batching and file-analyzer entirely. `batch-existing.json` already contains the deletion/ignore cleanup baseline; continue to the merge step in Phase 2. This is the zero-token deletion path.
- Otherwise run batching against the helper-produced file, which contains only changed current files:

  ```bash
  node "<SKILL_DIR>/compute-batches.mjs" "$PROJECT_ROOT" \
    --changed-files="$UA_DIR/intermediate/changed-files.json" \
    --analysis-config="$UA_DIR/intermediate/analysis-config.json"
  ```

Both forms read the freshly reconciled `$UA_DIR/intermediate/scan-result.json` and write `$UA_DIR/intermediate/batches.json`.

Prepare structural evidence for every selected batch before dispatching file analyzers:

```bash
node "<SKILL_DIR>/prepare-structure.mjs" "$PROJECT_ROOT"
```

The helper uses a bounded pool of reusable workers and the shared content/version cache. It writes `structure-<batchIndex>.json` and `analysis-schedule.json` under `intermediate/`. Read the schedule and dispatch in its order, which places batches with larger measured input payloads first. Keep at most five file-analyzer tasks active and respect the host's model concurrency and token limits. A non-zero helper exit stops this phase. Preserve and report per-file extraction outcomes in the prepared evidence.

For full and incremental resumptions, `analysis-schedule.json.batches` contains only pending batches; `completedBatches` contains verified completion receipts. Dispatch only the pending schedule, preserving original batch indices and all accepted output parts. Do not erase intermediate files or rerun completed batches. Input or receipt validation failures stop the run; never infer completion from a filename alone. The published graph, fingerprints, and metadata remain unchanged until all required receipts and publication checks succeed.

Capture stderr. Append any line starting with `Warning:` to `$PHASE_WARNINGS` for the final report.

If the script exits non-zero, the failure is hard — relay the full stderr to the user as a Phase 1.5 failure. Do not attempt to recover; the script's internal fallback (count-based) already handles recoverable issues. A non-zero exit means a fundamental problem (missing input file, malformed JSON, etc.).

---

## Phase 2 — ANALYZE

### Full analysis path

Read `references/phase-2-full.md` (beside this file) and run it in full.

### Incremental update path

For `PARTIAL_UPDATE` and `ARCHITECTURE_UPDATE`, read `references/phase-2-incremental.md` (beside this file) and run it in full. It holds the symbol-preservation check and its one targeted repair. It reuses three parts of `references/phase-2-full.md`, so read those too: the file-analyzer prompt template with its incremental completion line, the per-`batchIndex` output naming, and the failure records under "Bounded retries and partial results".

---

## Phase 3 — ASSEMBLE REVIEW

Run this phase for **full analysis only**. Both incremental actions skip assemble-reviewer: their deterministic merge/reconciliation checks replace this whole-graph LLM pass. The user-facing `--review` option is still honored later by the graph-reviewer in Phase 6.

Report to the user: `[Phase 3/7] Reviewing assembled graph...`

Dispatch a subagent using the `assemble-reviewer` agent definition (at `agents/assemble-reviewer.md`).

Pass these parameters in the dispatch prompt:

> Review the assembled graph at `$UA_DIR/intermediate/assembled-graph.json`.
> Project root: `$PROJECT_ROOT`
> Batch files are at: `$UA_DIR/intermediate/batch-*.json`
> Analysis failures: `$UA_DIR/intermediate/analysis-failures.json`, generated by `validate-full-analysis.mjs`. Its `runId` must match `analysis-run.json`. Read `failedFiles`, `completedFiles`, and `failures` before proposing changes. Never recreate a failed file or its declarations; every source-backed node requires a `filePath` from `completedFiles`.
> Write review output to: `$UA_DIR/intermediate/assemble-review.json`
>
> **Merge script report:**
> ```
> <paste the full stderr output from merge-batch-graphs.py>
> ```
>
> **Import map for cross-batch edge verification:**
> ```json
> $IMPORT_MAP
> ```

After a successful dispatch, read `$UA_DIR/intermediate/assemble-review.json` and add its notes to `$PHASE_WARNINGS`. Retry a failed dispatch once. If both attempts fail, record the actual error using `record-phase-failure.mjs <projectRoot> review "<actual failure reason>"`, keep the deterministic merged candidate, and continue to Phase 4 without reading a missing review file.

---

## Phase 4 — ARCHITECTURE

Run this phase for full analysis and for incremental plans where `rerunArchitecture === true`. For `PARTIAL_UPDATE`, dispatch no architecture agent; `finalize-incremental.mjs` preserves surviving assignments, removes dangling/empty layers, and assigns new nodes deterministically by deepest common parent directory, then graph connectivity, then previous layer order.

When this phase runs, read `references/phase-4-architecture.md` (beside this file) and run it in full.

### Phase 4.5 — NAME CONTAINERS

Runs right after Phase 4, only when Phase 4 ran. It is the last section of `references/phase-4-architecture.md` (beside this file), so running Phase 4 in full runs it.

---

## Phase 5 — TOUR

Run this phase for full analysis and for incremental plans where `rerunTour === true`. For `PARTIAL_UPDATE`, dispatch no tour agent and do not rewrite the narrative; finalization only removes dangling node IDs from the existing steps. The code-lessons step below runs under the same condition.

When this phase runs, read `references/phase-5-tour.md` (beside this file) and run it in full.

### Code Lessons — per-file learning explanations

Run this step whenever the tour is (re)built — full analysis and incremental plans with `rerunTour === true`. For `PARTIAL_UPDATE`, keep the existing `$UA_DIR/code-lessons.json` untouched (line ranges may drift slightly; the next `rerunTour` rebuild refreshes them). After ANY successful incremental save (every action except `SKIP` — `PARTIAL_UPDATE` in particular), prune entries for files the saved graph no longer contains:

```bash
node "<SKILL_DIR>/prune-code-lessons.mjs" "$PROJECT_ROOT"
```

The helper removes only orphaned entries (paths with no node in the saved graph) and leaves every surviving lesson's content untouched (the file is rewritten as normalized 2-space JSON). Incremental updates can delete or newly ignore files while their source-derived lessons survive, and the viewer would keep serving lessons the graph no longer knows about. If the prune itself fails, record the failure in `$PHASE_WARNINGS` and continue — the saved graph is already final, orphaned entries are a soft inconsistency the next run can prune again (the helper is idempotent); never roll the graph back for it.

The lesson-writing steps (scratch cleanup, the batched lesson writer, normalization, failure handling) are the last section of `references/phase-5-tour.md` (beside this file): run them whenever this section says the step runs.

### Incremental deterministic save gate

After the applicable Phase 4/5 work is complete, finalize either incremental action:

```bash
node "<SKILL_DIR>/finalize-incremental.mjs" "$PROJECT_ROOT"
```

This helper validates/deduplicates nodes and edges, reconciles layers/tour, and independently reruns the shared symbol validator on the exact graph to be saved. It publishes the graph, successful fingerprints, and metadata through a journaled transaction; a fingerprint store of another commit is dropped. Readers reject an incomplete transaction; the next invocation restores the previous artifact set before selecting a baseline. A cached successful merge report cannot bypass the save check. If symbol loss is first detected here, use the same one-retry procedure (`references/phase-2-incremental.md`), rerun merge and any required architecture/tour phases, then finalize again; if the retry was already used or remains unresolved, **STOP** with the old graph and baselines intact.

**Lesson publication.** `$UA_DIR/code-lessons.json` is only ever written after the graph/tour it describes is saved, and only from lessons staged by the current invocation:

- If this run attempted lessons, the finalizer exited successfully, and this run's staged `$UA_DIR/intermediate/code-lessons.normalized.json` exists, atomically move it over `$UA_DIR/code-lessons.json`.
- If this run attempted lessons and they were skipped or failed (no staged document) while `$UA_DIR/code-lessons.json` exists, delete it — stale lessons with `tourOrder` badges for a rebuilt tour must not survive.
- If the finalizer fails (**STOP**), touch nothing: the previous `$UA_DIR/code-lessons.json` stays beside the previous graph and tour.
- If this run never attempted lessons — review-only `--review` reruns that skip Phase 5 and scratch cleanup, for example — leave `$UA_DIR/code-lessons.json` untouched, even when a staged document left behind by an earlier interrupted run is present; abandoned staged lessons must not be published beside a saved tour.
- `PARTIAL_UPDATE` never attempts lessons (it keeps the existing file untouched — see the Code Lessons section above), so with no staged document the served sidecar stays as-is.

- Without `--review` and with `rerunReview !== true`, run `node "$PLUGIN_ROOT/scripts/preserve-worktree-artifacts.mjs" "$PROJECT_ROOT"`, report its archive path when present together with the incremental summary, and **STOP**. An archive failure leaves the published graph intact and must be reported before ending the session. Do not run Phase 6 or the full-save Phase 7; this is what prevents the ordinary local update from paying for whole-graph review.
- With `--review` or `rerunReview === true`, copy the newly saved `$UA_DIR/knowledge-graph.json` to `$UA_DIR/intermediate/assembled-graph.json`, then continue to the full graph-reviewer path in Phase 6. Preserve its `analysis` report verbatim; the finalizer clears a pending review failure after successful review. Do not run the inline default reviewer. Lessons were already published by the save gate above (or handled per its rules), so Phase 7's lesson publication is a **no-op** on this path.

---

## Phase 6 — REVIEW

Runs after a full analysis, for the review-only path from Phase 0, and after the incremental save gate only with `--review` or `rerunReview === true`. Read `references/phase-6-review.md` (beside this file) and run it in full: it holds the deterministic validation (`validate-review.mjs`) and the `--review` graph-reviewer path.

---

## Phase 7 — SAVE

Read `references/phase-7-save.md` (beside this file) and run it in full when this phase runs. The incremental save gate above says when an incremental update stops before it.

---

## Phase 8 — EXPORT (optional)

`knowledge-graph.json` is readable by this plugin's dashboard and by an agent holding the file.
Export it to [Open Knowledge Format](https://github.com/scaccogatto/okf-skills) v0.1 when the graph
should be readable **without** either — reviewable in a diff, browsable in an editor, or consumable
by any OKF-aware tool:

```bash
node "$PLUGIN_ROOT/skills/understand/export-okf.mjs" --graph "$UA_DIR/knowledge-graph.json" --out "$UA_DIR/okf"
```

One Markdown file per node, foldered by layer, with the node's `type` as the OKF `type` — the
format's one hard conformance rule (§9). Reserved `index.md` files list each directory; the tour
becomes `tour.md`. The export is **deterministic**: nodes are emitted in sorted order and the only
timestamp written is the graph's own `project.analyzedAt`, so re-exporting an unchanged graph
produces byte-identical output and any diff means the graph moved.

It refuses to write into a non-empty directory that is not already a bundle (no `index.md`); pass
`--force` to override. Verify a bundle with
`uv run okf_validate.py "$UA_DIR/okf" --strict` from the `validate` skill.

---

## Error Handling

- If any subagent dispatch fails, retry **once** with the same prompt plus additional context about the failure.
- Track all warnings and errors from each phase in a `$PHASE_WARNINGS` list. When using `--review`, pass this list to the graph-reviewer in Phase 6. On the default path, include accumulated warnings in the Phase 7 final report.
- After the second failed file-analysis attempt, record failures using the Phase 2 protocol and continue with successful files. Each invocation has at most one automatic retry per failed dispatch.
- After an architecture, tour, or optional LLM review dispatch fails twice during a full run, execute `node "<SKILL_DIR>/record-phase-failure.mjs" "$PROJECT_ROOT" <architecture|tour|review> "<actual failure reason>"`. For incremental architecture/tour failures use `record-incremental-failure.mjs` with the same arguments. Use empty arrays for failed layers/tour; do not reuse stale output. Continue to deterministic validation and publication. When the tour fails, skip lessons and remove the previously served lessons only after successful graph publication.
- For a failed review of an already published graph, run `node "<SKILL_DIR>/finalize-review.mjs" "$PROJECT_ROOT" --failure "<actual failure reason>"`. This preserves the published graph content and records the review failure; do not publish the failed review candidate.
- A partial graph is publishable only when every expected file is accounted for and at least one file completed. Finalizers persist `analysis.status`, coverage, failed files, stages and reasons in the graph; fingerprints cover completed files only. Report the saved status and counts, then launch the Dashboard. A subsequent `/understand` retries pending work even at unchanged HEAD.
- Wrong project roots, unreadable source snapshots, changed source inventories/commits, mismatched run receipts, invalid graph data, and missing unaccounted inputs stop publication immediately. Preserve intermediate files and keep the published graph unchanged.
- Report any skipped phases or errors in the final summary so the user knows what happened.
- NEVER silently drop errors. Every failure must be visible in the final report.

---

## Reference: KnowledgeGraph Schema

### Node Types (13 total)
| Type | Description | ID Convention |
|---|---|---|
| `file` | Source code file | `file:<relative-path>` |
| `function` | Function or method | `function:<relative-path>:<name>` |
| `class` | Class, interface, or type | `class:<relative-path>:<name>` |
| `module` | Logical module or package | `module:<name>` |
| `concept` | Abstract concept or pattern | `concept:<name>` |
| `config` | Configuration file (YAML, JSON, TOML, env) | `config:<relative-path>` |
| `document` | Documentation file (Markdown, RST, TXT) | `document:<relative-path>` |
| `service` | Deployable service definition (Dockerfile, K8s) | `service:<relative-path>` |
| `table` | SQL file; named tables are children | Whole file: `table:<relative-path>`; child: `table:<relative-path>:<table-name>` |
| `endpoint` | API specification file; named endpoints are children | Whole file: `endpoint:<relative-path>`; child: `endpoint:<relative-path>:<endpoint-name>` |
| `pipeline` | CI/CD pipeline configuration | `pipeline:<relative-path>` |
| `schema` | Schema definition (GraphQL, Protobuf, Prisma) | `schema:<relative-path>` |
| `resource` | Infrastructure resource (Terraform, CloudFormation) | `resource:<relative-path>` |

### Edge Types (26 total)
| Category | Types |
|---|---|
| Structural | `imports`, `exports`, `contains`, `inherits`, `implements` |
| Behavioral | `calls`, `subscribes`, `publishes`, `middleware` |
| Data flow | `reads_from`, `writes_to`, `transforms`, `validates` |
| Dependencies | `depends_on`, `tested_by`, `configures` |
| Semantic | `related`, `similar_to` |
| Infrastructure | `deploys`, `serves`, `provisions`, `triggers` |
| Schema/Data | `migrates`, `documents`, `routes`, `defines_schema` |

### Edge Weight Conventions
| Edge Type | Weight |
|---|---|
| `contains` | 1.0 |
| `inherits`, `implements` | 0.9 |
| `calls`, `exports`, `defines_schema` | 0.8 |
| `imports`, `deploys`, `migrates` | 0.7 |
| `depends_on`, `configures`, `triggers` | 0.6 |
| `tested_by`, `documents`, `provisions`, `serves`, `routes` | 0.5 |
| All others | 0.5 (default) |
