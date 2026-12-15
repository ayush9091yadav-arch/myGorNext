# Logs and the audit log

Who this is for: the operator who must find out what happened. It says where each log lives, how to read it, what is never written to it, and how to keep the server's own audit log.

There are four different records. Do not mix them up.

| Record         | What it is                                                                                                                                                                    | Where                                                                                  |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Container logs | What each program prints: errors, sync results, access lines                                                                                                                  | Docker, per container (`docker logs`); the API and the worker also in the host journal |
| `audit.event`  | Security and admin actions inside the database (who did what, ids only; includes `partner_activity.lookup`: which Sales Connect user looked at which Partner User's activity) | Postgres, schema `audit`                                                               |
| `audit.alert`  | The alerts that are e-mailed to you                                                                                                                                           | Postgres, schema `audit`                                                               |
| `AUDIT-LOG.md` | The history of what **people** did to the server                                                                                                                              | `/srv/mygronext/AUDIT-LOG.md`                                                          |

## Container logs

Every container writes to standard output.

- **`api`, `sync-worker`, `traefik`, `nginx` and `postgres`: the host journal** (Docker's `journald` log driver, tags `mygronext-api`, `mygronext-sync-worker`, `mygronext-traefik`, `mygronext-nginx` and `mygronext-postgres`; push review 09-12-2026, finding 5; Traefik, nginx and Postgres added by the web and infrastructure review of 09-12-2026). On the R440 the last three apply once the one-time edit of `compose.r440.yml` in [infra/r440/README.md](../../infra/r440/README.md#one-time-edit-of-the-live-composer440yml) is made; until then they still use `json-file`. A `json-file` log is deleted together with its container, and every release makes new containers, so before this the worker's log of "the last few days" was gone after each deploy (the push failure reasons with it). The journal keeps the lines after the container is replaced. Size and age: the host journal's own limits (`journalctl --disk-usage`; by default at most 10 % of the disk, capped at 4 GB, oldest lines dropped first); the journal must be persistent (`/var/log/journal` exists, as on the R440). Reading it needs the `adm` or `systemd-journal` group (the R440 login has `adm`).
- **Every other service** (PgBouncer, Redis): Docker's `json-file` driver, rotated at **10 MB, 5 files per container** (about 50 MB each; older lines are gone, and so is everything when the container is recreated).

Applied by a release: the compose files in `infra/compose/` carry it; on the R440 the same `logging:` block must be in `compose.r440.yml` of the deploy kit ([release](release.md)). Until then the live API and worker still use `json-file`.

**Journal rate limit (owner step, root, once).** The access lines of Traefik and nginx can burst past journald's default limit (10,000 lines per 30 seconds) and lines would be dropped silently. Raise it:

```sh
sudo install -d /etc/systemd/journald.conf.d
printf '[Journal]\nRateLimitIntervalSec=30s\nRateLimitBurst=50000\n' | sudo tee /etc/systemd/journald.conf.d/mygronext.conf
sudo systemctl restart systemd-journald
```

Read them from `/srv/mygronext/deploy`:

```sh
./dc.sh logs --since 30m sync-worker            # one service
./dc.sh logs -f api                             # follow (both copies)
./dc.sh logs --since 2h sync-worker | grep -E 'job failed|failed|refused'
docker logs --since 1h mygronext-api-1          # one container by name
# API and worker, also from containers an earlier release replaced (the host journal):
journalctl -t mygronext-sync-worker --since "96 hours ago" -o cat | grep -E 'job failed|push failed'
journalctl -t mygronext-api --since today -o cat | jq -r 'select(.level>=40)'
journalctl CONTAINER_NAME=mygronext-api-2 --since -2h -o cat   # one API copy
```

| Service                | What is in it                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `traefik`              | Access log in JSON. `ClientHost` is the real visitor address (NAT is off on the FortiGate). Headers are dropped. Also certificate (ACME) messages.                                                                                                                                                                                                                                                                                                   |
| `nginx`                | Access log; the first field is the real client address.                                                                                                                                                                                                                                                                                                                                                                                              |
| `api` (two containers) | JSON lines: method, path without query string, status, a request id. Errors carry a code. The level is `LOG_LEVEL` (`info`).                                                                                                                                                                                                                                                                                                                         |
| `sync-worker`          | JSON lines per job: `job`, `outcome`, store id. Look for `job failed`, `daily job failed` (with `reason`, a readable `cause`, and `errno` / `table` when known: [monitoring](monitoring-and-alerts.md#the-worker-itself)), `job stalled`, `notification queue late`, `push failed` (`reason`), `message row failed, moved to failed`, `account_sync`, `catalogue_sync`, `otp send failed`, `message send failed`, `provisioning receiver listening`. |
| `postgres`             | Connections and disconnections are logged. **No statements, no parameters** (`log_statement=none`, parameter logging off, `log_error_verbosity=terse` so error lines carry no DETAIL/CONTEXT/QUERY text; a mobile number in a query cannot leak).                                                                                                                                                                                                    |
| `redis-*`              | Start and persistence messages only.                                                                                                                                                                                                                                                                                                                                                                                                                 |

A logged line has a `time` (milliseconds since 1970; `date -d @<seconds>` converts), a numeric `level`, and fields. Use `grep`, or pipe to `jq` if it is on your machine: `./dc.sh logs --since 10m api | jq -r 'select(.level>=40)'` (level 40 is warn, 50 is error).

A request id (`x-request-id` in the response and the `id` field in the log) ties an API line to what a store saw. Ask the store for the time and the screen.

## What is never logged

The API and the worker mask or drop these before a line is written (`apps/api/src/logger.ts`, `apps/sync-worker/src/logger.ts`):

- **Login codes, session ids, cookies, authorization headers, tokens, secrets, passwords, signatures, keys and PINs.** Any field whose name matches is replaced by `[Redacted]`. Any field ending in `code` is redacted, so a verification code cannot appear.
- **Request bodies and query strings.** Only the method and the path.
- **Mobile numbers**: masked to the last 4 digits (`******1234`). **E-mail addresses**: masked to the last 4 characters.
- **Database error details**: a Postgres error's own `detail`, `where`, `hint` and query text are redacted (they can quote row values).
- **WhatsApp and push provider answers**: only the HTTP status is kept, because the body can hold the number, the code or the token.
- **Postgres statements and parameters** (as above).
- **Alert e-mails and audit rows carry ids and codes only.** The digest masks mobiles to 4 digits.

What **is** in the logs: store ids, person ids and references, request ids, the real client address (Traefik, nginx), last 4 digits of numbers, job names and outcomes. Treat the logs as personal data: do not paste them into chats or tickets without removing addresses and ids.

## How to read the database

Open a SQL shell as the database owner (local socket, no password; the login is already in the `docker` group):

```sh
cd /srv/mygronext/deploy
./dc.sh exec -T postgres psql -U postgres -d mygronext <<'SQL'
-- the newest alerts
select id, at, severity, code, detail from audit.alert order by id desc limit 20;
-- the newest audit events
select at, action, detail from audit.event order by id desc limit 30;
-- who changed the daily OTP cap
select at, detail from audit.event where action = 'login.otp_daily_cap' order by id desc limit 5;
SQL
```

These only read. Do not run anything else without a backup and a reason ([Release step 2](release.md)).

### App attestation lines (API log)

Every code request (`POST /v1/auth/otp/request`) writes one line with message `otp.request timing`: `outcome` (`accepted`, `limited`, `locked`, `paused`, `closed`), `client`, `totalMs`, `turnstileMs` (the Cloudflare check; absent for the store reviewer's number) and `dbMs` (the `auth.request_otp` call). Milliseconds only: never a number, code, token or address. The wait for the message itself is `sent_at - created_at` on `otp.challenge` (set when the worker handed the code to WhatsApp; empty if it never was). The worker's `otp sent` line carries `providerMs`: how long WhatsApp (Meta's Cloud API) took to accept the message (from 09-12-2026). The API's request log has no `/v1/auth/*` line once the container restarted since (docker logs start again); Traefik's access log keeps them longer (`RequestPath`, `Duration`).

From app 1.1.0 with `ATTEST_MODE` `observe` or `enforce` (Ruling 533), every proof the API checks writes one line with message `attest.result`: `platform` (`ios` / `android`), `kind` (`attestation`, `assertion`, `play`), `result` (`pass`, `fail`, `unavailable`, `challenge_invalid`), a fixed `reason` word for a failure (an iPhone object that cannot be read says which part: `malformed_cbor`, `malformed_shape` or `malformed_authdata`), the `mode` and the time taken in `ms`. Never a challenge, token, key id or number. `attest.key_busy` (warning) marks an iPhone key used more than 50 times in a day.

Count a day of results before switching to `enforce` (at least 98 % `pass` from 1.1.0 phones over two weeks):

```sh
docker logs --since 24h <api container> 2>&1 | grep '"attest.result"' | jq -r '[.platform,.result,(.reason // "")] | @tsv' | sort | uniq -c | sort -rn
```

A sign-in whose code request passed in `enforce` has `attest: ios` or `attest: android` in the `detail` of its `login.ok` / `login.new_device` audit event.

### The audit tables

`audit.event` has: `at`, `actor_person_id`, `firm_id`, `action`, `detail` (JSON, ids and codes only), `request_id`. `audit.alert` is described in [Monitoring and alerts](monitoring-and-alerts.md#how-an-alert-reaches-you).

Examples of `action` values (not complete): `login.review` (a sign-in with the reviewer code), `login.otp_daily_cap` (the cap changed), `provisioning.held_applied`, `provisioning.unlock_login`, `provisioning.firm_auto_activate` (a store was activated from SAP on its first approved login), `document.pdf_replaced`, `document.view` (a document detail opened, review 09-12; not shown on the staff Activity timeline), `order.submit_refused` with code `store_changed`, `device.evicted`, `session.abroad`, and every `admin.*` command run from the CLI (`firm:activate`, `person:block`, `otp:pause`, ...).

**Retention:** there is **no purge job** for `audit.event` and `audit.alert`: they grow until someone prunes them (see [Security](../security.md)). The design says to keep the audit log 3 years and application logs 1 year; container logs are far shorter today (rotation above). Login records are purged daily at 03:00 IST (codes 24 hours, devices 90 days after last use), resolved reports after `ISSUE_RETENTION_DAYS` (730), usage events after `USAGE_RETENTION_MONTHS` (24), notices after 90 days.

## The server audit log

`/srv/mygronext/AUDIT-LOG.md` is the written history of what people did on the R440 for myGroNext. The owner asked for **every action** on the server to be recorded. A second copy is kept on the office PC.

Rules:

- **One entry per action**, in order, newest at the bottom. Times in IST.
- **Say who** (the owner, or the assistant working for the owner) **and why** (the owner's word, in a few words).
- **Never a secret**: no token, password, key, full phone number, e-mail address or store name. Names of settings are fine. Say "value not logged" when a value was set.
- **Rows are never edited.** A mistake is fixed by a new entry that says what it corrects (the first day's log has one such correction).
- **Reads are logged too** when they were a deliberate look at the server (the first entries are read-only checks).
- Name the **backup folder** the change can be undone from, and the **checks** that passed.
- Write the entry **before** a change that could break things (the release flow does it after the backup and before the change; see the template in [Release](release.md#the-audit-log-entry)), then add a line when it is done.

Two styles exist in the file. The early rows are a table (`When (IST)`, `Who`, `Action`, `Why / result`). From 4 December the entries are a heading `## YYYY-MM-DD HH:MM IST: <title>` followed by short bullets (backup, settings changed, checks, rollback). Use the heading style.

Other places that record changes: the pull requests (what code and why, with the test results), Sales Connect's own version history for its settings, and the decisions file for the owner's rulings.

## Related

- [Operations overview](README.md)
- [Monitoring and alerts](monitoring-and-alerts.md)
- [Release a new version](release.md)
- [Security](../security.md)
- [Architecture](../architecture.md)
