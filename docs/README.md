# myGroNext documentation

Who this is for: everyone. Pick your row.

| I am ...                          | Start here                                                                                   |
| --------------------------------- | -------------------------------------------------------------------------------------------- |
| New and want to know what this is | [Overview](overview.md)                                                                      |
| A store user                      | [Store user guide](guides/store-guide.md), then [Troubleshooting](guides/troubleshooting.md) |
| GroNext staff (Sales Connect)     | [Staff guide](guides/staff-guide.md), then [Troubleshooting](guides/troubleshooting.md)      |
| A developer                       | [Developer setup](developer/setup.md), [Repo map](developer/repo-map.md)                     |
| Running the server (R440)         | [Operations](operations/README.md)                                                           |
| Releasing the mobile app          | [Mobile app release](operations/mobile-release.md)                                           |
| Reviewing security                | [Security](security.md)                                                                      |

## All pages

### Understand

- [Overview](overview.md): what myGroNext is, who uses it, glossary.
- [Architecture](architecture.md): components, diagrams, data flows, database schemas and roles, row-level security, Redis, network zones.
- [Security](security.md): threat model, secrets, data kept and for how long, deletion.
- [Planned for the next app release](roadmap/next-app-release.md): popup, app attestation, device-bound login, WhatsApp opt-out, server hardening.
- [Decisions](decisions.md): the owner's rulings, in order. Code comments cite them as "Ruling N".

### Build

- [Developer setup](developer/setup.md): prerequisites, local database, seed data, running every app.
- [Testing and CI](developer/testing-and-ci.md): test suites, lint, typecheck, CI jobs, the docs checks.
- [Migrations](developer/migrations.md): how to write them and run them safely.
- [Coding rules](developer/coding-rules.md)
- [Repo map](developer/repo-map.md)
- [Configuration reference](reference/configuration.md): every environment variable and feature switch.
- [Design tokens](design-tokens.md)

### Run

- [Operations on the R440 server](operations/README.md): install, release, backup and restore, TLS and the private CA, WhatsApp, Sales Connect settings, monitoring and every alert, logs and audit log, disaster recovery.
- [Mobile app release](operations/mobile-release.md) and the older [app release notes](deploy/app-release.md).
- Original deploy runbooks: [deploy](deploy/deploy-runbook.md), [rollback](deploy/rollback-runbook.md), [go-live checklist](deploy/go-live-checklist.md), [rehearsal record](deploy/rehearsal-2026-11-22.md).

### Use

- [Store user guide](guides/store-guide.md)
- [Staff guide](guides/staff-guide.md)
- [Troubleshooting and FAQ](guides/troubleshooting.md): every error and every "what if".

### Contracts between myGroNext and Sales Connect or SAP

| Contract                                                      | What it covers                                                       |
| ------------------------------------------------------------- | -------------------------------------------------------------------- |
| [Provisioning](provisioning-contract.md)                      | Logins, stores, block/unblock, resend                                |
| [Catalogue](catalogue-contract.md)                            | Products and photos feed                                             |
| [Offers](offers-contract.md)                                  | Brand offers and bundles feed                                        |
| [Affinity](affinity-contract.md)                              | "Frequently bought together"                                         |
| [Delivery](delivery-contract.md)                              | Dispatch and delivery state                                          |
| [Announcements](announcements-contract.md)                    | The announcement bar                                                 |
| [Letters](letters-contract.md)                                | Letters to stores                                                    |
| [Notifications](notifications-contract.md)                    | In-app and message alerts                                            |
| [Notify settings and broadcasts](notify-settings-contract.md) | myGroNext Settings, Send notification                                |
| [Push](push-contract.md)                                      | Phone and web push                                                   |
| [Order requests](order-request-contract.md)                   | Cart, order and change requests                                      |
| [Team and issues](team-issues-contract.md)                    | Your GroNext team, Report a problem                                  |
| [Account deletion](account-deletion-contract.md)              | Delete my account                                                    |
| [Partner activity](partner-activity-contract.md)              | Staff read of one person's activity (Sales Connect Activity panel)   |
| [Broadcast stats](broadcast-stats-contract.md)                | Staff read of who got a notification and what they did (See results) |
| [PDF store](pdf-store-contract.md)                            | Invoice and credit note PDFs                                         |

### Legal

[Privacy notice](legal/privacy-notice.en.md), [terms of use](legal/terms-of-use.en.md), [login consent](legal/consent-notice-login.en.md), [DPDP checklist](legal/dpdp-compliance-checklist.md), [service providers](legal/service-providers-internal.md).

## Keeping the docs current

Every change to behaviour, configuration, API, database, deploy steps, alerts or screens updates its page in the same pull request. [AGENTS.md](../AGENTS.md) says which page owns which area, and CI checks it (job `docs`).
