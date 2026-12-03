# CLI

```
causalguard analyze --pkg date-utils --old 1.0.0 --new 1.1.0 [--tests ./functional] [--scenarios scenarios.json] [--strict-pass] [--out results/]
causalguard analyze --old-dir ./benchmark/cases/c1/old --new-dir ./benchmark/cases/c1/new --tests ./benchmark/cases/c1/functional
causalguard extract --dir ./pkg
causalguard bench [--cases c1,c2] [--no-docker]
causalguard report results/<run>/report.json --format md
```

Exit codes:

- `0` analysis ok and label `review_low`
- `10` label `investigate`
- `2` tooling or sandbox error

`--no-docker` is for the trusted synthetic benchmark only and refuses registry-fetched packages.
