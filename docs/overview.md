# myGroNext overview

Who this is for: anyone new to myGroNext, staff and developers alike. Read this first, then follow the map at the end.

## What myGroNext is

myGroNext is the app and website that GroNext gives to its stores. It lives at `my.gronext.in`. A store signs in with a mobile number and a code sent on WhatsApp. It then sees its own account with GroNext: what it owes, its invoices and credit notes, its deliveries. It can also browse the GroNext product list, see its own prices, read GroNext's offers, and send order requests.

myGroNext is a separate system from Sales Connect (the internal GroNext tool on Xcelerate). Sales Connect stays the master for who may log in, what is listed, offers, orders and letters. SAP stays the master for money and documents. myGroNext keeps its own copy of what it needs, so it keeps working when SAP or Sales Connect is down.

It ships as three clients on one API:

- the website (PWA, installable), in `apps/web`
- the Android and iPhone app, in `apps/mobile`
- the API (`apps/api`), with a background worker (`apps/sync-worker`)

## Who uses it

### Stores (the people who sign in)

A person signs in for one or more stores. In each store the person has one role. The role names in code are `owner`, `accounts`, `purchaser` and `viewer` (`packages/shared/src/roles.ts`).

| Role      | Sees account and documents                       | Sees prices and orders | Reads letters | Gets payment-received notices |
| --------- | ------------------------------------------------ | ---------------------- | ------------- | ----------------------------- |
| Owner     | everything                                       | yes                    | yes           | yes                           |
| Accounts  | outstanding, deliveries, invoices and PDFs       | no                     | no            | yes                           |
| Purchaser | outstanding, deliveries, invoices and PDFs       | yes                    | yes           | no                            |
| Viewer    | outstanding, deliveries, invoice list (no PDFs)  | no                     | no            | no                            |

Every role can see the catalogue (without prices), the GroNext team card, report a problem, and see notifications and the announcement bar. Only Owner and Purchaser see prices, use the cart, place order requests and read letters. Only Owner and Accounts get the payment-received notice.

### GroNext staff (in Sales Connect)

Staff never log in to myGroNext to manage it. They work in Sales Connect, which feeds myGroNext:

- Back office or the sales team raise a **Partner User Request** (the login of one person for one store). The **Credit Head** or **System Manager** approves it. The maker cannot approve their own request.
- The **Sales Manager** reviews and the **Credit Head** decides a "Delete my account" request (`docs/account-deletion-contract.md`).
- Category heads and the back office write offers, letters and announcements, with a second person approving.
- **Resend current state**, store block and unblock, and "Unlock myGroNext login" are Sales Connect actions that reach myGroNext through the signed provisioning channel.

The technical operator of the server uses the admin command line (`infra/README.md`, section "Admin CLI").

## What it does

- Sign in with a mobile number and a WhatsApp code. Trusted devices, device list, "log out everywhere", switch store.
- Home: outstanding, overdue and last payment, each with its "as of" time.
- Documents: invoice (IN) and credit note (CN) lists with the exact PDF that SAP prints.
- Deliveries: dispatch details and delivery state, past facts only.
- Shop: the GroNext catalogue with typo-tolerant search, GST-inclusive prices for Owner and Purchaser, wishlist, "frequently bought together", offers and scheme progress.
- Cart and order requests. An order is a request: Sales Connect approves it and a person punches it in SAP. The store sees the status and the invoice numbers.
- Help with an order, report a problem, the GroNext team card.
- Notifications in the app, plus optional WhatsApp, e-mail and push alerts (off by default).
- Letters, the announcement bar, home banners and login slides.
- "Delete my account", in the app and on `/delete-account`.
- Public pages without sign-in: `/privacy`, `/terms`, `/delete-account`.

Contracts for each of these are linked in the map below.

## What it deliberately does not do

- **No stock, ever.** No quantity, warehouse or "available" appears on any partner surface. The sync never copies stock into partner-readable tables, and a test fails if a shared schema gains a stock field (`packages/shared/test/no-stock-fields.test.ts`).
- **No credit limit or available credit.** The API sends outstanding, overdue and "as of" only.
- **No ledger.** The ledger was removed from the app (Ruling 399). Ledger lines are still synced, only to raise payment-received notices.
- **No payment, no returns, no schemes of its own.** Orders are requests; money is handled outside myGroNext.
- **It never writes to SAP.** The only SAP client is the sync worker, with a SELECT-only login.
- **No sign-up.** Only an approved Partner User from Sales Connect can ever log in.
- **No consumer data.** Only store staff.
- **Prices:** always GST-inclusive. A price of 0 means "price on request", never Rs 0.
- **No WhatsApp in the interface.** The code is delivered on WhatsApp, but the app shows no WhatsApp button or link.

### Feature switches

Several features are off until switched on. The API reads them from its environment (`apps/api/src/config.ts`); the full list is in [`docs/reference/configuration.md`](reference/configuration.md).

| Switch                                    | Default | Effect                                                                                                   |
| ----------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------- |
| `PILOT_READ_ONLY`                         | `true`  | Pilot rules. Message alerts (`NOTIFY_MESSAGES_ENABLED`) and the WhatsApp webhook are refused while it is true. Slide texts may not promise ordering, tracking or payment. |
| `ORDERING_ENABLED`                        | `false` | Cart and order routes (`/v1/cart*`, `/v1/orders*`) answer 404 while off. Allowed while `PILOT_READ_ONLY` is true. |
| `DELIVERIES_ENABLED`                      | `false` | The Deliveries page and the dispatch details on invoices. Allowed while `PILOT_READ_ONLY` is true.       |
| `NOTIFY_MESSAGES_ENABLED`                 | `false` | The alert settings (WhatsApp and e-mail). Refused while `PILOT_READ_ONLY` is true.                       |
| `PUSH_APP`, `PUSH_WEB`                    | `off`   | Push on the app and on the web. Works only together with the worker's sender.                            |
| `BUNDLES_ENABLED`                         | `false` | Bundles on partner screens.                                                                              |
| `DEMO_SHOW_PRICES`                        | `false` | Lets the demo store see prices, use the cart and place orders.                                           |
| `MIN_APP_VERSION`                         | `0.1.0` | Older app builds get "update the app" (HTTP 426). `0.0.0` switches the check off.                        |

The worker has its own switches for each feed and channel (`ACCOUNT_SYNC_ENABLED`, `CATALOGUE_SOURCE`, `DELIVERY_SOURCE`, `ORDER_PUSH`, `ACCOUNT_DELETION`, `NOTIFY_PUSH`, and so on). Which are on in production is in the production environment file, not in this repository.

## Glossary

| Term                      | Meaning                                                                                                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Store                     | A GroNext customer (a retailer). The word used in everything partners and staff read.                                                                        |
| Firm, dealer              | The same thing in code. `firm` is the table `core.firm`; `dealer_id` and `app.dealer_id` are the firm's id in the row-level-security key. `dealer.*` tables hold per-store data. |
| Person                    | One human who signs in (`auth.person`). One person may belong to several stores of one business group, with a role in each (`auth.membership`).           |
| CardCode                  | The store's customer code in SAP (for example `C-DEV-0001` in development). It links a store in SAP, Sales Connect and myGroNext.                              |
| Role                      | Owner, Accounts, Purchaser or Viewer: what a person may see in one store.                                                                                    |
| Partner User              | The Sales Connect record behind a person (name like `PU-00001`, the `personRef`). Approval there is what creates a login here.                               |
| Sales Connect             | GroNext's internal tool on Xcelerate (Frappe). Master of logins, the catalogue list, offers, orders, letters and announcements.                              |
| SAP                       | SAP Business One, GroNext's accounting. myGroNext reads it read-only for invoices, credit notes, receipts and outstanding.                                   |
| Xcelerate                 | The server that runs Sales Connect.                                                                                                                          |
| Sync worker               | The background service (`apps/sync-worker`). The only part that talks to SAP and Sales Connect.                                                              |
| Provisioning              | Sales Connect pushing signed events (create, change, block a person) to the worker. See `docs/provisioning-contract.md`.                                     |
| Quarantine                | A provisioning event the worker could not apply, parked in `provisioning.quarantine` with a reason (for example `firm_unknown_in_sap`, `firm_not_activated`) until staff act. |
| Auto-activation           | A store unknown to myGroNext is read from SAP on its first approved login and activated, unless it is not in SAP or is an internal group.                    |
| Internal groups 109, 110  | SAP customer groups for internal transfers. Never activated.                                                                                                 |
| Blocked store             | A store with `active = false`. It is never reactivated automatically.                                                                                        |
| OTP / login code          | The 6-digit code sent on WhatsApp. Stored only as an HMAC; valid 5 minutes; 3 tries per code.                                                                |
| Number lock               | A phone number is locked for 15 minutes, then 1 hour, then 4 hours after repeated wrong codes. Staff can unlock it.                                           |
| Spray breaker             | The guard against someone trying many numbers: it pauses the networks involved, and in the worst case new-device login for everyone, for 15 minutes.         |
| Trusted device            | A device that signed in before. It is remembered for 90 days of use and may request codes under its own quota.                                               |
| Turnstile                 | Cloudflare's robot check on the sign-in form.                                                                                                                |
| RLS                       | Postgres row-level security. Every per-store table filters rows to the store set in the transaction.                                                         |
| OTA                       | Over-the-air update of the app's JavaScript, signed with GroNext's own key and served by our API. No Expo or EAS account is used.                            |
| Pilot read-only           | `PILOT_READ_ONLY`. See "Feature switches".                                                                                                                   |
| Demo store                | A synthetic store (`core.firm.demo`, card code `C-REVIEW-0001`) for app store review. Prices are withheld unless `DEMO_SHOW_PRICES` is true.                  |
| Review login              | The fixed login of the app store reviewer: one number, one fixed code held only as a scrypt hash (`REVIEW_LOGIN_CODE_HASH`). Works only while a Sales Connect switch is on. |
| Feed                      | A signed document Sales Connect serves and the worker pulls (catalogue, offers, letters, team, announcements, contact, affinity, settings, broadcasts).      |
| Inkwell                   | The Windows tool that renders invoice and credit note PDFs with SAP's own layout and uploads them to S3. See `docs/pdf-store-contract.md`.                   |
| IN, CN, GR, RCT           | Document names: invoice, credit note, goods return (a credit note in SAP), receipt.                                                                          |
| R440                      | The Dell server on which production runs.                                                                                                                    |

## Map of the docs folder

Start with the page for your job.

| Folder or file                                         | What is in it                                                                                      |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `docs/overview.md`                                     | This page.                                                                                         |
| [`docs/architecture.md`](architecture.md)              | Components, data flows, database roles, RLS, Redis, search, worker schedule, health checks.         |
| [`docs/security.md`](security.md)                      | Threat model, controls, secrets, retention, deletion, supply chain.                                  |
| `docs/guides/`                                         | Plain-language guides: store guide, staff guide, troubleshooting ([store](guides/store-guide.md), [staff](guides/staff-guide.md), [troubleshooting](guides/troubleshooting.md)). |
| `docs/operations/`                                     | Running the server: install, release, backups, TLS, monitoring, logs, WhatsApp, mobile release, Sales Connect settings ([release](operations/release.md), [monitoring](operations/monitoring-and-alerts.md)). |
| `docs/developer/`                                      | Setup, repo map, coding rules, migrations, tests and CI ([repo map](developer/repo-map.md), [migrations](developer/migrations.md)). |
| [`docs/reference/configuration.md`](reference/configuration.md) | Every environment variable, default and production check.                          |
| `docs/*-contract.md`                                   | Wire contracts with Sales Connect and others: [catalogue](catalogue-contract.md), [offers](offers-contract.md), [provisioning](provisioning-contract.md), [delivery](delivery-contract.md), [order request](order-request-contract.md), [announcements](announcements-contract.md), [affinity](affinity-contract.md), [letters](letters-contract.md), [notifications](notifications-contract.md), [notify settings](notify-settings-contract.md), [push](push-contract.md), [team and issues](team-issues-contract.md), [PDF store](pdf-store-contract.md), [account deletion](account-deletion-contract.md). |
| [`docs/decisions.md`](decisions.md)                    | Every owner decision and ruling, in order.                                                          |
| `docs/deploy/`                                         | The pilot deploy runbook, rollback, go-live checklist, app release ([runbook](deploy/deploy-runbook.md), [rollback](deploy/rollback-runbook.md), [go-live](deploy/go-live-checklist.md), [app release](deploy/app-release.md)). |
| `docs/legal/`                                          | Privacy notice, terms of use, login consent, DPDP checklist, internal provider list.                |
| [`docs/design-tokens.md`](design-tokens.md), `docs/design/`, `docs/brand/` | Colours, type, spacing, login design values, logo.                          |
| `docs/specs/`                                          | The original architecture and security designs of 16-11-2026. History: where they differ from the code, the code and the pages above win. |

## Related

- [Architecture](architecture.md)
- [Security](security.md)
- [Decisions](decisions.md)
- [Configuration reference](reference/configuration.md)
- [Infrastructure README](../infra/README.md)
