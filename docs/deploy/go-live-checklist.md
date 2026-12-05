# myGroNext pilot: go-live checklist (plan 5b)

> **Which layout is live.** This page describes the repository's **original two-VM plan** (a DMZ VM behind a Cloudflare tunnel, and a core VM). **Production is not built this way.** Since 3 December 2026 myGroNext runs on **one host, the R440 (`10.0.0.3`)**, with Traefik in front (no Cloudflare), project `mygronext`, two API copies, and the deploy kit in `/srv/mygronext/deploy` (`compose.r440.yml`, `dc.sh`). For the live procedure read [Operations on the R440](../operations/README.md). This page is kept as the reference for the plan and for anything the single-host pages do not repeat.
>
> Translate when you read it: `CORE` and `DMZ` commands become `./dc.sh` in `/srv/mygronext/deploy`; `/etc/mygronext/core.env` and `dmz.env` become the one file `/srv/mygronext/config/r440.env`; `/opt/mygronext/infra` becomes `/srv/mygronext/repo/infra`; container names lose `core-` (`mygronext-postgres-1`); the Cloudflare tunnel, edge rules and `cf-*` headers do not exist (the India-only sign-in rule is off for lack of a country header); backups use cron and `backup/install-backup.sh`, not systemd timers.

The owner works through this list on the pilot day (plan 5b). Plan 5a (rulings 153-175 in
`docs/decisions.md`) prepared everything that can be done without the owner. Every step below is an
owner input or an owner action. No code changes on the day: the owner's texts are a content commit
made **before** the day (section A4).

Tick each box and write the date. Where it says "give", hand the value to whoever runs the deploy,
in person or over a private channel. Never send it by e-mail or WhatsApp, and never put it in git.

## A. What the owner must provide (before the day)

### A1. Hosting and network

- [ ] **R440 VMs** on Proxmox: one **DMZ VM** (nginx, API, DMZ Redis, cloudflared) and one **core
      VM** (Postgres, core Redis, sync worker, backups), each on Ubuntu 24.04 LTS with Docker Engine
      and the compose plugin. At least 4 vCPU / 8 GB (DMZ) and 4 vCPU / 12 GB / 200 GB (core).
- [ ] **VLANs and FortiGate rules**. Give the **DMZ range** (`DMZ_CIDR`) and the core VM's LAN IP
      (`CORE_VM_ADDR`). Rules, and nothing more:
  - DMZ VM to core VM: TCP 5432 only.
  - Xcelerate (Sales Connect) to core VM: TCP 4102 only. Give **Xcelerate's source IP**
    (`PROVISIONING_ALLOWED_IPS`).
  - Core VM to SAP SQL Server: TCP 1433 only.
  - Core VM to Xcelerate https (SC-2/SC-6 feeds and the issue push).
  - DMZ VM to the internet: outbound 443 only (Cloudflare tunnel, Turnstile verify, and Docker Hub
    for the pinned Redis image at the first start).
  - Core VM to the internet: outbound 443 (WhatsApp Cloud API, the document PDF bucket
    `gronext-sap-documents.s3.ap-south-1.amazonaws.com` (an FQDN address object, S3's addresses
    change), and Docker Hub for the pinned Postgres and Redis images at the first start) and the
    SMTP submission port (465 or 587).
  - The bucket rule needs **one DNS for both sides**: S3 answers with different addresses each
    time and a short lifetime, and a FortiGate FQDN object allows only the addresses the
    FortiGate itself was given. Point the core VM's DNS at the FortiGate (or at the very resolver
    the FortiGate uses). If they differ the rule matches only now and then: `pdf-source.js check`
    times out on some runs and `pdf_source_failing` alerts come and go. Never widen the rule to
    all of `amazonaws.com`; if the FQDN object proves unreliable, use the FortiGate's Internet
    Service entry for Amazon AWS (ap-south-1) instead.
  - Nothing reaches either VM from the internet. There are no port forwards.
- [ ] **Off-box backup target**: the R440 has one disk. Give an rsync target on another machine,
      for example a NAS (`BACKUP_OFFBOX`), and the machine that will hold the backup identity and
      run the weekly restore drill.

### A2. Domain, DNS and Cloudflare

- [ ] **gronext.in zone on Cloudflare** (Ruling 171): nameservers move from GoDaddy to Cloudflare.
      GoDaddy stays the registrar. First copy every existing record, including mail (MX, SPF,
      DKIM, DMARC) and the website.
- [ ] **Cloudflare Tunnel** (Zero Trust, then Networks, then Tunnels): create the tunnel
      `mygronext-pilot`. Add the public hostname `my.gronext.in` with service
      `http://localhost:80`. Give the **tunnel token**.
- [ ] **Turnstile** widget for `my.gronext.in`: give the **site key** (for the web build) and the
      **secret** (`TURNSTILE_SECRET`).
- [ ] **No whole-site country block** (Ruling 514): a trusted device keeps working abroad, so a
      Cloudflare geo rule, if any, covers only `/v1/auth/otp/*` and `/v1/auth/complete`. The API
      checks `cf-ipcountry` (`COUNTRY_HEADER`) itself. Smoke test: a signed-in phone with
      `cf-ipcountry` other than IN still opens Home; sign-in from there is refused.
- [ ] Optional, later: the visitor location headers transform (`cf-ipcity`). `CITY_HEADER` stays
      empty until it is on (re-review R4).
- [ ] **Edge rate limits** (WAF, then Rate limiting rules), as the security design promises
      (docs/specs/2026-11-16-partner-portal-security-design.md section 6), per client IP. The API
      adds its own 120 per minute per session behind these (security review 30-11):
  - `/v1/auth/*`: 10 requests per minute.
  - `/v1/public/*` (the WhatsApp webhook and other public routes) **except**
    `/v1/public/app-updates/*`: 60 requests per minute. Expression:
    `starts_with(http.request.uri.path, "/v1/public/") and not starts_with(http.request.uri.path, "/v1/public/app-updates/")`.
  - `/v1/public/app-updates/*` (signed app updates, Ruling 512): its **own** rule, 600 requests
    per minute per IP (security review 02-12, L3). One app update downloads many asset files,
    and several phones in one shop share one IP: under the 60-a-minute rule the update would
    fail or stall. Leave these paths out of the whole-site rule below too, or check that a full
    update stays under it.
  - The whole site `my.gronext.in`: 300 requests per minute.
- [ ] **Edge cache for app update assets** (Caching, then Cache Rules): cache
      `/v1/public/app-updates/assets/*` ("Eligible for cache", respect the origin's
      `cache-control: public, max-age=31536000, immutable`). They are public and never change
      under their hash, so the edge serves them and the origin (which has no rate limit of its own
      on these routes) is not asked again. Never cache `/v1/public/app-updates/manifest` (it is
      `private, no-cache` and differs per device rollout). **Check with one real phone** that a
      full update downloads before the first production update is published.
- [ ] **Client IP and country headers come from Cloudflare only.** The API trusts
      `cf-connecting-ip` and `cf-ipcountry` because the tunnel is the only way in. Any other
      ingress added later (a second proxy, a load balancer, a direct port) must **overwrite**
      both headers with its own values, never pass a client's through, or a client can choose its
      own IP and country (rate limits, India-only, login alerts).
- [ ] **Docker Engine 28 or later on the DMZ VM** (`docker version`). The compose files publish
      ports on `127.0.0.1` only; older engines let other hosts on the same network reach such
      ports, which would bypass nginx and the tunnel.

### A3. Accounts and keys

- [ ] **WhatsApp Business (Meta Cloud API)** on the dedicated OTP number, on a new WhatsApp Business
      account (Ruling 43). Give: phone number id, a permanent access token, the API version, and
      the four approved template names (authentication / `login_alert` / `provisioning_notice` /
      `security_alert`) with their language. Ruling 514 reuses `login_alert` for "used from outside
      India": its place parameter is then `Outside India (<country code>)`, so the template's
      wording must read well with either a city or that text.
- [ ] **SMTP** for alerts and the daily digest: `smtps://user:pass@host:465`, and `MAIL_FROM`.
- [ ] **Alert recipients** (e-mail and/or E.164 mobiles), **digest recipients**, and the
      **back-office phone** (`BACKOFFICE_PHONE`).
- [ ] **GroNext contact number**: set in Sales Connect (it reaches myGroNext through the signed contact
      feed; nothing to configure here). Until one is set the apps show no call button.
- [ ] **SAP read login**: confirm it is `db_datareader` only (never `sa`). Give the host, company
      database, login and password.
- [ ] **SC keys exchange** with Sales Connect, one key per direction, 32 random bytes each, made
      with `openssl rand -base64 32`, never reused (Ruling 155):
  - provisioning (Sales Connect to the portal, SC-1): `PROVISIONING_KEYS=sc1:<base64>`
    over **https** only: the receiver needs `PROVISIONING_TLS_CERT_FILE` / `PROVISIONING_TLS_KEY_FILE`
    (host certificate of the private CA, key copy readable by uid 1000; deploy runbook step 8) and
    Sales Connect needs `ca.crt` in its site_config `partner_portal_provisioning_ca`.
  - catalogue, offers and team feeds (Sales Connect to the portal, SC-2/SC-6): `CATALOGUE_KEYS`.
    Only needed once SC-2 is live.
  - issue push (the portal to Sales Connect, SC-6): `ISSUE_PUSH_KEYS=ip1:<base64>`, and the
    receiver URL `ISSUE_PUSH_URL` (https).
  - order requests (the portal to Sales Connect and the status pull, SC-7, plan 13):
    `ORDER_KEYS=or1:<base64>`, its own key (never one of the lists above), with
    `ORDER_PUSH_URL` and `ORDER_STATUS_URL` (https). Only once Sales Connect has built SC-7
    (`docs/order-request-contract.md`, section 7). "Help with this order" (Ruling 405) adds
    `ORDER_ISSUE_PUSH_URL` and `ORDER_ISSUE_STATUS_URL` (https, both or neither, same keys) once
    Sales Connect has the endpoints of section 9; until then requests for help wait in their outbox.
    The same values go into the Sales Connect settings, under that project's own process.
  - "Delete my account" (Ruling 502, `docs/account-deletion-contract.md`): `ACCOUNT_DELETION=http`
    with `ACCOUNT_DELETION_KEYS=ad1:<base64>`, its own key (never one of the lists above), and
    `ACCOUNT_DELETION_PUSH_URL` and `ACCOUNT_DELETION_STATUS_URL` (https). Only once Sales Connect
    has built section 5; until then `ACCOUNT_DELETION=off` and requests wait in their outbox
    (the partner reads "Requested"). Before the Play and App Store forms are filled, check
    https://my.gronext.in/delete-account opens signed out (nginx serves `delete-account.html`).
- [ ] **Document PDF reader key** (Rulings 282, 287; `docs/pdf-store-contract.md`): in AWS IAM,
      create the user `mygronext-reader` (no console access) with the inline policy
      `mygronext-read-only` from the contract (GetObject on `invoices/*`, `credit-notes/*`,
      `manifest/*` and ListBucket on `gronext-sap-documents`; nothing else), then an access key
      ("Application running outside AWS"). Give the **access key id** and **secret**
      (`PDF_S3_ACCESS_KEY_ID`, `PDF_S3_SECRET_ACCESS_KEY`). Never Inkwell's upload key or Sales
      Connect's key. Confirm Inkwell's hourly task is running (its `hourly-log.csv` shows `RUN DONE`).
- [ ] **Pilot firms**: the CardCodes and business-group keys for `firm:activate` (optional, see Ruling 530), and the pilot
      partners' Partner Users in Sales Connect.

### A4. Texts and decisions (a content commit before the day)

- [ ] **Privacy notice** in English, Gujarati and Hindi, and the named **data contact**
      (`PRIVACY_NOTICE`, `packages/shared/src/auth.ts`). The release build refuses to run without
      them.
- [ ] **Help number** (`CONTACT.phone`, `packages/shared/src/contact.ts`). The release build
      refuses the placeholder.
- [ ] **Terms of use** page text.
- [ ] **Retention period** for partner reports (default 730 days after resolved, Ruling 157;
      `ISSUE_RETENTION_DAYS`). It must match the privacy notice.
- [ ] **Usage events** (Ruling 398): kept 24 months (`USAGE_RETENTION_MONTHS`, as the privacy
      notice says); the owner fills the notice's [placeholders] (Grievance Officer, address,
      CIN, date) in `packages/shared/src/privacy-notice.ts`.
- [ ] **Invoice PDFs in the pilot** (Rulings 282-292): the worker reads Inkwell's PDFs from the
      S3 bucket (`PDF_SOURCE=s3`) and publishes each one only after its own check. Before the day,
      the owner runs the real-PDF check on the build PC for one real invoice and one real credit
      note downloaded from the bucket (`node apps/sync-worker/dist/cli/pdf-source.js match
<file.pdf> <DocNum> <customer GSTIN>`). Both must print `MATCH`; the files stay on that
      machine. Result: IN ______ CN ______ Date ______. If either says NO, documents stay
      "PDF not available yet" until the label list is fixed (Ruling 399: there is no ledger PDF any more).
- [ ] **Re-rendered PDFs** (Ruling 293, built): a copy Inkwell renders again later (IRN after the
      grace period, an edit in SAP) replaces the published one once it passes the same checks;
      each replacement is in the audit log (`document.pdf_replaced`). Nothing to decide; migration
      031 goes in with this release (runbook step 4 runs it).
- [ ] The **human security review** of auth, RLS and migrations (decisions, "Before the pilot"),
      including migrations 027 (spray breaker), 028 (ordering) and 040 (drops the order
      confirmation code, Ruling 372).
- [ ] **Ordering in the pilot** (owner change 22-11-2026, Rulings 239-268): confirm the limits
      (no code to place an order, Ruling 372; ₹10,00,000 an order; ₹20,00,000 a firm a
      day; 20 orders a person a day) and that Sales Connect has SC-7 live and tested against the
      golden vector. Until then `ORDERING_ENABLED=false`.

## B. On the day (the deploy runbook does each step)

- [ ] Images built on the build PC with the release tag; release web build passes (`docs/deploy/deploy-runbook.md` step 1)
- [ ] TLS: private CA made, `ca.key` stored offline (step 2)
- [ ] Env files filled on both VMs, `check-config` says `config ok` on both (step 3)
- [ ] Core up: Postgres healthy, `migrate` run (001-028), `migrate status` shows 0 pending (step 4)
- [ ] Deliveries (Ruling 345, allowed in the pilot): either off (`DELIVERIES_ENABLED=false` in dmz.env, `DELIVERY_SOURCE=off` in core.env), or on with Sales Connect's SC-3 feed deployed (branch `feature/portal-delivery-feed`) and its keys in site_config `partner_portal_delivery_feed_keys`, then `DELIVERY_SOURCE=http` with `DELIVERY_FEED_URL` (https, internal) and the same `DELIVERY_FEED_KEYS` in core.env, then `DELIVERIES_ENABLED=true` in dmz.env. Check one test partner's invoice: the Documents chip and the detail's Dispatch details match the Delivery Order in Xcelerate
- [ ] Migrations 036 (document lines) and 037 (dispatch details) applied; after the first full account sync a test invoice's detail shows its items and totals (Ruling 346)
- [ ] Message alerts off: `NOTIFY_MESSAGES_ENABLED=false` and no `WA_WEBHOOK_*` in dmz.env (Ruling 531: the API refuses to start with them; the Meta app needs no callback URL); `NOTIFY_WHATSAPP=off`, `NOTIFY_EMAIL=off` and the `NOTIFY_WA_*` empty in core.env (Ruling 190). The in-app bell works with no setting
- [ ] Ordering: either off on both VMs (`ORDERING_ENABLED=false` in dmz.env, `ORDER_PUSH=off` in core.env), or on with `ORDER_PUSH=http` in core.env **first** (with `ORDER_KEYS`, `ORDER_PUSH_URL`, `ORDER_STATUS_URL`), then `ORDERING_ENABLED=true` in dmz.env. The two checks cannot see each other (Ruling 261); one test order from the test partner reaches a Sales Order Approval in Sales Connect and comes back as Received
- [ ] Bundles off (Ruling 445, owner 26-11-2026: "no need to show bundle in app / web for prod"): `BUNDLES_ENABLED=false` in dmz.env (the default). Signed in as the test partner, Home has no Bundles rail or shortcut, the product list has no Bundles filter, a product that Sales Connect sells as a bundle shows no "Sold as a bundle" block, and its cart line has no "Bundle +" line. The worker still syncs bundles (nothing to set on the core VM)
- [ ] DMZ up: 4 API replicas and nginx healthy, through the tunnel `https://my.gronext.in/v1/health` = 200 (steps 5-6)
- [ ] Backups: the timer is enabled, the first backup has run, a restore drill passed on the identity machine (step 7)
- [ ] Kill-switch drill: every admin CLI command run once against the **new** core stack before partners are added (infra/README.md). Date: ______
- [ ] SC-1 provisioning deployed in Sales Connect, keys exchanged, one test partner provisioned (step 8)
- [ ] PDF source: `PDF_SOURCE=s3` with the reader key in core.env; after the first sync
      `CORE exec sync-worker node dist/cli/pdf-source.js check` prints `pdf source ok` (it also
      proves a missing PDF answers "not there", i.e. the policy has ListBucket), and a pilot firm's
      invoice opens its PDF (step 9)
- [ ] Pilot firms: `firm:activate` is optional now (a store activates itself on its first approved login, Ruling 530; `firm:deactivate` is still the off switch). Then `ACCOUNT_SYNC_ENABLED=true` and the worker restarted. The first sync shows ok per firm and no `sync_mismatch` alert; later ticks show quiet firms `unchanged`; any `os_ledger_gap` alert explained (step 9)
- [ ] Real-device smoke tests: Android and iPhone (Turnstile, OTP on WhatsApp, Home, Shop, no Ledger anywhere (Ruling 399), a document PDF, Report a problem, the bell and Notifications, sign out) (step 10)
- [ ] The rollback steps are read and the previous release's images are kept on both VMs (`docs/deploy/rollback-runbook.md`)

## C. After the day

- [ ] Day 1: read the worker log for `job failed` lines, and check `audit.alert` for anything
      unexpected
- [ ] Day 7: the first weekly restore drill passed
- [ ] Monitoring is parked (Ruling 168). Until it exists, someone checks `/v1/health` and the alert
      e-mails every day
