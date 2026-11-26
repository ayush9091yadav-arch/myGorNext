# Partner Portal — Architecture Design

Date: 16-11-2026 · Status: draft for owner approval
Supersedes the hosting and stack sections of `research/partner-portal-blueprint-2026-11-16.md` (AWS + Frappe). Module list and phases in the blueprint still apply.

> **Superseded in part (Ruling 512, 02-12-2026):** no Expo account or EAS is ever used. Builds are local and updates are self-hosted and signed at publish time (see `docs/deploy/app-release.md`). The EAS wording below (section 4 stack table, section 10a) is kept as the record of the 16-11 decision.

## 1. Intent

GroNext is a distributor: we sell to retailers (dealers), who sell to consumers. The partner portal gives **our dealers** a self-service website and mobile app to see their account with us (outstanding, ledger, invoices, deliveries) and later our catalogue, GST-inclusive prices and ordering (partners never see stock quantities or warehouses) — so they stop calling sales/back office for routine questions and order from us instead of from JioMart Digital / other channels.

Xcelerate (Frappe, Sales Connect) stays the **internal** system for our own team. The portal is a fully separate system.

## 2. Goals, non-goals, anti-goals

**Goals**
- Pilot live for 10–15 dealers of one branch by **01-12-2026** (scope in §10).
- Fast and reliable: pages load in <1 s on a phone; dealers still see data (with an "as of" time) when SAP or Xcelerate is down.
- Enterprise quality: typed code end to end, audit trail, monitoring, tests, rollback.
- Scales to all dealers (hundreds → low thousands) by adding processes, not rewriting.

**Non-goals (for the pilot)**
- No ordering, payments, returns, schemes, catalogue/price in the pilot (phase 1B and later, per blueprint).
- No dealer self-signup or dealer-created sub-users.
- ~~Mobile apps are not required on 01-12~~ — **owner 17-11-2026: mobile app also required on 01-12** (see §10).

**Anti-goals (failure even if it "works")**
- One dealer can ever see another dealer's data.
- Any internet-facing component can reach SAP or Xcelerate.
- Dealer traffic puts load on SAP.
- A number shown without its "as of" time, or a stale number shown as current.
- Price shown as ₹0 (partner_nlc = 0 means "price on request").

## 3. Constraints (owner decisions, 16-11-2026)

- Separate stack, fully apart from Xcelerate. Not Frappe (owner: resource use, scalability).
- Custom backend; React website; React Native apps. Code largely AI-written, owner fluent in Node and Python.
- **Hosted on-site** on the Dell R440 (Proxmox VMs), next to SAP — because of SAP. Public access via Cloudflare Tunnel (no open inbound ports).
- **Dealer users are created and managed in Xcelerate**; the portal consumes them.
- SAP access is **read-only** (SELECT only), SAP Business One on **SQL Server**, DB `GroNext_Future`, dedicated read login.
- R440 today: 1× Xeon 4210R (10C), 32 GB RAM, **one 1.2 TB disk** (no RAID), daily backup.

## 4. Approaches considered

| | Approach | Trade-off | Decision |
|---|---|---|---|
| A | **One backend (modular monolith) + own Postgres copy of data, filled by a sync worker** | Data is minutes old; needs sync + reconciliation | **Chosen** — fast, SAP-safe, works when SAP is down, only portal exposed |
| B | One backend querying SAP live per request | Always current, but SAP load, SAP outage = portal outage, internet-facing path into SAP | Rejected |
| C | Microservices + message bus | Independent scaling, ~3× effort to build/run for a 4-person team | Rejected (modules can be split out later) |

Language: Python/FastAPI vs TypeScript/NestJS. Both handle our load. **TypeScript chosen** because the code is AI-written: strict types across API, web and app make the compiler catch AI mistakes; one shared schema package; one language in one repo.

Repo: **one monorepo** (shared types, one PR per feature, one CI) over separate repos.

## 5. Architecture

```
Dealer web / app
      │ HTTPS
Cloudflare (WAF, rate limit, Tunnel)            ── no open ports on our firewall
      │
┌──── VM "portal-dmz" (DMZ VLAN) ─────────────────────────┐
│ Nginx → API ×N (NestJS+Fastify, one process per vCPU)    │
│ Redis (sessions, OTP counters, queues)                   │
│ web (static React build served by Nginx)                 │
└───────────────┬─────────────────────────────────────────┘
                │ Postgres only (one port, firewall rule)
┌──── VM "portal-core" (internal VLAN) ───────────────────┐
│ PostgreSQL 17 (row-level security)                       │
│ sync-worker (BullMQ workers)  ── SAP SQL Server (read)   │
│ provisioning endpoint         ◄─ Xcelerate (signed push) │
│ PDF worker                                               │
└──────────────────────────────────────────────────────────┘
```

Rules:
- The DMZ VM can reach **only** Postgres on portal-core (and Redis locally). It has no route to SAP, Xcelerate or the office LAN.
- Only portal-core reaches SAP (read login) and accepts pushes from Xcelerate. The provisioning endpoint is never exposed through Cloudflare.
- Redis on the DMZ VM holds queues the DMZ needs (OTP send, PDF request). portal-core workers pull jobs from the DB-backed job table or a second Redis on core — *builder's call*, as long as no inbound connection goes DMZ → core except Postgres.

## 6. Stack

| Layer | Choice |
|---|---|
| Language | TypeScript, `strict`, Node 22 LTS |
| Repo | pnpm workspaces + Turborepo |
| API | NestJS 11 on Fastify adapter; versioned `/v1` |
| Validation / contracts | zod schemas in `packages/shared`, used by API, web, app; OpenAPI generated |
| DB | PostgreSQL 17 + Prisma (migrations); row-level security on every dealer table |
| Cache / sessions / queues | Redis 7 + BullMQ |
| SAP driver | `mssql` (tedious), read-only login, parameterised SELECTs only |
| Website | React + Vite + TanStack Query + Tailwind; PWA-capable |
| App | Expo (React Native), EAS builds (after pilot) |
| PDFs | Invoice/CN PDFs: reuse the existing SAP Crystal layout output from the nightly invoice/CN job if obtainable, else server-rendered (*builder to check*) |
| Logs / metrics / errors | pino (JSON, request id, dealer id), OpenTelemetry, Prometheus + Grafana, GlitchTip |
| Tests | Vitest, Supertest, Playwright (web smoke); **two-dealer leak test** mandatory in CI |
| CI | GitHub Actions; branch protection; merge only on green |
| Runtime | Docker Compose per VM; images tagged per release; one-command rollback |

## 7. Repo layout

```
partner-portal/                (private GitHub repo, separate from sales-connect)
├── apps/api           NestJS modules: auth, me, home, ledger, documents, deliveries, provisioning(read side), admin-lite
├── apps/sync-worker   SAP pull jobs, Xcelerate provisioning endpoint, reconciliation, PDF jobs
├── apps/web           React dealer website
├── apps/mobile        Expo app (skeleton only for pilot)
├── packages/shared    zod schemas, types, constants (status codes, doc types IN/CN/…)
├── packages/ui        design tokens shared by web + app
├── packages/config    tsconfig, eslint, prettier
├── infra/             compose files, nginx, cloudflared, backup scripts, firewall notes
└── docs/
```

Document terms follow Sales Connect standard: IN / CN / GR / RCT / JE / PS / DT.

## 8. Data flow

**SAP → portal (sync worker, read-only)**
- Scope: only dealers that are **activated** in the portal (and never customer groups 109/110 internal transfers).
- Every 5–10 min: incremental pull by `UpdateDate`/`DocEntry` of open balance (outstanding, overdue), invoices (OINV), credit notes (ORIN), incoming payments (ORCT), journal lines for the ledger, deliveries (ODLN) for activated dealers.
- Each table stores `synced_at`; API returns `as_of` = oldest relevant `synced_at`. If older than a threshold (e.g. 60 min), the UI shows a "data may be old" banner; past a hard limit (e.g. 24 h) the affected figure is hidden ("fail closed").
- Nightly: full reconciliation of each activated dealer's closing balance vs SAP; mismatches logged and alerted, not silently fixed.
- Business rules carried over: partners never see stock (no quantity, no warehouse; sync never copies stock into partner-readable tables); every partner-facing price is GST-inclusive and its field is named `*_incl_gst`; partner_nlc 0 = "price on request". Credit limit and available credit are never synced to the portal or shown to partners.

**Xcelerate → portal (dealer users)**
- Xcelerate (Sales Connect) gets a **Partner User** record: firm (SAP CardCode), person, mobile, role (Owner / Accounts / Purchaser / Viewer), status, requested_by, approved_by.
- Maker–checker: requester cannot approve; approver is a non-sales role (Credit Head / back office). Mobile must not match a staff number. Multi-firm: one mobile may be linked to several customers (CardCodes) **only within the same business group** — same owner or same PAN, confirmed by back office before approval (owner decision 17-11-2026). Each link is a separate maker-checker approval with notice to that firm's Owner; role is per firm; block per firm or for the whole person. Unrelated firms (e.g. an outside accountant) are not allowed. After login the user picks a firm; "Switch firm" in the menu; one firm at a time (in pilot scope).
- On approve / block / unblock / role change / "log out everywhere", Xcelerate pushes an event to portal-core's provisioning endpoint: HTTPS on the internal network, HMAC-signed body with timestamp + event id (idempotent), retried with backoff. Nightly full user sync as safety net.
- Block takes effect immediately: portal revokes all sessions of that user.
- Portal sends back (pull by Xcelerate, or push — *builder's call*) last-login / activity for the Partner Users list in Xcelerate.
- This Sales Connect feature follows the normal Sales Connect process (branch, tests, live-backup rehearsal, deploy only on owner's go).

## 9. Security

- **Dealer scope from session only.** API never takes dealer id from the request. A NestJS guard sets `app.current_dealer` on the DB connection; Postgres RLS policies filter every dealer table on it. Leak test in CI logs in as dealer A and asserts nothing of dealer B is reachable through any endpoint.
- **Login:** mobile + OTP (WhatsApp, SMS fallback). OTP limits per mobile and per IP; lockout after repeated failures. Sessions: httpOnly secure cookie (web), secure storage token (app); idle timeout; device list with "log out this device".
- Salespeople never see or relay OTPs.
- Audit log table (append-only) for logins, document downloads, provisioning events.
- Secrets in env files on the VMs (root-only), never in git. SAP read login used only by sync-worker.
- Cloudflare: WAF, bot protection, rate limits; India-only geo rule optional, on the sign-in routes only (Ruling 514: a trusted device keeps working abroad).
- Backups: nightly Postgres dump + weekly VM backup **off the R440** (the R440 has a single disk). The portal can be rebuilt from SAP + Xcelerate if lost, but sessions/audit would be lost.
- No PII of consumers is stored. Dealer PII limited to what's needed.

## 10. Pilot scope for 01-12-2026 (proposed)

Website only, read-only, 10–15 dealers of one branch:
1. OTP login, device list, logout.
2. Home: outstanding, overdue, last payment, "as of" (never credit limit or available credit).
3. Ledger with date range, download as PDF.
4. Invoice and CN list with PDF download.
5. Deliveries: dispatched / delivered status for recent invoices.
6. Xcelerate: Partner User create → approve → push; block.
7. Monitoring + backups + leak test in place before first dealer logs in.

**Mobile app on 01-12 (owner 17-11-2026):** same 5 read-only screens in the Expo app, reusing `packages/shared`. Distribution for the pilot: Android via Google Play **internal/closed testing** to the pilot dealers' Google accounts (hours, light review); iPhone via **TestFlight** (external beta review ~1 day) — both need company developer accounts. Public store listings after the pilot. Fallback if an account isn't ready: the website installed to the home screen (PWA). App-only extras (device-bound keys, Play Integrity / App Attest) follow the security design's P3 timing.

If 01-12 is at risk, cut in this order: deliveries → ledger PDF → device list. Never cut: leak test, RLS, as-of stamps, backups.

## 11. Capacity on the R440

| VM | vCPU | RAM | Disk |
|---|---|---|---|
| portal-dmz (Nginx, API ×4, Redis, web) | 4 | 6 GB | 40 GB |
| portal-core (Postgres, workers) | 4 | 8 GB | 150 GB |
| portal-staging (both, small) | 2 | 4 GB | 60 GB |

Fits alongside the monitoring and SAP-reporting VMs planned for the R440; RAM is the first limit (upgrade +32 GB planned).

## 10a. Mobile app updates (owner OK 16-11-2026)

- **Over-the-air (OTA) via Expo Updates** for JS + assets (screens, logic, fixes): live in minutes, no store review. Allowed by Apple/Google as long as the app's purpose doesn't change.
- **Store build** only for native changes (Expo SDK upgrade, new native module/permission, icon/name). First build includes every native piece we expect (biometrics/passkeys, secure storage, camera, push) to keep store releases rare.
- **Security:** OTA updates **code-signed** with our private key (kept offline / in CI secret, not on the update server); the app rejects unsigned updates. Channels `staging` → `production`; staged rollout (10% → 100%); one-command rollback. API returns `min_app_version`; older apps are blocked with "Please update" (used for native security fixes).
- **Update hosting:** start with Expo's EAS Update; self-hosting on our server is possible later (open protocol), signing protects either way.
- Website: normal deploys, no approval.

## 11a. Sources and definitions (settled after builder review)

- **Invoice / CN PDFs:** come from **Inkwell** (private repo `gronext/inkwell`), which renders the exact SAP Crystal layout (no serial numbers) on a Windows PC and uploads to **AWS S3 Mumbai** (`invoices/<FY>/<DocNum>.pdf`, `credit-notes/<FY>/<DocNum>.pdf`, manifest CSV). portal-core's sync worker copies PDFs for activated dealers from S3 (read-only IAM user, `s3:GetObject` on those prefixes) into portal storage; the API never talks to S3 directly. B2B invoices without IRN are shown as "being prepared". *If the S3 hourly job is not live by 01-12, the invoice list ships without PDF download (cut list).*
- **Delivery status:** "dispatched" from SAP (ODLN / invoice); "delivered / POD" lives in the **Sales Connect Delivery module in Xcelerate**. The sync worker pulls it from a read-only Xcelerate API on the internal network (same channel direction rule as provisioning: core ↔ Xcelerate only).
- **Figures must match Sales Connect exactly.** Ledger = same logic as the Credit Head Customer Ledger (SAP JDT1, opening + running balance + closing). Outstanding / overdue = same logic as Sales Connect Outstanding / OS Review. Owner rule: **ledger statement and outstanding view stay separate** — no overdue/ageing on the ledger statement. Cancelled invoice + cancellation pairs: follow whatever Sales Connect's ledger does.
- **DNS:** `gronext.in` is on GoDaddy DNS today. Cloudflare Tunnel needs the zone on Cloudflare (free plan is enough for Tunnel + basic WAF + rate limiting) — see §13.

## 12. Left to the builder

- Exact SAP queries and incremental keys per table; ledger construction matching how Sales Connect's Credit Head ledger already does it.
- Prisma vs Drizzle detail, NestJS module internals, job table vs second Redis (within §5 rules).
- WhatsApp/SMS OTP provider wiring (existing waba setup or new).
- UI design of the web pilot (mobile-first).
- Thresholds for stale data (defaults above).

## 13. Open owner inputs

- OK to create private repo `partner-portal` under the company GitHub org.
- Proxmox on the R440 ready, and VLAN/firewall rules for DMZ vs internal.
- Pilot branch, the 10–15 dealers, and the approver role(s) in Xcelerate.
- Apple / Google developer accounts (for January).
- Confirm pilot scope §10 (or move date to mid/late December for more).
