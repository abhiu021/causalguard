# Architecture

Host pipeline (acquire, static extract/diff, plan, Docker orchestrate, analysis, report) never executes package code. Untrusted code runs only in `causalguard-sandbox:latest` with the mandatory flags in section 4.3.

See the build specification sections 3–6.
