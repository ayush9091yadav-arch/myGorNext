# Local prod-like rehearsal, 22-11-2026

Plan 5a, Ruling 167. Run on the developer PC (not a VM, not a live server), branch
`feat/deploy-readiness`, with `MYGRONEXT_TAG=p5a-rehearsal`:

```sh
pnpm --filter "@mygronext/sync-worker..." build
MYGRONEXT_TAG=p5a-rehearsal infra/rehearsal/run.sh /tmp/<scratch dir>
```

**Result: `Rehearsal PASSED (47 checks)`**, twice in a row from a clean machine state (the second
run without `--keep`, which also proved the clean-up: no container, volume or network left).

Run again after the whole-branch review (rulings 172-175), on images built from the reviewed
commit: **`Rehearsal PASSED (48 checks)`**. The added check runs the core `check-config` service
and a one-off API check beside the running stack (Ruling 174).

Run again for plan 14 (the S3 PDF source, Rulings 282-292), branch `feat/pdf-source`, on images
built from commit `fe79037` and again from the final commit `c6e5018` (`MYGRONEXT_TAG=p14-c6e5018`, web `WEB_BUILD=check`):
**`Rehearsal PASSED (54 checks)`**. New checks: the MinIO stand-in over TLS with the rehearsal
CA; the writer key only puts and the reader key only reads (no put, no delete); the
production-mode worker image reads the store (`pdf-source.js check`); four more unsafe PDF
settings refused by the image (http endpoint, the metadata address, a shipped secret,
`PDF_SOURCE_DIR` in production); the synthetic PDFs uploaded with the writer key, 180 published
through `S3PdfSource` with the reader key, and one document PDF (2,311 bytes) opened through nginx
and the API. Two rehearsal fixes on the way: the MinIO container's non-root uid 65532 is allowed
in the hardening check, and phase B's fake order receiver no longer inherits the http order URLs
and keys (the development-mode worker refused them since the ordering settings were added).

Run again after the plan 14 review (Rulings 293-296), on images built from commit `0afe60f`
(`MYGRONEXT_TAG=p14-0afe60f`, web `WEB_BUILD=check`): `compose.test.sh: PASS` and
**`Rehearsal PASSED (54 checks)`**. The same checks now run through the connect-time address check
(the production-mode worker reaches MinIO on the core bridge by name), the 5-minute store hold,
migration 031 on the fresh install, and `pdf-source.js check` with its missing-PDF probe against
the get+list reader; 180 synthetic PDFs published. Replacing a published copy is covered by the
worker's tests, not by the rehearsal.

## What ran

- The production compose files `infra/compose/core.yml` and `dmz.yml` with the rehearsal overrides
  (`infra/rehearsal/*.override.yml`: volumes from the scratch directory, one docker network
  `mygronext-rehearsal-lan` standing in for the VLANs).
- The three images built from the Dockerfiles: `mygronext-api` (317 MB), `mygronext-sync-worker`
  (514 MB) and `mygronext-web` (85 MB). The web image was a `WEB_BUILD=check` build (Cloudflare's
  test site key), because the release build correctly refuses the placeholder help number and the
  missing privacy texts.
- Synthetic secrets from `gen-env.sh`: random hex passwords and keys, a fresh private CA, and the
  age key pair for the backups. Nothing real; nothing reached Meta, Cloudflare, SAP or Sales
  Connect.

## Results

### Phase A: strict production mode

| Check                                                                                                                                                                                                                                                                                   | Result |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Core Postgres (TLS, pg_hba, uid 999, cap_drop ALL) and Redis healthy                                                                                                                                                                                                                    | PASS   |
| Fresh-install bootstrap and migrations through the `migrate` service (superuser over TLS from the core bridge)                                                                                                                                                                          | PASS   |
| `migrate` again: idempotent                                                                                                                                                                                                                                                             | PASS   |
| `migrate status`: 23 applied, 0 pending                                                                                                                                                                                                                                                 | PASS   |
| Sync worker healthy in production mode                                                                                                                                                                                                                                                  | PASS   |
| nginx (web image), 4 API replicas and Redis healthy in production mode                                                                                                                                                                                                                  | PASS   |
| `check-config` in the API and the worker: `config ok`                                                                                                                                                                                                                                   | PASS   |
| Edge: CSP, HSTS, server tokens off, `/v1/ready` 404, `/v1/health` 200, `/v1/me` 401, login slides 200, a body over 1 MB 413                                                                                                                                                             | PASS   |
| Postgres from the "LAN": verify-full TLS works; plain TCP, `portal_sync` and `postgres` from the DMZ range, and a wrong host name are refused                                                                                                                                           | PASS   |
| Every container non-root with cap_drop ALL; all but Postgres read-only                                                                                                                                                                                                                  | PASS   |
| Provisioning receiver on the core address refuses an unsigned call (401)                                                                                                                                                                                                                | PASS   |
| The images refuse 14 unsafe production settings (Turnstile test secret, no verify-full x2, dev password, wrong role, no desk number, synthetic number, fake Turnstile, Redis without password, shipped dev key, shared key, fake WhatsApp sender, placeholder SAP host, issue push off) | PASS   |

### Phase B: development fakes on the same stack

Only the API and the worker were recreated in development mode, for the fake WhatsApp sender, the
fake Turnstile and the fake Sales Connect issue receiver. The database, Redis, nginx, network and
TLS stayed as in phase A.

| Check                                                                                                                                                                          | Result |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| Synthetic catalogue, account data and an Owner seeded over TLS (dev-seed through the provisioning receiver)                                                                    | PASS   |
| Login: OTP requested (202), code read from the fake sender, verified, privacy accepted, firm picked                                                                            | PASS   |
| Home: account summary, credit card, GroNext team card                                                                                                                          | PASS   |
| Shop: catalogue home, product list (25 items), product page, no stock field in any answer                                                                                      | PASS   |
| Reports: Outstanding, ledger                                                                                                                                                   | PASS   |
| PDFs: ledger PDF (39 KB); a document PDF loaded by the dev account sync from its fixture PDFs (a development-only source; production has none until the S3 source, Ruling 169) | PASS   |
| Report a problem: sent (201), pushed to the fake Sales Connect receiver, listed for the partner                                                                                | PASS   |
| Logout (204); the old session is then 401                                                                                                                                      | PASS   |
| The Postgres log holds no statement or parameter text after a login                                                                                                            | PASS   |
| Encrypted backup from the core container (`pg_dump` through the socket, age): 3.1 MB                                                                                           | PASS   |
| Restore drill into a throwaway container: migrations=23, firms=3, RLS forced, grants ok                                                                                        | PASS   |
| `pg-restore.sh` into a new database on the core container, checked                                                                                                             | PASS   |

### Phase C: rollback drill

| Check                                                                            | Result |
| -------------------------------------------------------------------------------- | ------ |
| Switch to the previous image tag and forward again: healthy both ways, data kept | PASS   |

## Found and fixed during the rehearsal

- The image build stalled for 15+ minutes in `pnpm deploy` on a slow registry. It now uses the
  pnpm store and metadata caches (`--prefer-offline`).
- An empty `VITE_TURNSTILE_SITE_KEY` build argument hid the check build's test key. The check
  build now unsets it.
- Seed scripts on the host reached Postgres through the LAN NAT, which `pg_hba` correctly
  refused. The rehearsal now gives Postgres a fixed core address in its certificate, so the host
  connects from the core bridge like the worker.
- Test-script fixes only: CRLF in response headers, the 202 status of the OTP request, and the
  `{ data, asOf }` envelope.

## Not covered (by design, Ruling 167 and 169)

- The VLAN split and FortiGate rules: one docker network stands in for both ranges.
- Cloudflare tunnel, real Turnstile, the WhatsApp Cloud API, SMTP, SAP and Sales Connect.
- AWS S3 and Inkwell: MinIO stands in for the bucket and `scripts/pdf-upload.ts` for Inkwell;
  real Crystal PDFs are the owner's `pdf-source.js match` check (Ruling 291).
- The release web build (needs the owner's texts and site key; it refuses without them, checked).
- Real devices (deploy runbook step 10).
