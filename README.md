# myGroNext

myGroNext (my.gronext.in) is GroNext's app for its business customers (stores): outstanding and documents from SAP, the product catalogue, offers and order requests. It is a TypeScript monorepo with an API, a sync worker, a web app and a mobile app (iOS and Android).

All documentation is in [docs/README.md](docs/README.md): setup, architecture, operations, guides, contracts and decisions. Rules for contributors (including "update the docs with the code") are in [AGENTS.md](AGENTS.md).

## Quick start

Needs Node 26 (`.nvmrc`), pnpm 10 (`npm install -g pnpm@10`) and Docker.

```
pnpm install
cp infra/dev/.env.example infra/dev/.env   # dev-only placeholder values, git-ignored
pnpm db:up                                 # Postgres 19 + PgBouncer + Redis 8 on 127.0.0.1
set -a; . infra/dev/.env; set +a           # sets NODE_ENV=development; without it the production checks apply
pnpm --filter @mygronext/db migrate        # bootstrap roles, then migrate
pnpm build
```

Then run the worker, the API and the web app, create a test login, and sign in with the fake WhatsApp inbox: see [docs/developer/setup.md](docs/developer/setup.md). It also covers fixtures (account data, catalogue, MinIO PDFs, deliveries, the app-store review demo), the mobile app and every dev-only endpoint.

## Commands

- `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`
- `pnpm --filter @mygronext/api test:focus [file or -t pattern]` is plain `vitest` for focused work; `pnpm test` in `apps/api` also enforces the route coverage gate and rejects filtered runs by design.
- `pnpm db:up` / `pnpm db:down` start and stop the local Postgres and Redis.

Details, the CI jobs and the audit exception: [docs/developer/testing-and-ci.md](docs/developer/testing-and-ci.md).

## Where things are

- Repository layout: [docs/developer/repo-map.md](docs/developer/repo-map.md)
- Every environment variable: [docs/reference/configuration.md](docs/reference/configuration.md)
- Migrations: [docs/developer/migrations.md](docs/developer/migrations.md)
- Deploy and rollback: [docs/deploy/deploy-runbook.md](docs/deploy/deploy-runbook.md), [docs/deploy/rollback-runbook.md](docs/deploy/rollback-runbook.md), [docs/deploy/go-live-checklist.md](docs/deploy/go-live-checklist.md); servers and compose files: [infra/README.md](infra/README.md)
- Owner decisions (Rulings): [docs/decisions.md](docs/decisions.md)
