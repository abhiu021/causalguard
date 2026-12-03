# Benchmark

Synthetic injection cases live under `cases/<id>/{old,new,functional,truth.json}`.

Run all cases without Docker:

```bash
node bin/causalguard.js bench --no-docker
```

Docker is used by default when available:

```bash
node bin/causalguard.js bench
```

See `docs/BENCHMARK.md` for ground truth and metric definitions. C1–C8 are all included; C6-C8 may require the benchmark dependencies to be installed in the package fixtures.
