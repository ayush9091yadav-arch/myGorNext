#!/usr/bin/env bash
# Runs the fidelity spec in the pinned Playwright image (Chromium included), as the current
# user, with the repo mounted at the same path so pnpm's links resolve. No network beyond
# localhost is needed: the API and Cloudflare are mocked in the spec.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
root="$(cd "$here/../.." && pwd)"
exec docker run --rm --network host --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -e FIDELITY_DATE="${FIDELITY_DATE:-}" -e FIDELITY_MOBILE_URL="${FIDELITY_MOBILE_URL:-}" \
  -v "$root:$root" -w "$here" mcr.microsoft.com/playwright:v1.65.1-noble \
  node node_modules/@playwright/test/cli.js test e2e/login-fidelity.spec.ts "$@"
