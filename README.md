# myGroNext

Partner portal for GroNext (my.gronext.in): a TypeScript monorepo with API, sync worker, web and mobile apps.

## Prerequisites

- Node 22 (see `.nvmrc`)
- pnpm 10 (via `corepack enable`)

## Commands

- `pnpm lint`
- `pnpm typecheck`
- `pnpm test`
- `pnpm --filter @mygronext/api test:focus [file or -t pattern]` is plain `vitest` for focused local work. `pnpm test` in `apps/api` also enforces the route coverage gate (every non-public route's leak and role test must run and pass), plus the three "route coverage gate" tests; it rejects `-t`/`--testNamePattern`, and filtered, sharded or skipped runs fail there by design.
- `pnpm build`

## Local database

```
cp infra/dev/.env.example infra/dev/.env   # dev-only placeholder values, git-ignored
pnpm db:up                                 # Postgres 17 + Redis 7 on 127.0.0.1
pnpm --filter @mygronext/db migrate        # bootstrap (admin: roles, passwords) then migrate (as portal_owner)
pnpm db:down
```

Export the variables in `infra/dev/.env` into your shell before running `migrate`.
