FROM node:20-slim

# Non-root sandbox user (uid/gid 1000) with home /home/sandbox
RUN if ! getent group 1000 >/dev/null; then groupadd --gid 1000 sandbox; fi \
  && if getent passwd sandbox >/dev/null; then :; \
     elif getent passwd 1000 >/dev/null; then SANDBOX_USER=$(getent passwd 1000 | cut -d: -f1); \
       ln -sfn "/home/${SANDBOX_USER}" /home/sandbox; \
     else useradd --uid 1000 --gid 1000 --create-home --home-dir /home/sandbox --shell /bin/sh sandbox; fi \
  && mkdir -p /home/sandbox/.ssh /home/sandbox/.aws /work /out /cg \
  && chown -R 1000:1000 /home/sandbox /out

COPY honeypots/generate.js /usr/local/lib/cg-honeypots.js

ENV HOME=/home/sandbox
WORKDIR /home/sandbox

# Honeypots: ~/.env, ./.env, ~/.ssh/id_rsa, ~/.npmrc, ~/.aws/credentials
# Each file gets a unique CG_CANARY_<random> string at image build time.
# WORKDIR is /home/sandbox so ~/.env and ./.env are the same path in the image;
# generate.js also writes a distinct cwd copy when the process cwd differs.
RUN node /usr/local/lib/cg-honeypots.js \
  && grep -q 'CG_CANARY_' /home/sandbox/.env \
  && grep -q 'CG_CANARY_' /home/sandbox/.ssh/id_rsa \
  && grep -q 'CG_CANARY_' /home/sandbox/.npmrc \
  && grep -q 'CG_CANARY_' /home/sandbox/.aws/credentials \
  && chown -R 1000:1000 /home/sandbox

USER 1000:1000

# Environment canaries (unique strings). dockerRunner also injects per-run values.
ENV AWS_SECRET_ACCESS_KEY=CG_CANARY_b7e1c90a4d225f6e8c1a9340bb17d2aa
ENV NPM_TOKEN=CG_CANARY_0c8f44e1a6b29d7f31c5e0aa1948b6c3
ENV GITHUB_TOKEN=CG_CANARY_5d2e9a18c0b447f1ae63d8c4f90b12e7
