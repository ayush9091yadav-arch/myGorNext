# syntax=docker/dockerfile:1
# Base images are pinned by digest (Ruling 162); bump tag and digest together.
# Build context is the repo root:  docker build -f apps/sync-worker/Dockerfile -t mygronext-sync-worker .
FROM node:22.23.5-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /repo
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store --mount=type=cache,id=pnpm-meta,target=/root/.cache/pnpm \
    pnpm install --frozen-lockfile --filter "@mygronext/sync-worker..."
RUN pnpm --filter "@mygronext/sync-worker..." run build
# Self-contained production tree: only this workspace's prod dependencies, from the store the
# install step filled (prefer-offline: the registry only for what the cache lacks).
RUN --mount=type=cache,id=pnpm,target=/pnpm/store --mount=type=cache,id=pnpm-meta,target=/root/.cache/pnpm \
    pnpm --filter "@mygronext/sync-worker" deploy --prod --legacy --prefer-offline /out

FROM node:22.23.5-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a
ENV NODE_ENV=production
ARG MYGRONEXT_TAG=dev
LABEL org.opencontainers.image.title="mygronext-sync-worker" org.opencontainers.image.version="$MYGRONEXT_TAG"
WORKDIR /app
COPY --from=build --chown=root:root /out/ ./
USER node
# The health server binds 127.0.0.1 inside the container only.
ENV SYNC_HEALTH_PORT=3001
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3001/health || exit 1
CMD ["node", "dist/main.js"]
