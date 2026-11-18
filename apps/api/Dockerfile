# syntax=docker/dockerfile:1
# Build context is the repo root:  docker build -f apps/api/Dockerfile -t mygronext-api .
FROM node:22-alpine AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /repo
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@mygronext/api..."
RUN pnpm --filter "@mygronext/api..." run build
# Self-contained production tree: only this workspace's prod dependencies.
RUN pnpm --filter "@mygronext/api" deploy --prod --legacy /out

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=root:root /out/ ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3000/v1/health || exit 1
CMD ["node", "dist/main.js"]
