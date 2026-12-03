# CausalGuard

CausalGuard takes two versions of an npm package, finds the sensitive capabilities the update introduced, then experimentally neutralises each one inside a sandbox and measures whether the package's legitimate functionality breaks.

This repository is a v1 prototype. Untrusted package code runs only in Docker.

## Quick start

```bash
npm install
node bin/causalguard.js extract --dir ./benchmark/cases/c1/new
node bin/causalguard.js analyze --old-dir ./benchmark/cases/c1/old --new-dir ./benchmark/cases/c1/new --tests ./benchmark/cases/c1/functional
```

Exit codes: `0` analysis ok and label `review_low`; `10` label `investigate`; `2` tooling or sandbox error.

See `docs/CLI.md` and `docs/ARCHITECTURE.md`.
