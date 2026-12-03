Honeypot files are generated at image build time by `generate.js`: `~/.env`, `./.env`, `~/.ssh/id_rsa`, `~/.npmrc`, `~/.aws/credentials`, each containing a unique `CG_CANARY_<random>` string.
