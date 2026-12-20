# Dashboard DOM regressions

Run from the repository root after installing the workspace and building Core:

```sh
mkdir -p .private/validation/tmp
export TMPDIR="$PWD/.private/validation/tmp"
export GIT_CEILING_DIRECTORIES="$TMPDIR"
export PYTHONDONTWRITEBYTECODE=1
corepack pnpm --filter @understand-anything/dashboard exec playwright install chromium
corepack pnpm --filter @understand-anything/dashboard test:navigation
```

To use an existing Chromium installation, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` instead of downloading Chromium. The test runs headlessly without screenshots, network interception, module mocks, or layout shims. It mounts the production components in React StrictMode with the real Zustand store, React Flow, ELK and browser DOM.

The search regression checks collapsed-container source/target handles, portal and aggregated edge rendering, function search navigation, expansion, endpoint consistency and repeated selection. Browser exceptions and console warnings fail the test.

The drilldown regression replaces a rendered label's text node with a real DOM element, as browser translation does, before expanding the container. This exercises React's actual `insertBefore` ownership failure without replacing React or DOM APIs. It then traverses file, class and function details, returns through history, and opens and leaves an empty layer. The original #536 report does not include a graph or confirm whether translation was enabled; this test establishes the specific failure mechanism covered by the repair.
