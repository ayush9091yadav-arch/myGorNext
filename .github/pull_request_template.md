## What and why

<!-- One or two sentences. -->

## Docs (required: tick one)

- [ ] Docs updated. Page(s): <!-- e.g. docs/reference/configuration.md, docs/operations/monitoring-and-alerts.md -->
- [ ] Docs: not needed — <!-- reason; keep this exact start: "Docs: not needed — " -->

The `docs` check fails when `apps/`, `packages/` or `infra/` change and nothing under `docs/`
(or `README.md`, `AGENTS.md`) does. If the second box applies, replace the comment with the reason
on a line that starts `Docs: not needed — `, or ask a maintainer for the `no-docs-needed` label.
Which page owns which area: see `AGENTS.md`.

## Checked

- [ ] `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm build` pass locally
- [ ] New or changed environment variables are in `docs/reference/configuration.md`
- [ ] New or changed alerts, errors or screens are in the operations, troubleshooting and guide pages
