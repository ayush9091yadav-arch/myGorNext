# syntax=docker/dockerfile:1
# Build context is the repo root:  docker build -f apps/sync-worker/Dockerfile -t mygronext-sync-worker .
FROM node:22-alpine AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /repo
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@mygronext/sync-worker..."
RUN pnpm --filter "@mygronext/sync-worker..." run build
# Self-contained production tree: only this workspace's prod dependencies.
RUN pnpm --filter "@mygronext/sync-worker" deploy --prod --legacy /out

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=root:root /out/ ./
USER node
# The health server binds 127.0.0.1 inside the container only.
ENV SYNC_HEALTH_PORT=3001
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3001/health || exit 1
CMD ["node", "dist/main.js"]
