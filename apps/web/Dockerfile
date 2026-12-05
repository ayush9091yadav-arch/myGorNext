# syntax=docker/dockerfile:1
# Web image (Ruling 161): nginx with the built apps/web baked in. Build context is the repo root.
# Release (the default) needs the real Turnstile site key and the owner's texts:
#   docker build -f apps/web/Dockerfile --build-arg VITE_TURNSTILE_SITE_KEY=<site key> \
#     --build-arg MYGRONEXT_TAG=<tag> -t mygronext-web:<tag> .
# WEB_BUILD=check builds with Cloudflare's test key (local rehearsal only; never deploy it).
# Base images are pinned by digest (Ruling 162); bump tag and digest together.
FROM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
# Node 25+ images no longer ship corepack; pnpm is the version package.json pins.
RUN npm install -g pnpm@10.34.9
WORKDIR /repo
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store --mount=type=cache,id=pnpm-meta,target=/root/.cache/pnpm \
    pnpm install --frozen-lockfile --filter "@mygronext/web..."
ARG WEB_BUILD=release
ARG VITE_TURNSTILE_SITE_KEY=
RUN pnpm --filter "@mygronext/shared" run build && \
    case "$WEB_BUILD" in \
      release) VITE_TURNSTILE_SITE_KEY="$VITE_TURNSTILE_SITE_KEY" pnpm --filter "@mygronext/web" run build:release ;; \
      check) unset VITE_TURNSTILE_SITE_KEY; pnpm --filter "@mygronext/web" run build ;; \
      *) echo "WEB_BUILD must be release or check" >&2; exit 1 ;; \
    esac

FROM nginxinc/nginx-unprivileged:1.30.6-alpine3.24@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03
ARG WEB_BUILD=release
ARG MYGRONEXT_TAG=dev
LABEL org.opencontainers.image.title="mygronext-web" org.opencontainers.image.version="$MYGRONEXT_TAG" \
      in.gronext.web-build="$WEB_BUILD"
COPY --from=build --chown=root:root /repo/apps/web/dist /usr/share/nginx/html
COPY --chown=root:root infra/nginx/portal.conf.template /etc/nginx/templates/default.conf.template
COPY --chown=root:root --chmod=0755 infra/nginx/15-check-slides-origin.sh /docker-entrypoint.d/15-check-slides-origin.sh
USER 101
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/nginx-health || exit 1
