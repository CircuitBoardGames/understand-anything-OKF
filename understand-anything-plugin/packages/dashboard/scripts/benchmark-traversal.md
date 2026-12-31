# Containment traversal benchmark

Run this benchmark without concurrent builds, tests or other benchmarks:

```sh
node understand-anything-plugin/packages/dashboard/scripts/benchmark-traversal.mjs
```

Optional arguments: `--baseline <commit> --sizes 10000,50000,100000 --queries 256 --samples 7`.

The script reads the actual baseline `containment.ts` from Git and the actual current source from disk, transpiles both with TypeScript, and executes both implementations. It does not maintain a handwritten approximation of either algorithm. The default baseline is `a8e7295a024648a918c4b6da1e3baed26c7d1a77`.

Each fixture contains file-to-class-to-method containment and file import edges. Queries are distributed across the graph. Every measured batch must produce exactly the same chains; graph replacement is also checked. Baseline and current measurements alternate order after three warmup batches.

JSON output records the environment, commit references, fixture sizes, all timing samples, medians and the ratio for repeated ancestry queries. The first current query includes index construction and is reported separately. This measures navigation ancestry lookup only, not search, React rendering, graph layout or end-to-end dashboard latency.

The index belongs to an immutable edge-array snapshot and is weakly held. Publishing a graph with new edges creates a new index; old snapshots can be garbage-collected. Changes to edges must replace the array rather than mutate it in place.
