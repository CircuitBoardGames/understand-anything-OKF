# P1 repair performance measurements

Measured on 2026-12-20 with Apple M4, macOS arm64, and Node v24.21.0. Three separate benchmark processes ran sequentially after parallel repair-agent validation stopped. Each process used three warmups and seven measured samples, alternating implementation order and asserting identical query results.

Baseline: `a8e7295a024648a918c4b6da1e3baed26c7d1a77`.
Measured implementation: `1d4e044b3b5c1193b6b1c29ca93769e500e9c85a`.
The benchmark loads the actual baseline and current `containment.ts` implementations.

## Repeated containment queries

The workload constructs synthetic immutable graphs with one import and two containment edges per file. Each measured batch performs 256 ancestry queries. The new implementation builds one parent index per edge-array snapshot and reuses it for later queries. Replacing the edge array creates a fresh index; cycles and first-parent ordering retain their previous behavior.

| Files | Edges | Baseline batch median across runs | Indexed batch median across runs | Per-run speedup range |
| --- | --- | --- | --- | --- |
| 10,000 | 30,000 | 143.049–157.059 ms | 0.133–0.261 ms | 549–1,144× |
| 50,000 | 150,000 | 774.949–931.829 ms | 0.206–0.390 ms | 2,172–4,517× |
| 100,000 | 300,000 | 686.069–812.214 ms | 0.234–0.316 ms | 2,171–3,465× |

These speedups apply only to repeated ancestry queries after index construction. They exclude file loading, search, React rendering, ELK layout, browser interaction, model work, and end-to-end analysis. The inputs are synthetic graphs, not production latency measurements.

The first query includes index construction. At 300,000 edges it took **31.785–37.947 ms**, while the baseline first query took **3.328–3.659 ms**. Index construction is an upfront cost; the warmed result must not be described as a cold-query or whole-Dashboard speedup.

## Reproduction and evidence

Run from a checkout with the baseline commit available:

```bash
node understand-anything-plugin/packages/dashboard/scripts/benchmark-traversal.mjs
```

The [raw samples](p1-repair-traversal-2026-12-20.json) retain all three process results, machine details, exact commits, equality checks, cold measurements, and measured sample arrays.

The incremental preparation and symbol validator also index nodes and edges once per graph. Their correctness is covered by the incremental regression suites. No end-to-end or model/token speedup is claimed for those changes.
