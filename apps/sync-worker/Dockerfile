# syntax=docker/dockerfile:1
# Base images are pinned by digest (Ruling 162); bump tag and digest together.
# Build context is the repo root:  docker build -f apps/sync-worker/Dockerfile -t mygronext-sync-worker .
FROM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
# Node 25+ images no longer ship corepack; pnpm is the version package.json pins.
RUN npm install -g pnpm@10.34.9
WORKDIR /repo
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store --mount=type=cache,id=pnpm-meta,target=/root/.cache/pnpm \
    pnpm install --frozen-lockfile --filter "@mygronext/sync-worker..."
RUN pnpm --filter "@mygronext/sync-worker..." run build
# Self-contained production tree: only this workspace's prod dependencies, from the store the
# install step filled (prefer-offline: the registry only for what the cache lacks).
RUN --mount=type=cache,id=pnpm,target=/pnpm/store --mount=type=cache,id=pnpm-meta,target=/root/.cache/pnpm \
    pnpm --filter "@mygronext/sync-worker" deploy --prod --legacy --prefer-offline /out

FROM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5
ENV NODE_ENV=production
ARG MYGRONEXT_TAG=dev
LABEL org.opencontainers.image.title="mygronext-sync-worker" org.opencontainers.image.version="$MYGRONEXT_TAG"
# Runtime never runs npm, npx, corepack or yarn (CMD is node). Drop them with the bundled npm
# tree, which carries its own tar/undici copies that the scanner flags (audit 05-12-2026).
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
COPY --from=build --chown=root:root /out/ ./
USER node
# The health server binds 127.0.0.1 inside the container only.
ENV SYNC_HEALTH_PORT=3001
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3001/health || exit 1
CMD ["node", "dist/main.js"]
