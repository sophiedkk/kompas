# Build and check environment: all Node tooling runs here, never on the host.
FROM docker.io/library/node:26.15.1-trixie-slim

ENV NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_AUDIT=false

WORKDIR /src
