# syntax=docker/dockerfile:1.7
#
# Public Buzz relay image — published as ghcr.io/block/buzz:<tag>.
#
# Builds the `buzz-relay` and `buzz-admin` binaries (Rust 1.95) and the Creaton
# app's static bundle (app/, pnpm + vite), then assembles them into a small debian-slim runtime with
# `git` available (the relay shells out to git for repo hydrate / receive-pack
# / upload-pack — see crates/buzz-relay/src/api/git).
#
# Multi-arch is handled by running this same Dockerfile on native amd64 and
# native arm64 runners (see .github/workflows/docker.yml). The Dockerfile
# itself is platform-agnostic; do not add --platform pins.

ARG RUST_VERSION=1.95
ARG NODE_VERSION=24
ARG DEBIAN_VERSION=bookworm

# Optional extra CA bundle for builds behind a TLS-intercepting corporate proxy
# (e.g. a Cloudflare/Zscaler gateway that re-signs TLS). Empty by default, so
# public CI builds are unaffected. Point it at a PEM file in the build context:
#   docker build --build-arg EXTRA_CA_CERTS=path/to/proxy-ca.pem ...
# Consumed by the network-touching stages below (cargo + pnpm).
ARG EXTRA_CA_CERTS=

# Optional npm registry for builds where the public registry is unreachable or
# policy-blocked (e.g. a corporate mirror / Artifactory). Empty default = public
# npmjs, so public CI builds are unaffected. Consumed by the node-base stage.
ARG NPM_REGISTRY=

# ─── Stage 1: cargo-chef base ───────────────────────────────────────────────
FROM rust:${RUST_VERSION}-${DEBIAN_VERSION} AS chef
# Trust an optional corporate-proxy CA before any network fetch (no-op if unset).
ARG EXTRA_CA_CERTS
COPY --chmod=0644 ${EXTRA_CA_CERTS:-Dockerfile} /tmp/extra-ca/src
RUN if [ -n "${EXTRA_CA_CERTS}" ]; then \
        cp /tmp/extra-ca/src /usr/local/share/ca-certificates/extra-proxy-ca.crt \
        && update-ca-certificates \
        && echo "CARGO_HTTP_CAINFO=/etc/ssl/certs/ca-certificates.crt" >> /etc/environment; \
    fi
ENV CARGO_HTTP_CAINFO=/etc/ssl/certs/ca-certificates.crt
RUN cargo install cargo-chef --locked --version 0.1.71
WORKDIR /build

# ─── Stage 2: plan dependency graph ─────────────────────────────────────────
# Only the manifests are needed to compute the recipe; this layer rebuilds
# only when Cargo.{toml,lock} or crate manifests change, not on every source
# edit.
FROM chef AS planner
COPY . .
RUN cargo chef prepare --recipe-path recipe.json

# ─── Stage 3: cook dependencies, then build the binary ──────────────────────
FROM chef AS builder
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        build-essential \
        pkg-config \
        libssl-dev \
        ca-certificates \
        git \
    && rm -rf /var/lib/apt/lists/*
# Keep enough DWARF for native profilers to resolve optimized code to source
# locations. The normal runtime strips it below; runtime-debug retains it.
ENV CARGO_PROFILE_RELEASE_DEBUG=line-tables-only
COPY --from=planner /build/recipe.json recipe.json
# Cook the full workspace recipe — relay deps include workspace siblings, so
# scoping to -p buzz-relay misses transitive deps and re-builds them later.
RUN cargo chef cook --release --recipe-path recipe.json
COPY . .
# Compile immutable artifact identity into the relay. Defaults preserve local
# and third-party builds that do not run in provenance-aware CI.
ARG BUZZ_SOURCE_SHA=unknown
ARG BUZZ_BUILD_ID=local
ARG BUZZ_BUILD_URL=unknown
ENV BUZZ_SOURCE_SHA=${BUZZ_SOURCE_SHA} \
    BUZZ_BUILD_ID=${BUZZ_BUILD_ID} \
    BUZZ_BUILD_URL=${BUZZ_BUILD_URL}
RUN cargo build --release --locked -p buzz-relay --bin buzz-relay \
                                   -p buzz-admin --bin buzz-admin

# Derive the normal release binaries from the same optimized ELF files as the
# debug image so the two variants cannot drift at code-generation time.
FROM builder AS stripped-binaries
RUN strip target/release/buzz-relay \
    && strip target/release/buzz-admin

# ─── Stage 4a: node, pnpm and the optional proxy CA / npm mirror ────────────
# The set-up the bundles below start from (the old web app and the Creaton app). Nothing is built here.
FROM node:${NODE_VERSION}-${DEBIAN_VERSION}-slim AS node-base
WORKDIR /build
# Trust an optional corporate-proxy CA so corepack + pnpm can fetch over an
# intercepting TLS gateway (no-op if EXTRA_CA_CERTS is unset).
ARG EXTRA_CA_CERTS
COPY --chmod=0644 ${EXTRA_CA_CERTS:-Dockerfile} /tmp/extra-ca/src
RUN if [ -n "${EXTRA_CA_CERTS}" ]; then \
        apt-get update && apt-get install -y --no-install-recommends ca-certificates \
        && cp /tmp/extra-ca/src /usr/local/share/ca-certificates/extra-proxy-ca.crt \
        && update-ca-certificates \
        && rm -rf /var/lib/apt/lists/*; \
    fi
ENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt
# Point npm + corepack at an optional mirror (no-op when NPM_REGISTRY is unset).
# corepack reads COREPACK_NPM_REGISTRY to fetch the pinned pnpm; pnpm/npm read
# the .npmrc registry for dependency installs.
ARG NPM_REGISTRY
ENV COREPACK_NPM_REGISTRY=${NPM_REGISTRY}
# When using a mirror, disable corepack's npmjs signature check: the mirror
# republishes tarballs without the public registry's provenance signatures, so
# strict verification fails ("No compatible signature found"). Only relaxed on
# the mirror path — public builds (NPM_REGISTRY unset) keep strict verification.
RUN if [ -n "${NPM_REGISTRY}" ]; then \
        echo "registry=${NPM_REGISTRY}" > /build/.npmrc \
        && echo "COREPACK_INTEGRITY_KEYS=0" >> /etc/environment; \
    fi
ENV COREPACK_INTEGRITY_KEYS=${NPM_REGISTRY:+0}
RUN corepack enable

# ─── Stage 4b: web bundle (pnpm + vite) ─────────────────────────────────────
# The web app (web/) and the admin bundle: what the target `runtime-web`, also
# the default target `runtime`, serves. Independent of the Rust layers so a CSS
# change doesn't bust Rust cache and vice versa. The phone app's image (target
# `runtime-creaton`) does not use this stage; it serves app/ instead.
FROM node-base AS web-builder
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches/ patches/
# The web app's shared logic (@creaton/core) is a workspace package: install it
# with the app (`buzz-web...` takes the app and its workspace dependencies).
COPY packages/creaton-core/package.json packages/creaton-core/
COPY web/package.json web/
COPY admin-web/package.json admin-web/
RUN pnpm install --frozen-lockfile --filter "buzz-web..." --filter buzz-admin-web
COPY packages/creaton-core/ packages/creaton-core/
COPY web/ web/
COPY admin-web/ admin-web/
# The web app's network settings (docs/sepolia-testnet.md). They are read when
# the app is built and are public in the page. Unset is off: with none of them
# the image serves the social app, with Sepolia as its network and nothing on
# chain. Only these may be passed: the image is contributor-only (it sets
# VITE_CONTRIBUTOR_ONLY=1 itself), so the raise's launch kit is not a build
# argument here, nor are the mainnet switch, a local chain's currency and the
# exchange; and web/scripts/check-deploy-env.mjs refuses settings that do not
# fit together.
#
# The trial block (VITE_SECONDARY_MARKET_FACTORY, VITE_TRADING_TRIAL and
# VITE_TEST_QUOTE_TOKENS, with the optional features after them) is for a
# Sepolia trial build only. All of it is empty by default and trading stays
# off: the weekly sale shows only when a market factory is named AND
# VITE_TRADING_TRIAL=1, and a build with one without the other is refused.
# A build for real pilot people leaves the whole block out.
#
# The investing block (VITE_INVESTING, VITE_BACKING_POOL_FACTORY, VITE_CONTRIBUTOR_KIT_V3 and VITE_BACKING_QUOTE_TOKEN) is
# one switch, off by default. With VITE_INVESTING=1 and the three addresses named for the network, the page shows backing
# on projects, in Home's feed and under You, in this contributor-only image too, and for those places only. A build with
# the switch and a missing address, or an address and no switch, is refused (docs/v3-review/INVESTING-SWITCH.md).
#
# The pot's network (VITE_CREATON_CHAIN_ID, VITE_CREATON_LAUNCHER, VITE_CREATON_DOLLAR and VITE_CREATON_RPC_URL) carries
# the phone app's own names, so one deployment's settings build either app: the three values of
# contracts/pot/deployments/pot-<chain>.json and a node the page reads from. Empty by default, and the page then offers
# no money step. These four are the only VITE_CREATON_* names this stage takes; the rest are the phone app's alone. A
# Launcher without its chain, one the page has no node for, or one on another network than passkey accounts is refused.
# The storage network that keeps posted videos (VITE_CREATON_STORAGE_NETWORK, _FROM_BLOCK and an optional _RATE, as in
# contracts/stake/deployments/storage-<chain>.json) is offered only beside the pot: web/scripts/check-deploy-env.mjs refuses a
# half-named one, or one with no pot network, so a build never quietly offers nothing.
# So is a pot on any network but Sepolia (its money would not be play money there), and a node address that carries a
# key, a name or a password: this check runs for every build of this stage, with or without deploy/compose/run.sh.
ARG VITE_LAUNCHPAD_CHAIN_ID=
ARG VITE_CHAIN_RPC_URL=
ARG VITE_CONTRIBUTOR_KITS=
ARG VITE_HISTORY_FROM_BLOCKS=
ARG VITE_SECONDARY_MARKET_FACTORY=
ARG VITE_TRADING_TRIAL=
ARG VITE_TEST_QUOTE_TOKENS=
ARG VITE_INVESTING=
ARG VITE_BACKING_POOL_FACTORY=
ARG VITE_CONTRIBUTOR_KIT_V3=
ARG VITE_BACKING_QUOTE_TOKEN=
ARG VITE_CREATON_CHAIN_ID=
ARG VITE_CREATON_LAUNCHER=
ARG VITE_CREATON_DOLLAR=
ARG VITE_CREATON_RPC_URL=
ARG VITE_CREATON_STORAGE_NETWORK=
ARG VITE_CREATON_STORAGE_FROM_BLOCK=
ARG VITE_CREATON_STORAGE_RATE=
ARG VITE_WORK_BOUNTIES=
ARG VITE_OPEN_BOUNTIES=
ARG VITE_CREATE_TOKENS=
ARG VITE_CREATE_FAUCETS=
ARG VITE_COURTS=
ARG VITE_PAYOUTS_FACTORIES=
ARG VITE_REMIX_BONDS=
ARG VITE_ZERODEV_PROJECT_ID=
ARG VITE_ZERODEV_CHAIN_ID=
ARG VITE_ZERODEV_API_KEY=
ARG VITE_BUNDLER_URL=
ARG VITE_ERROR_REPORT_URL=
ARG VITE_APP_RELEASE=
ARG VITE_RELAY_URL=
ARG VITE_COMMUNITY_API_ORIGIN=
ARG BUZZ_SOURCE_SHA=unknown
# An empty argument reaches the build as no setting at all, and the release
# defaults to the source revision.
RUN set -eu; \
    for name in VITE_LAUNCHPAD_CHAIN_ID VITE_CHAIN_RPC_URL VITE_CONTRIBUTOR_KITS \
                VITE_HISTORY_FROM_BLOCKS VITE_SECONDARY_MARKET_FACTORY VITE_TRADING_TRIAL \
                VITE_TEST_QUOTE_TOKENS VITE_INVESTING VITE_BACKING_POOL_FACTORY \
                VITE_CONTRIBUTOR_KIT_V3 VITE_BACKING_QUOTE_TOKEN VITE_CREATON_CHAIN_ID VITE_CREATON_LAUNCHER \
                VITE_CREATON_DOLLAR VITE_CREATON_RPC_URL VITE_CREATON_STORAGE_NETWORK \
                VITE_CREATON_STORAGE_FROM_BLOCK VITE_CREATON_STORAGE_RATE VITE_WORK_BOUNTIES VITE_OPEN_BOUNTIES \
                VITE_CREATE_TOKENS VITE_CREATE_FAUCETS VITE_COURTS VITE_PAYOUTS_FACTORIES \
                VITE_REMIX_BONDS VITE_ZERODEV_PROJECT_ID \
                VITE_ZERODEV_CHAIN_ID VITE_ZERODEV_API_KEY VITE_BUNDLER_URL \
                VITE_ERROR_REPORT_URL VITE_APP_RELEASE VITE_RELAY_URL VITE_COMMUNITY_API_ORIGIN; do \
        eval "value=\${$name:-}"; \
        if [ -z "$value" ]; then unset "$name"; fi; \
    done; \
    if [ -z "${VITE_APP_RELEASE:-}" ] && [ "$BUZZ_SOURCE_SHA" != "unknown" ]; then \
        export VITE_APP_RELEASE="$BUZZ_SOURCE_SHA"; \
    fi; \
    # The image is contributor-only: it takes no raise kit, so it offers no way to start a sale either. Trading does not
    # depend on this: it is switched on by its own two settings, empty above.
    export VITE_CONTRIBUTOR_ONLY=1; \
    node --experimental-strip-types web/scripts/check-deploy-env.mjs; \
    pnpm -C web build && pnpm -C admin-web build

# ─── Stage 4c: the Creaton app (pnpm + vite) ────────────────────────────────
# The phone-first app (app/, package @creaton/app): what the image serves. Its network settings are read when it is built and are public in the page. Unset is off: with none of them the
# app shows no money screens. They are the app's own names (app/src/lib/pot-network.ts, features/money/passkey-sender.ts):
#   VITE_CREATON_CHAIN_ID, VITE_CREATON_LAUNCHER, VITE_CREATON_DOLLAR   the test network and its contracts: the three values
#                                                                      of contracts/pot/deployments/pot-<chain>.json
#   VITE_CREATON_RPC_URL                                               a node the page reads from (public in the page)
#   VITE_CREATON_PASSKEY_ACCOUNT=1, VITE_CREATON_BUNDLER_URL,          fee-paid sending from a passkey account; the bundler
#   VITE_CREATON_SPONSOR_URL (optional)                                and the sponsor sit behind addresses that hold their
#                                                                      own keys (a key in the address is refused)
#   VITE_CREATON_EARLIER_CONTRACT, _TEXT_HASH, _TEXT_URL               the earlier backers' claim page: all three or the page
#                                                                      does not exist (the app checks them and fails closed)
# docs/next-version/DEPLOY-TEST-NETWORK.md says where each comes from.
FROM node-base AS app-builder
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches/ patches/
# The app's shared logic (@creaton/core) is a workspace package: `@creaton/app...` takes the app and its workspace
# dependencies.
COPY packages/creaton-core/package.json packages/creaton-core/
COPY app/package.json app/
RUN pnpm install --frozen-lockfile --filter "@creaton/app..."
COPY packages/creaton-core/ packages/creaton-core/
COPY app/ app/
ARG VITE_CREATON_CHAIN_ID=
ARG VITE_CREATON_LAUNCHER=
ARG VITE_CREATON_DOLLAR=
ARG VITE_CREATON_RPC_URL=
ARG VITE_CREATON_PASSKEY_ACCOUNT=
ARG VITE_CREATON_BUNDLER_URL=
ARG VITE_CREATON_SPONSOR_URL=
ARG VITE_CREATON_EARLIER_CONTRACT=
ARG VITE_CREATON_EARLIER_TEXT_HASH=
ARG VITE_CREATON_EARLIER_TEXT_URL=
# An empty argument reaches the build as no setting at all. Settings that do not fit together stop the build here, with the
# reason, rather than build an app that quietly shows no money (a launcher without its chain, a passkey switch without its
# bundler). The build ends by checking its own output: the page, its manifest, the service worker, and the Launcher inside
# the code when one was named.
RUN set -eu; \
    for name in VITE_CREATON_CHAIN_ID VITE_CREATON_LAUNCHER VITE_CREATON_DOLLAR VITE_CREATON_RPC_URL \
                VITE_CREATON_PASSKEY_ACCOUNT VITE_CREATON_BUNDLER_URL VITE_CREATON_SPONSOR_URL \
                VITE_CREATON_EARLIER_CONTRACT VITE_CREATON_EARLIER_TEXT_HASH VITE_CREATON_EARLIER_TEXT_URL; do \
        eval "value=\${$name:-}"; \
        if [ -z "$value" ]; then unset "$name"; fi; \
        case "$value" in *CHANGE_ME*) echo "$name still holds CHANGE_ME: put the real value in, then build again." >&2; exit 1 ;; esac; \
    done; \
    address='^0x[0-9a-fA-F]{40}$'; \
    if [ -n "${VITE_CREATON_CHAIN_ID:-}${VITE_CREATON_LAUNCHER:-}${VITE_CREATON_DOLLAR:-}" ]; then \
        [ -n "${VITE_CREATON_CHAIN_ID:-}" ] && [ -n "${VITE_CREATON_LAUNCHER:-}" ] \
            || { echo "The app needs VITE_CREATON_CHAIN_ID and VITE_CREATON_LAUNCHER together (VITE_CREATON_DOLLAR with them): one without the other builds an app with no money screens." >&2; exit 1; }; \
        printf '%s' "$VITE_CREATON_CHAIN_ID" | grep -Eq '^[1-9][0-9]*$' \
            || { echo "VITE_CREATON_CHAIN_ID must be a whole number (got: $VITE_CREATON_CHAIN_ID)." >&2; exit 1; }; \
        printf '%s' "$VITE_CREATON_LAUNCHER" | grep -Eq "$address" \
            || { echo "VITE_CREATON_LAUNCHER must be a 0x address of 40 hex digits." >&2; exit 1; }; \
        if [ -n "${VITE_CREATON_DOLLAR:-}" ]; then \
            printf '%s' "$VITE_CREATON_DOLLAR" | grep -Eq "$address" \
                || { echo "VITE_CREATON_DOLLAR must be a 0x address of 40 hex digits." >&2; exit 1; }; \
        fi; \
    fi; \
    for name in VITE_CREATON_RPC_URL VITE_CREATON_BUNDLER_URL VITE_CREATON_SPONSOR_URL; do \
        eval "value=\${$name:-}"; \
        if [ -n "$value" ]; then \
            printf '%s' "$value" | grep -Eq '^https?://[^[:space:]@]+$' \
                || { echo "$name must be an http(s) address with no name, password or space in it." >&2; exit 1; }; \
            ! printf '%s' "$value" | grep -Eiq '[?&][^=&]*(key|token|secret|auth|password)' \
                || { echo "$name carries a key in its address, and every setting is public in the page: put the key in a proxy and name the proxy." >&2; exit 1; }; \
        fi; \
    done; \
    if [ "${VITE_CREATON_PASSKEY_ACCOUNT:-}" = "1" ]; then \
        [ -n "${VITE_CREATON_CHAIN_ID:-}" ] && [ -n "${VITE_CREATON_RPC_URL:-}" ] && [ -n "${VITE_CREATON_BUNDLER_URL:-}" ] \
            || { echo "VITE_CREATON_PASSKEY_ACCOUNT=1 needs VITE_CREATON_CHAIN_ID, VITE_CREATON_RPC_URL and VITE_CREATON_BUNDLER_URL: without all three the phone account cannot send." >&2; exit 1; }; \
    elif [ -n "${VITE_CREATON_PASSKEY_ACCOUNT:-}" ]; then \
        echo "VITE_CREATON_PASSKEY_ACCOUNT is 1 or left out (got: $VITE_CREATON_PASSKEY_ACCOUNT)." >&2; exit 1; \
    fi; \
    pnpm -C app build; \
    for file in index.html sw.js assets/manifest.webmanifest; do \
        [ -f "app/dist/$file" ] || { echo "The app build has no $file." >&2; exit 1; }; \
    done; \
    grep -q '/assets/manifest.webmanifest' app/dist/index.html \
        || { echo "The app's page does not name its manifest." >&2; exit 1; }; \
    if [ -n "${VITE_CREATON_LAUNCHER:-}" ]; then \
        grep -rqi "$VITE_CREATON_LAUNCHER" app/dist/assets \
            || { echo "The app build does not name the Launcher $VITE_CREATON_LAUNCHER." >&2; exit 1; }; \
    fi

# ─── Stage 5: shared runtime ────────────────────────────────────────────────
FROM debian:${DEBIAN_VERSION}-slim AS runtime-base

# OCI annotations: required for GHCR to auto-link the image to this repo and
# inherit its visibility. org.opencontainers.image.source is the load-bearing
# one — without it GHCR keeps the image private even when the repo is public.
LABEL org.opencontainers.image.title="Creaton" \
      org.opencontainers.image.description="Creaton server: the relay with the Creaton web app inside it" \
      org.opencontainers.image.source="https://github.com/Aeroxander/creabuzz" \
      org.opencontainers.image.url="https://github.com/Aeroxander/creabuzz" \
      org.opencontainers.image.documentation="https://github.com/Aeroxander/creabuzz#readme" \
      org.opencontainers.image.licenses="Apache-2.0"

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates \
        curl \
        git \
        openssl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 1000 buzz \
    && useradd  --system --uid 1000 --gid 1000 --home-dir /var/lib/buzz \
                --create-home --shell /usr/sbin/nologin buzz

# The web bundle is copied by the final targets below (runtime-web, and so runtime, carries the web app and the admin
# bundle; runtime-creaton carries the phone app), so a target does not build a bundle it does not ship.
#
# The invite landing page is always served from the bundled web UI. Repository
# browser routes require the separate BUZZ_SERVE_GIT_WEB_GUI=true opt-in. The
# admin bundle is inert until BUZZ_ADMIN_HOST is configured.
ENV BUZZ_WEB_DIR=/srv/buzz/web \
    BUZZ_ADMIN_WEB_DIR=/srv/buzz/admin-web

# 3000: app (WS + REST)  ·  8080: /_liveness, /_readiness  ·  9102: /metrics
EXPOSE 3000 8080 9102

# deploy/compose mounts a volume here; pre-created so it inherits buzz:buzz.
RUN mkdir -p /data/git && chown buzz:buzz /data/git

USER buzz:buzz
WORKDIR /var/lib/buzz

ENTRYPOINT ["/usr/local/bin/buzz-relay"]

# Optimized binaries with line-table debug information for native profiling.
# Published under debug-* tags; runtime behavior otherwise matches the normal
# image exactly.
FROM runtime-base AS runtime-debug
COPY --from=app-builder /build/app/dist                 /srv/buzz/web
COPY --from=builder /build/target/release/buzz-relay /usr/local/bin/buzz-relay
COPY --from=builder /build/target/release/buzz-admin /usr/local/bin/buzz-admin

# The phone app's image: the stripped binaries with the phone-first app (app/) as the web bundle. Build it with
# `--target runtime-creaton` (deploy/compose: CREATON_IMAGE_TARGET=runtime-creaton).
FROM runtime-base AS runtime-creaton
COPY --from=app-builder /build/app/dist                 /srv/buzz/web
ENV BUZZ_ADMIN_WEB_DIR=
COPY --from=stripped-binaries /build/target/release/buzz-relay /usr/local/bin/buzz-relay
COPY --from=stripped-binaries /build/target/release/buzz-admin /usr/local/bin/buzz-admin

# The web app (web/), Creaton's launch client, and the admin bundle (admin-web/). deploy/compose/compose.creaton.yml
# builds it unless CREATON_IMAGE_TARGET says otherwise.
FROM runtime-base AS runtime-web
COPY --from=web-builder /build/web/dist                 /srv/buzz/web
COPY --from=web-builder /build/admin-web/dist           /srv/buzz/admin-web
COPY --from=stripped-binaries /build/target/release/buzz-relay /usr/local/bin/buzz-relay
COPY --from=stripped-binaries /build/target/release/buzz-admin /usr/local/bin/buzz-admin

# The final/default target, so a plain `docker build .` and the release tags build the web app's image. This stays the
# last stage on purpose.
FROM runtime-web AS runtime
