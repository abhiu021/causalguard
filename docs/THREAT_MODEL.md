# Threat model

Package code is untrusted. Containment relies on Docker flags in spec 4.3 (`--network none`, `--read-only`, `--tmpfs /tmp`, `--cap-drop ALL`, `no-new-privileges`, non-root `1000:1000`, memory/cpu/pids limits, wall-clock `docker kill`). The host never executes package code or install scripts.
