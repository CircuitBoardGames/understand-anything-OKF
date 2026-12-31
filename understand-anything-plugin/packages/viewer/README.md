# understand-anything-viewer

Standalone read-only viewer for [Understand-Anything](https://github.com/KnowifyLab/Understand-Anything) knowledge graphs. Opens the full interactive dashboard for a graph that was already generated with `/understand` — no Claude Code, no LLM, no API key. Only Node.js (>= 18) is required.

## Usage

Run the tarball attached to each GitHub release directly (no npm registry involved):

```bash
npx https://github.com/KnowifyLab/Understand-Anything/releases/latest/download/understand-anything-viewer.tgz /path/to/analyzed/project
```

The project directory (default: current directory) must contain a data directory — `.ua/` or legacy `.understand-anything/` — with a `knowledge-graph.json`. The terminal prints a tokenized URL (`http://127.0.0.1:<port>/?token=…`) and opens it in your browser.

Options: `--port <n>` (default 5173, auto-increments if taken), `--no-open`.

Everything is served read-only from local disk, bound to `127.0.0.1`, and gated behind a one-time access token — no data leaves your machine.

## Building the tarball (maintainers)

```bash
pnpm --filter understand-anything-viewer pack:release
pnpm --filter @understand-anything/dashboard test:viewer "$PWD/understand-anything-plugin/packages/viewer"
```

The `prepack` lifecycle builds core and the current dashboard before every `npm pack`, then embeds the compiled dashboard and viewer server dependency into a self-contained tarball. The browser check extracts and runs that tarball, verifies container names and descriptions, and expands a named container. Set `PLAYWRIGHT_BROWSER_CHANNEL=chrome` to use an installed Chrome.

CI runs this packaging and browser check on Ubuntu and Windows and uploads the verified Linux tarball as the `understand-anything-viewer` artifact. Attach the verified tarball to a release using the asset name `understand-anything-viewer.tgz`, which `/understand-dashboard` downloads for the installed plugin version.
