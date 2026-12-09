# Architecture

Who this is for: developers and the technical operator. It explains how the parts fit, where data flows, and what each database role may do.

## Which layout is current

Production today is **one host, the Dell R440**, running one Docker Compose project (`mygronext`). The compose file for it, `compose.r440.yml`, and its scripts (`dc.sh`, `setup-r440.sh`, `firewall-r440.sh`, `gen-keys.sh`, `make-nginx-template.sh`, backup scripts) live in `/srv/mygronext/deploy` on the server. They are **not in this repository** (not verified whether they are copied anywhere else). The environment file is `/srv/mygronext/config/r440.env`.

The repository ships a two-VM layout instead (`infra/compose/dmz.yml` for a DMZ VM, `infra/compose/core.yml` for a core VM, with cloudflared in front). `infra/README.md` and `docs/deploy/deploy-runbook.md` describe that layout, which is the original design of 16-11-2026 and the one the rehearsal was run against. It is a valid way to deploy; it is not what runs today. Both use the same images and the same application code.

| Aspect           | R440 single host (current)                                                                                                                                                                                                                                                                                                                                                                                                                                      | DMZ + core VMs (in the repo)                                 |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Edge             | Traefik v3 on ports 80 and 443, Let's Encrypt (HTTP-01), DNS only, no Cloudflare proxy. FortiGate forwards 80 and 443 with NAT off so client IPs arrive unchanged                                                                                                                                                                                                                                                                                               | cloudflared tunnel, no open inbound port                     |
| Web              | nginx (the `mygronext-web` image) behind Traefik                                                                                                                                                                                                                                                                                                                                                                                                                | nginx on the DMZ VM                                          |
| API replicas     | 2                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 4                                                            |
| Redis            | `redis-api` (on the `app` network) and `redis-core` (on the `db` network)                                                                                                                                                                                                                                                                                                                                                                                       | one on each VM                                               |
| Postgres         | one container, TLS, `internal` Docker network, no published port                                                                                                                                                                                                                                                                                                                                                                                                | on the core VM, TLS, reachable from the DMZ by `pg_hba` rule |
| Worker           | `sync-worker` (two database pools on `DATABASE_URL_SYNC`: 6 connections for the jobs (a job waits up to 15 s for a free one; Ruling 549), 2 only for login codes and security alerts, so a long job cannot delay a code; SMTP connect, greeting and socket timeouts 20 s) on the `db` and `egress` networks; the only container allowed to reach SAP and Sales Connect (a host firewall rule blocks the API and edge networks from opening new LAN connections) | on the core VM                                               |
| Client IP header | nginx sets `x-client-ip` from Traefik's address (`TRUST_PROXY_HEADER=x-client-ip`; believed only from a peer in `TRUSTED_PROXY_CIDRS`, default private ranges)                                                                                                                                                                                                                                                                                                  | `cf-connecting-ip` from Cloudflare                           |
| Country header   | nginx sets `x-client-country` to the constant `IN` (there is no country source), so the India-only checks cannot see a foreign country there                                                                                                                                                                                                                                                                                                                    | `cf-ipcountry` from Cloudflare                               |
| HSTS             | set by Traefik                                                                                                                                                                                                                                                                                                                                                                                                                                                  | set by nginx                                                 |

The R440 nginx template is derived from `infra/nginx/portal.conf.template` by `make-nginx-template.sh` (it drops the Cloudflare header pass-through and nginx's HSTS, and adds the two headers above).

The rest of this page describes the code, which is the same in both.

## Component overview

```mermaid
flowchart LR
  subgraph Clients
    W[Web / PWA]
    M[Android and iPhone app]
  end
  subgraph Edge
    T[Traefik or cloudflared]
    N[nginx + static web]
  end
  subgraph App["app network"]
    A[API x2 to x4<br/>NestJS + Fastify]
    RA[(redis-api<br/>sessions, counters)]
  end
  subgraph Core["db network"]
    PG[(PostgreSQL 19<br/>TLS, RLS)]
    RC[(redis-core)]
    SW[sync-worker<br/>timers + receivers]
  end
  subgraph External
    SAP[(SAP Business One<br/>SQL Server, read-only)]
    SC[Sales Connect<br/>Xcelerate]
    S3[(S3: Inkwell PDFs)]
    WA[Meta WhatsApp Cloud API]
    PUSH[FCM, APNs, Web Push]
    CF[Cloudflare Turnstile]
  end
  W --> T
  M --> T
  T --> N
  N -->|/v1| A
  A --> RA
  A -->|portal_api, portal_auth| PG
  SW -->|portal_sync| PG
  SW --> RC
  SW -->|SELECT only| SAP
  SC <-->|signed feeds and pushes, https| SW
  SW --> S3
  SW --> WA
  SW --> PUSH
  A -->|siteverify| CF
```

Rules the layout enforces:

- The API never talks to SAP, Sales Connect, S3, WhatsApp or the push services. It only reads and writes Postgres and its own Redis.
- The worker is the only SAP client (`apps/sync-worker/src/sap/sap-reader.ts`, one SELECT per call, `sql-guard.ts` rejects anything else). Nothing enqueues from the API to the worker: they talk through Postgres tables (outboxes, `NOTIFY`) only (Ruling 34).
- Sales Connect never calls into the API. It posts to the worker's provisioning receiver and the worker pulls everything else.
- Internet-facing parts hold no SAP settings.

The BullMQ queue `sync` (`apps/sync-worker/src/queues.ts`) is created at start, but **no job is defined on it**. Every schedule below runs as an in-process timer (`apps/sync-worker/src/schedule.ts`).

## Data flows

### Catalogue and offers

```mermaid
sequenceDiagram
  participant SC as Sales Connect
  participant W as sync-worker
  participant DB as Postgres
  participant P as API
  W->>SC: GET catalogue feed (signed, empty body) every 30 min
  SC-->>W: signed JSON (brands, groups, items, photo URLs)
  W->>W: verify signature, schema, stock-key scan, shrink guard
  W->>SC: fetch photos from the one allowed photo host
  W->>DB: replace catalogue.* in one run (advisory lock)
  W->>SC: offers, letters, pickup feeds (right after, same keys)
  Note over W,DB: bestseller rank after each run
  P->>DB: read as portal_api (catalogue.* has no RLS; prices via dealer.*)
```

Details: `docs/catalogue-contract.md`, `docs/offers-contract.md`, `docs/letters-contract.md`. A run is all or nothing. Stock is never in the feed. Every list feed (catalogue, offers, letters, announcements, team, schemes and scheme progress) has the shrink guard of Ruling 549: a run that empties or halves what is stored is held back (`*_feed_rejected`, reason `shrunk`) unless the document says `emptyConfirmed: true` (empty only) or `CATALOGUE_ALLOW_SHRINK=true`. A letter file the source refuses waits before it is asked again (`catalogue.letter_file.tries`, `next_try_at`, migration 101).

HP product content (feed v1.1, `docs/catalogue-contract.md`): an item may carry an optional `hp` object. The worker validates it per item with `parseHp` (a bad object drops only that item's HP part and is logged), drops any picture, document or video link whose host is not in `HP_CONTENT_HOSTS`, and writes it to `catalogue.item.hp` (jsonb, migration 089; replaced on every run, gone when the feed stops sending it). Only the product detail route returns it (`hp`, with HP's warranty wording left out and the companions turned into our own cards); the list never does. HP's pictures and documents are links on HP's hosts: browsers load the pictures directly (the web CSP `img-src` lists HP's two picture hosts), the app loads them without our sign-in headers.

### Account data (SAP)

```mermaid
sequenceDiagram
  participant W as sync-worker
  participant SAP as SAP (SELECT only)
  participant S3 as S3 (Inkwell)
  participant SC as Sales Connect
  participant DB as Postgres
  loop every 15 min, per active store
    W->>SAP: change probe (incremental) or full read
    SAP-->>W: invoices, credit notes, receipts, journal lines, open items
    W->>DB: dealer.account, document, open_item, ledger_line
    W->>S3: manifest and PDFs (own read-only key)
    W->>DB: dealer.document_pdf (checked, stored as bytes)
    W->>SC: delivery states (if DELIVERY_SOURCE=http)
  end
```

The first run of each IST day is always a full refresh (`ACCOUNT_SYNC_MODE=incremental`). Every table carries `synced_at`; the API turns the oldest one into the "as of" time. SAP groups 109 and 110 (internal) are never synced. Bestsellers (SAP units per item over 30 days) are read every 6 hours.

### Provisioning (who may log in)

```mermaid
sequenceDiagram
  participant Staff as Sales Connect staff
  participant SC as Sales Connect
  participant R as Worker receiver :4102
  participant SAP as SAP
  participant DB as Postgres
  Staff->>SC: Partner User Request, approved by Credit Head or System Manager
  SC->>R: POST /provisioning/v1/events (https, HMAC, allowed IP)
  R->>R: verify key id, timestamp, signature, seq
  alt store unknown to myGroNext
    R->>SAP: read customer (one SELECT)
    R->>DB: activate store (audit provisioning.firm_auto_activate)
  end
  R->>DB: person, memberships, event log (idempotent by event id)
  Note over R,DB: not in SAP: quarantine firm_unknown_in_sap<br/>internal group: firm_not_activated
```

See `docs/provisioning-contract.md`. A new Owner, a changed mobile or email, and an unblock are held 24 hours with a notice to the old contact (`provisioning.held_change`, applied by the `held_changes` job). Daily limits cap new users and contact changes (`PROVISIONING_DAILY_NEW_USERS`, `PROVISIONING_DAILY_CONTACT_CHANGES`). A blocked store (`active = false`) is never reactivated by auto-activation. A whole-store `firm.block` / `firm.unblock` from Sales Connect (block-gaps ruling) switches `core.firm.active` off at once (like `firm:deactivate`) or, after the 24 hour hold in `provisioning.firm_state` (migration 098), on again; the `held_changes` job applies the due unblocks. The receiver is on the worker's fixed address and published on the host LAN address only, never through the edge.

### Login

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API
  participant DB as Postgres
  participant R as Redis
  participant W as worker
  participant WA as WhatsApp
  C->>A: POST /v1/auth/otp (mobile + Turnstile token, or the app's attestation proof)
  A->>A: verify Turnstile (siteverify, action otp_request), or the proof by ATTEST_MODE
  A->>DB: auth.request_otp (limits, number lock, spray breaker)
  A->>R: login-flow key (flow secret hash)
  DB-->>W: NOTIFY otp_send (poll every 2 s as fallback)
  W->>DB: auth.claim_otp_sends, auth.set_otp_code (stores HMAC only)
  W->>WA: template gn_login_code
  C->>A: POST verify (mobile + code)
  A->>DB: auth.verify_otp_login
  A->>R: login-ticket (600 s)
  C->>A: complete (privacy, firm choice)
  A->>R: session (hash of sid), person and device sets
  A-->>C: __Host-sid cookie (web) or token in body (app)
```

App attestation (Ruling 533, app 1.1.0 and later, `ATTEST_MODE`): before the code request the app asks `POST /v1/auth/attest/challenge` (public, 30 an hour per IP) for a single-use challenge kept in Redis for 5 minutes (`attest:ch:<hash>`), and sends its proof (Apple App Attest or Google Play Integrity) with the code request. The API verifies an iPhone proof itself (keys and counters in `auth.app_attest_key`) and asks Google (`playintegrity.googleapis.com`, outbound 443 from the API) to decode an Android one. A proof that does not pass is answered before `auth.request_otp`, and the app asks again with Turnstile. Details: [Security](security.md#app-attestation-app-sign-in-from-app-110).

The plain code exists only in the worker's memory and in the WhatsApp call. Limits and lock rules are in [Security](security.md).

### Push, OTA, order requests, PDFs

```mermaid
flowchart TB
  subgraph Push
    D[notify derive every 5 min] --> O[(core.notify_message outbox)]
    O --> NM[notify_messages every 30 s] --> F[FCM / APNs / VAPID web push]
  end
  subgraph OTA
    OF[Owner's offline machine<br/>signs update] -->|copied by hand| UD[APP_UPDATES_DIR read-only]
    UD --> API1[API /v1/public/app-updates] --> PH[Phone checks signature]
  end
  subgraph Orders
    CART[Cart, order request] --> OB[(dealer.order_request outbox)]
    OB -->|order_push 30 s| SC1[Sales Connect SOA]
    SC1 -->|status pull 5 min| ST[dealer.order_*]
  end
  subgraph PDFs
    INK[Inkwell hourly] --> S3B[(S3 bucket)]
    S3B -->|worker, after account sync| DP[(dealer.document_pdf)]
    DP --> API2[API /v1/documents/:id/pdf] --> USER[Store, rate limited]
  end
```

- **Push** is direct FCM and APNs for the app and VAPID Web Push for browsers. No Expo or EAS service. Off unless `NOTIFY_PUSH`/`WEB_PUSH` (worker) and `PUSH_APP`/`PUSH_WEB` (API) are on. The worker writes a heartbeat every minute so the API knows the sender is alive. Contract: `docs/push-contract.md`.
- **OTA**: the update bundle is signed offline with GroNext's own key. The server holds only the public certificate side and the signed files, and never signs. See `docs/deploy/app-release.md`.
- **Order requests**: a request is never a sale; Sales Connect approves it and a person punches it in SAP. Contract: `docs/order-request-contract.md`. Self-pickup, change requests and "help with this order" share the same signed channel.
- **PDFs**: the API serves the stored bytes (`dealer.document_pdf`), never S3. Contract: `docs/pdf-store-contract.md`.

Other channels follow the same pattern (signed `X-Portal-*` or `X-Catalogue-*` headers, HMAC-SHA256, one key set per channel): partner reports (`ISSUE_PUSH`), account deletion (`ACCOUNT_DELETION`), team, announcements, settings, broadcasts, schemes, contact and affinity feeds. Schemes: Sales Connect's Scheme Master is the master and myGroNext only reads it (`docs/schemes-contract.md`); API routes `/v1/schemes` (list, `popups`, `cart-hint`, `for-item/:code`, `photos/:id`, `:code`), price roles only.

### Brand logins (owner 08-12-2026)

A brand's person (a Third Party Employee in Sales Connect, approved by the Credit Head) signs in with a WhatsApp
code in the **app only** and sees the products and brand pages of their allowed brands, nothing of any store.

- Provisioning: `brand.upsert` (a `TPE-` ref, brand codes, last day) creates `auth.person` with `kind = 'brand'`,
  `valid_until` and rows in `auth.brand_scope`. A brand person never holds a membership (trigger).
- Login: `auth.request_otp` treats an active brand person with a brand and within their last day as a real number.
  After the code (and the privacy step) the API makes a session with `brands` (the codes), the placeholder store id
  `BRAND_VIEW_FIRM_ID` (all zeros; no store has it) and role `viewer`. The website answers `brand_app_only`.
- Allow-list: `SessionGuard` answers 403 to a brand session on every handler not marked `@BrandView()`
  (`apps/api/src/scope/brand-view.ts`): `GET /v1/me`, `POST /v1/auth/logout`, `POST /v1/me/logout-all`,
  `POST /v1/events`, `GET /v1/catalogue/brands/:slug`, `/catalogue/products`, `/catalogue/products/:id`,
  `/catalogue/products/:id/similar`, `/catalogue/photos/:id`, `/catalogue/brand-art/:file`, `/catalogue/offers`,
  `/catalogue/offers/:id`. `apps/api/test/brand-login.test.ts` walks the whole router and pins the list.
- Scope: each of those reads filters to the session's brands on the server (another brand's product, photo, offer or
  store is 404; list, search and facets never count it). The dealer key is empty, so no per-store row and no
  store-targeted offer line is ever visible. No GST rate, "bought before", recent views, search history or price-view
  log. Prices: the catalogue NLC (one for every store) unless `BRAND_VIEW_PRICES=false`.
- App screens (owner 09-12-2026: "same as store Home"): a brand login runs the store app's own screens.
  `apps/mobile/src/brand/BrandHome.tsx` is a thin shell in the store shell's shape (search band, the store's `TabBar`
  with Home, Shop and You; a left rail from 600 pt). Home is the store's `HomeScreen`, Shop and every screen opened
  from it the store's `ShopTab`, all in `BrandViewContext`; the store components leave a store's own parts out there
  (`HomeHero`: no Buy again / Wish List / Outstanding shortcuts and no cards; `HomeScreen`: no team sheet; the
  product page as before), and every store read stays unasked (`gatePath`). Three reads those screens need are a
  store's and are never asked: the Home banners, the Home/Shop catalogue read and the search panel.
  `brand/BrandFeeds.tsx` (draws nothing) makes them from reads a brand login may make (`/catalogue/brands/:slug`,
  `/catalogue/products` and its per-category lists, `/catalogue/offers`) with the hook-free `brandHomeModel.ts`, and
  hands them over through `brandView.ts` (`useBrandHero`, `useBrandShopHome`, `brandSearchPanelNow`); `HomeHero`,
  `useCatalogueHome` and the search panel take those in a brand login. You is `BrandYou.tsx`, a short page of the
  store You page's parts (hello, the brands as rows that open each store, what the login shows, Call GroNext, Log
  out). The server still limits every read to the session's brands. No server change.
- App gating in a brand login (Ruling 545; the server allow-list stays the rule, this only keeps dead or store-only
  controls off the screen): `BrandHome.open` drops the store-only Shop routes (`brandRouteAllowed`: `bought`,
  `explain`); `ExplainLink` ("Explain to customer") is not drawn; the Home banner is `BANNER_BARE_CUT` shorter because
  no cards sit over its foot; a login with no brand yet gets `BrandEmpty` on Home and Shop; the search panel's
  completions come from the login's own brands and types (`brandSearchPanel`).
- Revocation: the session cache checks kind, last day (IST, the app clock), status, version and the brand list on every
  request; a change in Sales Connect ends the sessions.
- Usage: `analytics.event` rows with `audience = 'brand'` and `firm_id` null; the sign-in is audited as
  `login.brand` (with the brand codes) beside `login.ok`/`login.new_device`, `firm_id` null.

One channel is read-only and answers a question instead of carrying a feed: **Partner activity** (`docs/partner-activity-contract.md`). Sales Connect (Partner User > Activity) signs `POST /provisioning/v1/activity` on the provisioning receiver (same source-IP and TLS rules) with its own `PARTNER_ACTIVITY_KEYS`; the worker reads one person's usage events, orders, devices and login history (30 days, bounded, mobile masked) and answers signed. It writes one `partner_activity.lookup` audit event per lookup. A second staff read, **Broadcast stats** (`docs/broadcast-stats-contract.md`, Ruling 536), shares that key and receiver: `POST /provisioning/v1/broadcast-stats` answers, for one Sales Connect notification, the counts (stores, people, push reached or failed, notifications off, read, tapped) and a paged per-person table, read on demand from the notices, outbox, read marks and usage events; one `broadcast_stats.lookup` audit event per opening lookup. The worker reaches `audit.event` and the OTP logs only through two security-definer functions (`auth.person_audit_events`, `auth.person_login_log`, migration 096).

## Databases, schemas and roles

One database (`mygronext`). Four login roles, none a superuser (`packages/db/sql/000_roles.sql`, re-run on every bootstrap, so drift is repaired):

| Role           | Used by                                    | RLS           | Timeouts                                                              | May do                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------- | ------------------------------------------ | ------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `portal_owner` | migration runner only                      | bound (FORCE) | `statement_timeout` 30 min, idle-in-transaction 5 min; 5 connections  | Owns every object and runs migrations. Never used by a service.                                                                                                                                                                                                                                                                                                                                                      |
| `portal_api`   | API, the "dealer" pool                     | bound         | `statement_timeout` 5 s, idle-in-transaction 10 s                     | SELECT on `dealer.*` and `catalogue.*`; INSERT or UPDATE only on named per-person tables (cart, wishlist, recent views and searches, notification reads, letter reads, price views, order issue photos, usage events, push amounts); INSERT audit events and alerts; add request counts to `audit.outside_traffic`. Cannot read `core.firm`, `auth.*` or `otp.*`.                                                    |
| `portal_auth`  | API, the "auth" pool                       | bound         | `statement_timeout` 5 s, idle-in-transaction 10 s                     | Read `auth.person`, `auth.membership`, `core.firm`; column-level updates (last login, privacy version, device usage); insert and delete trusted devices; read and write `auth.app_attest_key` (App Attest public keys and counters); call the OTP functions (`auth.request_otp`, `auth.verify_otp`, ...); insert outbox rows, audit events and alerts. No access to the `otp` schema except through those functions. |
| `portal_sync`  | sync worker, admin CLI, backups (URL mode) | **BYPASSRLS** | `statement_timeout` 10 min, idle-in-transaction 5 min; 15 connections | SELECT, INSERT, UPDATE, DELETE on `core`, `dealer`, `auth`, `catalogue`, `provisioning`, `content`; claim and send OTP codes through functions; insert audit events (read only one person's rows, through `auth.person_audit_events`, migration 096); purge. No TRUNCATE.                                                                                                                                            |

Every login role also has a connection limit, re-asserted by `bootstrap()`: `portal_api` 55, `portal_auth` 60, `portal_sync` 15, `portal_owner` 5, `portal_pooler` 3 (sizing in [connection-pooler.md](connection-pooler.md#sizing)). Passwords are SCRAM verifiers set by `bootstrap()`. `pg_hba` allows each role only from its own host (`infra/postgres/pg_hba.conf.template`, `hostssl`, everything else rejected). In production the services refuse database URLs without `sslmode=verify-full` and the private CA, and refuse shipped or short passwords (`apps/api/src/prod-checks.ts`).

Schemas:

| Schema         | Holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | RLS                                                       |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `auth`         | `person` (`kind` store or brand, `valid_until`), `brand_scope`, `membership`, `trusted_device`, `login_control` (pause switch, daily cap, cache epoch), `message_outbox`, `push_subscription`, `device_info` (the app's last report of its build and notification state, per trusted device; staff report only, Ruling 534; `portal_auth` writes, `portal_sync` reads), `deletion_request`, `app_attest_key` (App Attest keys of iPhone installs, Ruling 533; `portal_auth` only); the OTP and review-login functions                                                                                                                       | none (person-level)                                       |
| `otp`          | `secret` (HMAC key), `challenge`, `request_log`, `fail_log`, `number_lock`, `burnt_code`, `lock_log`, `network_pause`. pgcrypto lives here.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | none; reachable only through `SECURITY DEFINER` functions |
| `core`         | `firm` (`card_code`, `group_key`, `active`, `demo`), account sync state, notification outbox and state, WhatsApp opt-outs, push channel                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | none (no financial data)                                  |
| `dealer`       | Everything per store: account, ledger lines, open items, documents and lines, PDFs, delivery state, price views, bought items, cart, orders, notifications, scheme progress, ledger lines and pop-ups seen (`scheme_progress`, `scheme_line`, `scheme_seen`, migration 085), team card, partner issues, wishlist, letters and announcements per store                                                                                                                                                                                                                                                                                       | **forced**, per `firm_id`                                 |
| `catalogue`    | Brands, groups, items, photos, offers and bundles (an offer line's optional `dbd_pct`, the store's own cost of a finance line, migration 094), letters, announcements, affinity, bestsellers, settings, schemes (`scheme`, `scheme_slab`, `scheme_item`, `scheme_sync_state`, migration 085; `scheme_photo`, 087: forced RLS through the store's own scheme progress), search misses. Same for every store, except offer lines limited to selected stores (`offer_line_store`, migration 084: no grant to `portal_api`; the API reads `catalogue.store_line_ids()`, a security-definer function that answers for the request's store only). | none                                                      |
| `content`      | Login slides, home banners, brand art, hero art                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | none                                                      |
| `provisioning` | `event` (idempotency), `held_change`, `quarantine`, `admin_block`, `membership_block`, `person_seq`, `firm_state`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | none                                                      |
| `analytics`    | `event` (usage events)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | insert-only policy for the API                            |
| `audit`        | `event` (append-only: ids and codes, no personal data), `alert`, `outside_traffic` (requests from outside the office per minute: a count only; written by the API, read and trimmed by the worker)                                                                                                                                                                                                                                                                                                                                                                                                                                          | none                                                      |

`dealer.credit_snapshot` has no credit-limit column on purpose. The full table list is in `packages/db/migrations/`; migrations are numbered and immutable after merge (see [migrations](developer/migrations.md)). The SQL is the source of truth; `packages/db/src/schema.ts` mirrors it.

```mermaid
flowchart LR
  subgraph roles
    API[portal_api]
    AUTH[portal_auth]
    SYNC[portal_sync BYPASSRLS]
  end
  API -->|SELECT, RLS-filtered| DEALER[(dealer.*)]
  API -->|SELECT| CAT[(catalogue.*)]
  AUTH -->|read, column updates| AU[(auth.person, membership, trusted_device)]
  AUTH -->|functions only| OTP[(otp.*)]
  SYNC -->|read and write| DEALER
  SYNC -->|read and write| CAT
  SYNC -->|read and write| AU
  SYNC -->|read and write| PROV[(provisioning.*)]
  SYNC -->|functions| OTP
```

## Row-level security and the transaction pattern

Every per-store table has `ENABLE` and `FORCE ROW LEVEL SECURITY` and one policy:

```sql
USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid)
```

A missing or empty key gives zero rows, and a non-uuid value raises. There is no `TO` clause, so it binds every role without `BYPASSRLS` (the owner included).

The API sets the key in `DealerDb.run` (`apps/api/src/scope/dealer-db.service.ts`):

```mermaid
sequenceDiagram
  participant H as Route handler
  participant D as DealerDb.run
  participant PG as Postgres (portal_api)
  H->>D: run(session, fn)
  D->>PG: BEGIN (or REPEATABLE READ READ ONLY for a snapshot)
  D->>PG: SELECT set_config('app.dealer_id', session.firmId, true)
  D->>PG: fn(tx): queries
  D->>PG: COMMIT
  D->>PG: SELECT current_setting('app.dealer_id', true)
  Note over D,PG: not empty? the connection is destroyed, not returned to the pool
```

Points that matter:

- The firm id comes from the server-side session, never from the request.
- `set_config(..., true)` is transaction-local, so the key vanishes at COMMIT or ROLLBACK even on a pooled connection. After each run the service checks the key is empty and destroys the connection if not (Ruling 17).
- A catalogue guard test asserts the exact policy expression, no extra permissive policy and no materialised view in `dealer`. A two-store leak test runs against every non-public route; the API test gate fails if a route lacks one.
- `portal_sync` has `BYPASSRLS` because it writes for every store. That is why only the worker may hold it, and why it never runs on an internet-facing host.
- A new per-store table must add the policy and a test; see [coding rules](developer/coding-rules.md).

## Redis

Redis is used by the API for sessions and short-lived counters, and by nothing else. It holds no business data. (An older note said "only rate counters"; the code also keeps sessions and login tickets there.) `redis-api` runs with append-only persistence and a password. The worker's own Redis (`redis-core`) is used only for its health ping and the empty BullMQ queue; no Redis traffic crosses to the API's Redis.

Keys, all from code in `apps/api/src`:

| Key                                                            | Holds                                                                                                    | Lifetime                                                              | Code                                           |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------- |
| `sess:<sha256(sid)>`                                           | Session JSON (person, store, role, person version, device, browser family, country, transport)           | Idle 2 h / absolute 12 h (computer); idle 7 d / absolute 30 d (phone) | `auth/session.store.ts`                        |
| `person-sess:<personId>`, `device-sess:<deviceId>`             | Sets of that person's or device's session keys, so a block or logout ends them all at once               | up to 30 days                                                         | `auth/session.store.ts`                        |
| `login-flow:<sha256(flow)>`                                    | Which client (web or app) started a login                                                                | 600 s                                                                 | `auth/login-ticket.store.ts`                   |
| `login-ticket:<sha256(flow)>`                                  | What a verified code proved (person, device, version), read once                                         | 600 s                                                                 | `auth/login-ticket.store.ts`                   |
| `rate:sess:<sid hash>` and `:photo:`, `:events:`, `:prefetch:` | Per-session request counters: 120 per minute (default), 600 (photos), 12 (usage events), 60 (look-ahead) | 60 s fixed window                                                     | `auth/session-rate.ts`                         |
| `dl:p:<person>:<hour>`, `dl:f:<store>:<IST day>`               | PDF download counters: 60 per person per hour, 300 per store per day                                     | about an hour / 25 h; `:alerted` flag                                 | `account/download-limit.ts`                    |
| `abroad:audit:<device>:<country>`, `abroad:alert:<device>`     | "Already recorded" flags for use outside India: one audit event an hour, one notice per 24 h             | 1 h / 24 h                                                            | `auth/abroad-use.ts`                           |
| `cache:seen:<sid hash>`                                        | Which admin "clear cache" round this session has done                                                    | 40 days                                                               | `me/me.controller.ts`                          |
| `rate:shot:<sid hash>`                                         | Screenshot report budget: 20 per hour                                                                    | 1 h                                                                   | `me/me.controller.ts`                          |
| `searchmiss:<person>:<day>`                                    | New zero-result queries one person may add: 50 a day                                                     | 2 days                                                                | `catalogue/catalogue.controller.ts`            |
| `acctdel-flow:<person>`                                        | The pending "delete my account" code flow                                                                | 600 s                                                                 | `account-deletion/account-deletion.service.ts` |
| `push-unknown-host`                                            | At most one alert a day for an unknown push endpoint host                                                | 24 h                                                                  | `push/push.controller.ts`                      |
| `cart:op:<person>:<store>:<opId>`                              | A cart add already applied (deep review F4, Ruling 548): the same add sent again is not applied twice    | 48 h                                                                  | `orders/cart.controller.ts`                    |

Only a hash of the session id or flow secret is ever a key; the raw value stays in the cookie or the app. The session store is single-node Redis only (its Lua scripts touch keys not passed in `KEYS`). If Redis is down, `/v1/ready` fails and requests that need a session fail closed.

The login code, its attempts and the locks are **not** in Redis; they are in Postgres (`otp` schema).

## Search

Catalogue search is Postgres only (`apps/api/src/catalogue/catalogue.repo.ts`, Ruling 108):

- Each item has a normalised `search` text (name, model, part number, brand, group, category) with a `pg_trgm` GIN index (`catalogue.item_search_trgm_idx`, migration 019). The extension is installed in the `catalogue` schema.
- A query is lower-cased and split into at most 6 tokens. Every token must match the item's text, so model fragments such as "i5 16gb 512" work. Ranking: an exact model or part hit first, then trigram word similarity, then newest.
- Dealer synonyms expand a word ("fridge", "tab"); a word naming a group or brand ranks that group or brand first.
- Typos: only when a search finds nothing, each word of 4 or more letters without a digit is replaced by the most similar word (similarity of at least 0.4) from group and brand names, the synonym list and the items' own words, and the corrected search runs. The answer says it was corrected. The method is deterministic, so "show more" pages the same way.
- Zero-result queries are logged as text only (at most 5000 distinct a day, 50 new ones per person a day) in `catalogue.search_miss`.
- Sort keys are an allow-list; there is no sort by popularity or availability.

**Why no Elasticsearch.** No ruling records this as a decision, so this reasoning is inferred from the design: the list is a few thousand items copied whole into Postgres on every run; the search must apply the same per-store visibility, role and price rules as every other read, in the same transaction; one more service would be one more thing to run, back up and secure on a single server for a four-person team; and trigram search in Postgres already does the tolerant matching needed. Revisit only if the list grows by orders of magnitude.

## Worker schedule

All timers are in `apps/sync-worker/src/main.ts`; helpers in `schedule.ts`. `every` never runs a job twice at once, logs failures with a readable `cause` (push review 09-12-2026) and reports each run to the job watch; `dailyAtIst` runs at a fixed India time and reports to the job watch too (Ruling 549: a daily job is `worker_job_failing` after 2 failed days). A job made of steps (`catalogue_sync`) runs every step, then fails if any step failed (`runSteps`), so the job watch sees it. The status pulls fail their run when Sales Connect's answer could not be read. Jobs marked "at start" also run once when the worker starts.

| Job                                  | When                           | What                                                                                                                                                                                                                                                                                                                                                                                         | Runs when                                                   |
| ------------------------------------ | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| OTP dispatcher                       | on `NOTIFY otp_send`, poll 2 s | Claims pending login codes, stores the HMAC, sends on WhatsApp; each pass reports to the job watch as `otp_dispatcher`; failing sends raise `otp_send_failing` (Ruling 549)                                                                                                                                                                                                                  | always                                                      |
| `message_outbox`                     | 5 s                            | Login alerts and account notices (WhatsApp, e-mail); a failed row waits 1, 5, 30, 60 min (`next_at`)                                                                                                                                                                                                                                                                                         | always                                                      |
| `alerts`                             | 10 s                           | Sends `audit.alert` rows to `ALERT_MOBILES` and `ALERT_EMAILS`                                                                                                                                                                                                                                                                                                                               | always                                                      |
| `held_changes`                       | 60 s                           | Applies due held provisioning changes                                                                                                                                                                                                                                                                                                                                                        | always                                                      |
| `status_list_watchdog`               | 5 min                          | Alerts when Sales Connect has not sent its status list                                                                                                                                                                                                                                                                                                                                       | always                                                      |
| `outside_traffic_watch`              | 5 min                          | Alerts `no_outside_traffic` when no outside request reached the API for 20 minutes in business hours after traffic earlier that day; `outside_traffic_restored` when it returns (reads `audit.outside_traffic`)                                                                                                                                                                              | `NO_VISITORS_ALERT` (default on)                            |
| `cert_watch`                         | daily 09:00 IST and at start   | Reads the public certificate's last day (TLS to `CERT_WATCH_ADDRESS` or the host, SNI `CERT_WATCH_HOST`, not trusted); `cert_expiring` under 21 days, `cert_check_failed` when unreadable; each at most once in 20 hours                                                                                                                                                                     | `CERT_WATCH_HOST` not empty (default on)                    |
| `worker_watch`                       | 60 s                           | Raises `worker_job_stalled` (a job's run has not ended past its limit), `worker_job_failing` (a job failed every run for 15 minutes) and `notify_queue_stuck` (a message due over 15 minutes ago still pending, or a notice not fanned out after 15 minutes); feeds the worker's `/health` `jobs` flag                                                                                       | always (the queue check while `notify_messages` runs)       |
| `push_heartbeat`                     | 60 s (and at start)            | Tells the API which push channels are on                                                                                                                                                                                                                                                                                                                                                     | always                                                      |
| `notify_derive`                      | 5 min (and at start)           | Turns what the syncs wrote into in-app notices                                                                                                                                                                                                                                                                                                                                               | always                                                      |
| `account_sync`                       | 15 min (and at start)          | SAP account data, PDFs, delivery states (the full pass: also clears states Sales Connect dropped, but never on an answer with no entry at all, Ruling 549)                                                                                                                                                                                                                                   | `ACCOUNT_SYNC_ENABLED=true`                                 |
| `delivery_fresh`                     | 3 min (constant)               | Fast delivery pass: only invoices of the last 30 days not yet delivered, never clears; fails, with `delivery_feed_failing` once a day, when the feed failed for every store asked (Ruling 549); at most 200 stores asked per pass (oldest asked first); shares a per-store advisory lock with the full pass; derives the "delivered" notice at once only when a state or date really changed | `ACCOUNT_SYNC_ENABLED=true` and `DELIVERY_SOURCE` not `off` |
| `catalogue_sync`                     | 30 min (and at start)          | Catalogue feed, then offers, letters, letter reads, pickup settings, bestseller rank; every step runs, and the run fails if any step failed (Ruling 549)                                                                                                                                                                                                                                     | `CATALOGUE_SOURCE` not `off`                                |
| `feed_stale_watch`                   | 15 min                         | Ruling 549: `catalogue_stale`, `letters_stale`, `announcements_stale`, `pickup_stale` when a feed's last good run is older than its limit (6 h; pickup 24 h)                                                                                                                                                                                                                                 | the feed is on                                              |
| `bestseller_sync`                    | 6 h (and at start)             | SAP units sold per item, 30 days                                                                                                                                                                                                                                                                                                                                                             | account sync and catalogue both on                          |
| `team_sync`                          | 15 min (and at start)          | Team contacts and issue statuses                                                                                                                                                                                                                                                                                                                                                             | `TEAM_FEED_URL` set                                         |
| `affinity_sync`                      | 6 h (and at start)             | "Frequently bought together"                                                                                                                                                                                                                                                                                                                                                                 | `AFFINITY_FEED_URL` set                                     |
| `announcements_sync`                 | 5 min (and at start)           | The announcement bar                                                                                                                                                                                                                                                                                                                                                                         | `ANNOUNCEMENTS_FEED_URL` set                                |
| `settings_sync`                      | 5 min (and at start)           | Notification settings                                                                                                                                                                                                                                                                                                                                                                        | `SETTINGS_FEED_URL` set                                     |
| `schemes_sync`                       | 15 min (and at start)          | GroNext Schemes: schemes, each store's progress and ledger, notices, scheme photos (docs/schemes-contract.md)                                                                                                                                                                                                                                                                                | `SCHEMES_FEED_URL` set (or fixture)                         |
| `broadcasts_sync`                    | 2 min (and at start)           | Broadcast messages                                                                                                                                                                                                                                                                                                                                                                           | `BROADCASTS_FEED_URL` set                                   |
| `contact_sync`                       | 5 min (and at start)           | The one GroNext contact number and the reviewer switch                                                                                                                                                                                                                                                                                                                                       | `CONTACT_FEED_URL` set                                      |
| `notify_messages`                    | 30 s                           | Sends WhatsApp, e-mail and push alerts from the outbox (transactional first, then broadcasts, then offers and launches; a row that throws ends `failed` `row_error`)                                                                                                                                                                                                                         | any alert channel on                                        |
| `issue_push`                         | 30 s                           | Partner reports to Sales Connect                                                                                                                                                                                                                                                                                                                                                             | `ISSUE_PUSH` not `off`                                      |
| `order_push`, `order_issue_push`     | 30 s                           | Order requests and order-help requests to Sales Connect                                                                                                                                                                                                                                                                                                                                      | `ORDER_PUSH` not `off` (help needs its URLs)                |
| `order_status`, `order_issue_status` | 5 min                          | Pull order and help status                                                                                                                                                                                                                                                                                                                                                                   | same                                                        |
| `account_deletion_push`              | 30 s                           | Deletion requests to Sales Connect                                                                                                                                                                                                                                                                                                                                                           | `ACCOUNT_DELETION` not `off`                                |
| `account_deletion_status`            | 5 min                          | Pull decisions; an approval erases the person                                                                                                                                                                                                                                                                                                                                                | same                                                        |
| `account_deletion_waiting`           | 6 h (and at start)             | Ruling 549: `account_deletion_waiting` when a request is open over 3 days                                                                                                                                                                                                                                                                                                                    | always                                                      |
| `purge_login_records`                | daily 03:00 IST                | OTP records 24 h, devices unused 90 days, sent outbox 30 days, owner-loss log 30 days                                                                                                                                                                                                                                                                                                        | always                                                      |
| `purge_resolved_issues`              | daily 03:15 IST                | Resolved partner reports older than `ISSUE_RETENTION_DAYS` (default 730)                                                                                                                                                                                                                                                                                                                     | always                                                      |
| `purge_old_orders`                   | daily 03:20 IST                | Order requests 3 years after sent                                                                                                                                                                                                                                                                                                                                                            | always                                                      |
| `purge_refused_issue_photos`         | daily 03:22 IST                | Photos of order issues Sales Connect refused (or never received), 30 days after the issue was made                                                                                                                                                                                                                                                                                           | always                                                      |
| `purge_usage_events`                 | daily 03:25 IST                | Usage events older than `USAGE_RETENTION_MONTHS` (default 24)                                                                                                                                                                                                                                                                                                                                | always                                                      |
| `purge_notifications`                | daily 03:30 IST                | Notices after 90 days, finished messages after 30, push subscriptions unused 90 days                                                                                                                                                                                                                                                                                                         | always                                                      |
| `provisioning_digest`                | daily 08:00 IST                | E-mail digest of provisioning activity to `DIGEST_EMAILS`                                                                                                                                                                                                                                                                                                                                    | always                                                      |

The provisioning receiver (port 4102, `PROVISIONING_PORT`) and the health server run alongside. The worker also reads `OTP_GLOBAL_DAILY_CAP` at start and writes it to `auth.login_control`. Each sync takes an advisory lock, so a second process cannot overlap.

## Health endpoints

| Where          | Path                                                            | Answers                                                                                                                                                                                                                                        |
| -------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API            | `GET /v1/health`                                                | `{status: ok}` if the process is up. Used by the container healthcheck. Exempt from the app-version check.                                                                                                                                     |
| API            | `GET /v1/ready`                                                 | 200 only if `portal_api` and `portal_auth` can `SELECT 1` and Redis answers PING, each within 2 s; else 503 `not_ready`. nginx returns 404 for it on the public side, so it is for the host only.                                              |
| nginx          | `GET /nginx-health`                                             | `ok`. Container healthcheck.                                                                                                                                                                                                                   |
| Worker         | `GET /health` on `127.0.0.1:SYNC_HEALTH_PORT` (3001 in compose) | `{status, redis, db}` (and `jobs`). 503 `stalled` when a job loop has stopped; 503 `down` when neither the database nor Redis answers (Ruling 549). Bound to loopback only. In development it also serves `/dev/*` inboxes for fake providers. |
| Traefik (R440) | `ping` on 8082                                                  | Inside the container only, not published.                                                                                                                                                                                                      |

Alerts and logs: see [monitoring and alerts](operations/monitoring-and-alerts.md) and [logs and audit](operations/logs-and-audit.md).

## Planned, not live

A PgBouncer pooler and a round of database performance work were planned. No branch for either is on the remote at the time of writing, so neither is described here as part of the system.

## Related

- [Overview](overview.md)
- [Security](security.md)
- [Infrastructure README](../infra/README.md)
- [Deploy runbook](deploy/deploy-runbook.md)
- [Provisioning contract](provisioning-contract.md)
- [Catalogue contract](catalogue-contract.md)
- [Decisions](decisions.md)
- [Migrations guide](developer/migrations.md)
- [Original architecture design (history)](specs/2026-11-16-partner-portal-architecture-design.md)
