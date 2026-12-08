# Working rules for this repository

These rules apply to every contributor, human or AI agent. `CLAUDE.md` is a copy of this file; keep both the same.

## The docs rule

**Every change that alters behaviour, configuration, environment variables, the API, the database schema, deploy steps, alerts, or screens MUST update the matching docs page in the same pull request.**

- Docs live in `docs/`. The index is `docs/README.md`.
- Write for the reader of that page. Staff and store guides are plain English for non-IT people; use "store", never "firm", and "myGroNext", never "partner portal". Developer pages may use the code names.
- Code wins over docs. If you find a page that disagrees with the code, fix the page.
- Never put real store or customer data, phone numbers, e-mail addresses or secrets in docs. Use placeholders.
- If nothing in the docs is affected, say so in the PR: tick the box in the PR template and add a line `Docs: not needed — <reason>`, or ask for the `no-docs-needed` label.

### Which page owns which area

| You changed ...                                                         | Update this page                                                                                                  |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| An environment variable, feature switch, default, or a production check | `docs/reference/configuration.md` (a CI check fails if a variable is missing)                                     |
| An API route, error code or message, rate limit                         | `docs/guides/troubleshooting.md`, the matching `docs/*-contract.md`, `docs/architecture.md`                       |
| A database table, column, role, grant, RLS policy or migration          | `docs/architecture.md` (schemas and roles), `docs/developer/migrations.md`                                        |
| A feed or signed channel to or from Sales Connect or SAP                | the matching `docs/*-contract.md`, `docs/architecture.md` (data flows), `docs/operations/sales-connect-config.md` |
| What staff can read about a person's activity (Sales Connect Activity)  | `docs/partner-activity-contract.md`, `docs/guides/staff-guide.md` (section 15), `docs/security.md`                |
| Provisioning, quarantine reasons, store block/unblock                   | `docs/provisioning-contract.md`, `docs/guides/staff-guide.md`, `docs/guides/troubleshooting.md`                   |
| Login, codes, locks, sessions, rate limits, retention, deletion         | `docs/security.md`, `docs/guides/store-guide.md`, `docs/guides/troubleshooting.md`                                |
| A worker job, schedule or interval                                      | `docs/architecture.md` (worker schedule), `docs/operations/monitoring-and-alerts.md`                              |
| An alert, health check, log line staff rely on                          | `docs/operations/monitoring-and-alerts.md`, `docs/operations/logs-and-audit.md`                                   |
| Compose files, images, ports, firewall, TLS, backups, server layout     | `docs/operations/` (install, release, backup-restore, tls-and-private-ca, disaster-recovery), `infra/README.md`   |
| Deploy or rollback steps                                                | `docs/operations/release.md`, `docs/deploy/deploy-runbook.md`, `docs/deploy/rollback-runbook.md`                  |
| WhatsApp numbers, templates, opt-out                                    | `docs/operations/whatsapp.md`                                                                                     |
| App build, store release, OTA updates, versioning, signing              | `docs/operations/mobile-release.md`, `docs/deploy/app-release.md`                                                 |
| A screen, button or flow in the app or web                              | `docs/guides/store-guide.md`                                                                                      |
| A Sales Connect screen or step for staff                                | `docs/guides/staff-guide.md`                                                                                      |
| Setup, scripts, tests, CI, coding conventions, repo layout              | `docs/developer/` (`setup.md`, `testing-and-ci.md`, `coding-rules.md`, `repo-map.md`)                             |
| Design values (colours, type, spacing)                                  | `docs/design-tokens.md`                                                                                           |
| A decision the owner made                                               | `docs/decisions.md` (append a Ruling)                                                                             |

### Checks that enforce it (run in CI job `docs`)

- `scripts/check-docs-changed.sh`: fails a PR that changes `apps/`, `packages/` or `infra/` without changing `docs/`, `README.md` or `AGENTS.md`, unless the PR has the label `no-docs-needed` or its description has a line starting `Docs: not needed — ` followed by a reason.
- `node scripts/check-env-docs.mjs`: every variable the api, sync-worker, web and mobile config code reads must appear in `docs/reference/configuration.md`.
- `node scripts/check-doc-links.mjs`: every relative Markdown link (and `#anchor`) must resolve.

Run the last two locally before you push.

## Code rules (short)

- Node 26 and pnpm 10. Before a PR: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` all pass. See `docs/developer/testing-and-ci.md`.
- Never touch a live server from a branch. Releases follow `docs/operations/release.md`.
- Never commit secrets. CI runs a secret scan over the full history.
- New per-store tables need row-level security and a test; see `docs/developer/coding-rules.md` and `docs/developer/migrations.md`.
- Commits and PR descriptions describe the change only; no tool attribution lines.
