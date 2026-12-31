## Phase 4 — ARCHITECTURE

Run this phase for full analysis and for incremental plans where `rerunArchitecture === true`. For `PARTIAL_UPDATE`, dispatch no architecture agent; `finalize-incremental.mjs` preserves surviving assignments, removes dangling/empty layers, and assigns new nodes deterministically by deepest common parent directory, then graph connectivity, then previous layer order.

Report to the user: `[Phase 4/7] Identifying architectural layers...`

**Build the combined prompt template:**
 1. Use the `architecture-analyzer` agent definition (at `agents/architecture-analyzer.md`).
 2. **Language context injection:** For each language detected in Phase 1 (e.g., `python`, `markdown`, `dockerfile`, `yaml`, `sql`, `terraform`, `graphql`, `protobuf`, `shell`, `html`, `css`), read the file at `<SKILL_DIR>/languages/<language-id>.md` (e.g., `<SKILL_DIR>/languages/python.md`, `<SKILL_DIR>/languages/dockerfile.md`) and append its content after the base template under a `## Language Context` header. If the file does not exist for a detected language, skip it silently and continue. These files are in the `languages/` subdirectory next to SKILL.md (the skill directory). **Include non-code language snippets** — they provide edge patterns and summary styles for non-code files.
 3. **Framework addendum injection:** For each framework detected in Phase 1 (e.g., `Django`), read the file at `<SKILL_DIR>/frameworks/<framework-id-lowercase>.md` (e.g., `<SKILL_DIR>/frameworks/django.md`) and append its full content after the language context. If the file does not exist for a detected framework, skip it silently and continue. These files are in the `frameworks/` subdirectory next to SKILL.md (the skill directory).
 4. **Output locale injection:** If `$OUTPUT_LANGUAGE` is NOT `en` (English), read the locale guidance file at `<SKILL_DIR>/locales/<language-code>.md` (e.g., `<SKILL_DIR>/locales/zh.md`, `<SKILL_DIR>/locales/ja.md`, `<SKILL_DIR>/locales/ko.md`) and append its content after the framework addendums under a `## Output Language Guidelines` header. This provides language-specific guidance for tag naming conventions, summary style, and layer name translations. If the locale file does not exist for the specified language, skip silently — the `$LANGUAGE_DIRECTIVE` still applies. These files are in the `locales/` subdirectory next to SKILL.md (the skill directory).

Append the language/framework context and the following additional context to the agent's prompt:

> **Additional context from main session:**
>
> Frameworks detected: `<frameworks from Phase 1>`
>
> Directory tree (top 2 levels):
> ```
> $DIR_TREE
> ```
>
> Use the directory tree, language context, and framework addendums (appended above) to inform layer assignments. Directory structure is strong evidence for layer boundaries. Non-code files (config, docs, infrastructure, data) should be assigned to appropriate layers — see the prompt template for guidance.
>
> $LANGUAGE_DIRECTIVE

Pass these parameters in the dispatch prompt:

> Analyze this codebase's structure to identify architectural layers.
> Project root: `$PROJECT_ROOT`
> Write output to: `$UA_DIR/intermediate/layers.json`
> Project: `<projectName>` — `<projectDescription>`
>
> File nodes (all node types — includes code files, config, document, service, pipeline, table, schema, resource, endpoint):
> ```json
> [list of {id, type, name, filePath, summary, tags} for ALL file-level nodes — omit complexity, languageNotes]
> ```
>
> Import edges:
> ```json
> [list of edges with type "imports"]
> ```
>
> All edges (for cross-category analysis — includes configures, documents, deploys, triggers, etc.):
> ```json
> [list of ALL edges — include all edge types]
> ```

After a successful dispatch, read `$UA_DIR/intermediate/layers.json` and normalize it into a final `layers` array. After two failed attempts, record the architecture failure using the full or incremental failure helper, use `layers: []`, and skip normalization and container naming. Apply these steps **in order** to successful output:

1. **Unwrap envelope:** If the file contains `{ "layers": [...] }` instead of a plain array, extract the inner array. (The prompt requests a plain array, but LLMs may still produce an envelope.)
2. **Rename legacy fields:** If any layer object has a `nodes` field instead of `nodeIds`, rename `nodes` → `nodeIds`. If `nodes` entries are objects with an `id` field rather than plain strings, extract just the `id` values into `nodeIds`.
3. **Synthesize missing IDs:** If any layer is missing an `id`, generate one as `layer:<kebab-case-name>`.
4. **Convert file paths:** If `nodeIds` entries are raw file paths without a known prefix (`file:`, `config:`, `document:`, `service:`, `pipeline:`, `table:`, `schema:`, `resource:`, `endpoint:`), convert them to `file:<relative-path>`.
5. **Drop dangling refs:** Remove any `nodeIds` entries that do not exist in the merged node set.

Each element of the final `layers` array MUST have this shape:

```json
[
  {
    "id": "layer:<kebab-case-name>",
    "name": "<layer name>",
    "description": "<what belongs in this layer>",
    "nodeIds": ["file:src/App.tsx", "config:tsconfig.json", "document:README.md"]
  }
]
```

All four fields (`id`, `name`, `description`, `nodeIds`) are required.

**For architecture incremental updates:** Re-run architecture analysis on the full merged node set. Ordinary partial updates use the deterministic placement described at the start of this phase.

**Context for incremental updates:** When re-running architecture analysis, also inject the previous layer definitions:

> Previous layer definitions (for naming consistency):
> ```json
> [previous layers from existing graph]
> ```
>
> Maintain the same layer names and IDs where possible. Only add/remove layers if the file structure has materially changed.

### Phase 4.5 — NAME CONTAINERS

Run this step right after successful Phase 4 normalization, only when Phase 4 ran. Save the normalized plain `layers` array to `$UA_DIR/intermediate/layers.json` first.

The dashboard groups the files of a layer into boxes. When folders give no useful grouping, it labels the boxes "Cluster A", "Cluster B". This step lets an agent name those groups.

1. Prepare the exact communities drawn by the dashboard:

   ```bash
   node "<SKILL_DIR>/container-labels.mjs" prepare "$PROJECT_ROOT"
   ```

   Read `$UA_DIR/intermediate/container-groups.json`. The helper uses the shared folder/community algorithm and only `type === "file"` nodes from each layer, preserving graph order and internal edges. It selects community containers with at least two files. If the array is empty, skip the naming dispatch.
2. Use the `container-namer` agent definition (at `agents/container-namer.md`). Append `$LANGUAGE_DIRECTIVE` and dispatch it with the prepared groups:

> Name and describe every supplied container, preserving its exact member list.
> Write output to: `$UA_DIR/intermediate/container-labels.json`
>
> Layers:
> ```json
> [contents of container-groups.json]
> ```

3. Validate and attach the labels:

   ```bash
   node "<SKILL_DIR>/container-labels.mjs" apply "$PROJECT_ROOT"
   ```

   The helper recomputes the current communities and requires exactly one label per group, unique nonempty names, and nonempty descriptions. A missing file, invalid JSON, changed membership or incomplete output stops this step before writing layers. Correct the reported input before continuing.
4. Read the updated `$UA_DIR/intermediate/layers.json` as the final `layers` array. Include this array when assembling the full candidate in Phase 6; incremental finalization reads this file directly.

`containerLabels` is optional for existing graphs. Each label is `{ "name": string, "description"?: string, "nodeIds": string[] }`. The dashboard matches labels on the file-only basis and exposes descriptions on hover and to assistive technology. Existing labels keep matching when their non-file members are excluded or a few files move.

For incremental updates, existing `containerLabels` stay on their layer. Re-run this step only when Phase 4 re-ran.
