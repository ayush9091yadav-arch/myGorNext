# Notifications contract (plan 10)

> **Status and layout (4 December 2026).** The in-app notification centre and push are on the R440. WhatsApp message alerts are **off** there (`NOTIFY_WHATSAPP=off`, `PILOT_READ_ONLY=true`, no notification number, no webhook). Where this page says `core.env` it means the worker's settings and `dmz.env` the API's; on the R440 both are the one file `/srv/mygronext/config/r440.env`. Setup and what to do about templates: [WhatsApp](operations/whatsapp.md).

Rulings 183-197 in `docs/decisions.md`. The in-app notification centre is on in the pilot. Message
alerts (WhatsApp, and the optional e-mail copy) are **off** in the pilot and refused while
`PILOT_READ_ONLY=true`.

## 1. Events

Events come only from data the syncs already hold. There are no new SAP reads.

| Kind          | From                                                                                                | Event key                        | Shown as                                             |
| ------------- | --------------------------------------------------------------------------------------------------- | -------------------------------- | ---------------------------------------------------- |
| `invoice`     | `dealer.document`, code IN, not cancelled                                                           | `IN:<DocEntry>`                  | Invoice IN 12345 raised                              |
| `credit_note` | `dealer.document`, code CN or GR, not cancelled                                                     | `CN:<DocEntry>`, `GR:<DocEntry>` | Credit note CN 1 issued / Goods return GR 1 recorded |
| `receipt`     | `dealer.ledger_line`, code RCT, not cancelled                                                       | `RCT:<number>`                   | Payment received: RCT 456                            |
| `offer`       | `catalogue.offer`: live, covers a listed product, feed fresh                                        | `offer:<code>`                   | New brand offer from HP                              |
| `launch`      | `catalogue.item` created in the last 7 days (IT, CE, SDA)                                           | `launch:<item code>`             | New launch from Lenovo                               |
| `dispatched`  | `dealer.document.lr_date` (only when deliveries are on)                                             | `dispatched:<DocEntry>`          | Invoice IN 9 dispatched                              |
| `delivered`   | `dealer.delivery_state` delivered (only when deliveries are on)                                     | `delivered:<DocEntry>`           | Invoice IN 9 delivered                               |
| `letter`      | `catalogue.letter` (letters sync, Ruling 401), in-app only                                          | `letter:<letter code>`           | New letter from HP / New letter from GroNext         |
| `order`       | `core.portal_order` state changes (only while ordering is on)                                       | the order and its state          | Order MG-1A2B3C4D approved                           |
| `broadcast`   | Sales Connect broadcasts feed (`docs/notify-settings-contract.md`); stored kind, served as `letter` | `broadcast:<id>`                 | GroNext's own title and text                         |

- **GroNext's settings.** The settings feed (`docs/notify-settings-contract.md`) can switch a type's push or in-app
  list off, add global quiet hours and limit amounts; with no copy, nothing changes.
- **Invoice timing.** An invoice notifies when it first appears in the document sync. The sync does
  not know the IRN, so no wording mentions it (Ruling 184).
- **De-dup.** Keys are kept per firm in `core.notify_seen`; offers and launches also go in
  `core.notify_global_seen`.
  - A firm's first run is a silent baseline.
  - After that, a new key notifies only when it is dated within the last 7 IST days (Ruling 186).
  - Offers and launches each take their own silent baseline on the first run that sees their feed
    fresh, so a feed that starts late announces nothing it already holds (Ruling 201).
  - Delivery notices start on the IST day the delivery source is switched on for the firm (and
    again after it was off): an earlier dispatch or delivery is recorded, never announced
    (Ruling 202).
  - A catalogue row a notice cannot hold (a code with a space or over 64 characters, a blank brand
    or name) is skipped (Ruling 203).
- **Offer words.** An offer notice shows the brand's title only when the title holds no figure (no
  digit, currency word or per cent); otherwise it shows the brand and "Valid to" alone
  (Ruling 204).
- **My categories.** Offers and launches go only to firms that buy the category (`buys` in the team
  feed); a firm with no team row gets every category. At most 10 launch notices a firm per IST day
  (Ruling 187).
- **Roles.** Each kind needs a permission (`NOTIFICATION_PERMISSION` in `@mygronext/shared`):

  | Kind                     | Permission                                    |
  | ------------------------ | --------------------------------------------- |
  | invoice and credit note  | `documents.list`                              |
  | receipt                  | `receipts.view` (Owner, Accounts; Ruling 399) |
  | offer and launch         | `catalogue.view`                              |
  | dispatched and delivered | `deliveries.view`, and deliveries must be on  |
  | order                    | `orders.view` (Owner, Purchaser), ordering on |
  | letter                   | `letters.view` (Owner, Purchaser; Ruling 401) |

  No kind carries a price or an amount (Ruling 188).

- **Letters** (Ruling 401). The letters sync writes the notice itself, for each firm of a letter's
  audience, when it first sees a letter published within the last 7 days (never on its first run);
  never a WhatsApp or SMS message. The centre shows it only while the letter is held and ready, and
  it opens the letter (`{ page: 'letter', id }`).

## 2. API

| Route                               | What                                                                                                                                                                                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /v1/notifications`             | The newest 50 of the last 90 days, plus `unread`. A notice is hidden while the thing it names is gone.                                                                                                                                                                                           |
| `GET /v1/notifications/count`       | `{ data: { unread } }`, capped at 99. The bell asks every 60 s while the page is visible.                                                                                                                                                                                                        |
| `POST /v1/notifications/read`       | `{ ids: [...] }` (1-50) or `{ all: true }`, for the caller only. Answers the new count.                                                                                                                                                                                                          |
| `GET`/`PUT /v1/notifications/prefs` | The groups this role can have, which are on, and the quiet hours. Answers 404 unless `NOTIFY_MESSAGES_ENABLED=true` or push is offered (plan 15). The Order updates group (`orders`, push only) is listed only while push is offered; a save keeps a group that is not shown at its saved value. |

A notice is `{ id, kind, title, body, at, read, link }`. `link` is one of:

- `documents` (with the number)
- `outstanding` (a receipt; Ruling 399, was `ledger`)
- `offer` (with its id)
- `product` (with its id)
- `deliveries`
- `order` (with its id)

## 3. Message alerts (off in the pilot)

Push (plan 15) is the third alert channel: see `docs/push-contract.md`. It differs in two ways (Ruling 544): offers
and launches push to every registered phone by GroNext's per-type switch alone, and push quiet hours are fixed at
21:00-09:00 IST. An order notice never makes a WhatsApp message or an e-mail copy.

### Worker settings (`core.env`)

- `NOTIFY_WHATSAPP` = `off`, `fake` or `meta`.
  - `fake` is allowed only in development and test, and shows on `/dev/notifications`.
  - `meta` is refused while `PILOT_READ_ONLY=true`.
- With `meta`, these are all required:
  - `NOTIFY_WA_PHONE_NUMBER_ID`. This is the **notification** number's id, never the OTP number's.
  - `NOTIFY_WA_ACCESS_TOKEN`
  - `NOTIFY_WA_API_VERSION`
  - `NOTIFY_WA_LANGUAGE`
  - `NOTIFY_WA_TEMPLATES`, with every kind exactly once:
    `invoice:<name>,credit_note:<name>,receipt:<name>,offer:<name>,launch:<name>,dispatched:<name>,delivered:<name>`
- `NOTIFY_EMAIL=on` sends a plain-text e-mail copy. It is refused while `PILOT_READ_ONLY=true` in
  every environment, unless the mailer is the fake (development and test only; Ruling 205).

### Who gets a message (Ruling 192)

A person gets a message only when all of these hold:

- They are active and their membership is active.
- Their role may see the kind.
- The group is on in their settings. By default, Documents, Payments and Deliveries are on; Offers
  and New launches are opt-in.
- Their number has not sent STOP.

Timing and limits:

- **Quiet hours.** The default is 21:00-09:00 IST; a message waits until the quiet hours end.
- **Marketing cap.** At most 2 marketing messages a person a week.
- **Expiry.** A message expires 24 hours after its notice.
- **Retries.** A failed send is tried 5 times, then marked failed with a `notify_send_failed` alert.
- **One run at a time.** The message run holds a database lock; a second worker's run does nothing,
  so a message is never sent twice by two workers (Ruling 198).

### Template parameters

Parameters are system values only, and are checked by `messageParamsProblem` before any send:

- `{{1}}` is the document reference (`IN 12345`), or the brand for offers and launches.
- `{{2}}` is a date, `dd-mm-yyyy`. For an offer it is the valid-to date; for a launch, the day it
  was first seen.

A message never carries an amount, a price, a link, a serial number or stock. Anything else is
refused with a `notify_params_refused` alert, and the alert holds ids only.

### Template texts for Meta approval

Language `en`. The owner submits these. Documents, payments and deliveries are Utility templates;
offers and launches are Marketing templates.

| Kind          | Category  | Body                                                                                        |
| ------------- | --------- | ------------------------------------------------------------------------------------------- |
| `invoice`     | Utility   | `myGroNext: invoice {{1}} dated {{2}} has been raised. Open the myGroNext app to see it.`   |
| `credit_note` | Utility   | `myGroNext: {{1}} dated {{2}} has been recorded. Open the myGroNext app to see it.`         |
| `receipt`     | Utility   | `myGroNext: payment {{1}} dated {{2}} has been received. Open the myGroNext app to see it.` |
| `dispatched`  | Utility   | `myGroNext: invoice {{1}} was dispatched on {{2}}. Open the myGroNext app to see it.`       |
| `delivered`   | Utility   | `myGroNext: invoice {{1}} was delivered on {{2}}. Open the myGroNext app to see it.`        |
| `offer`       | Marketing | `myGroNext: a new {{1}} brand offer is live until {{2}}. Open the myGroNext app to see it.` |
| `launch`      | Marketing | `myGroNext: a new {{1}} product launched on {{2}}. Open the myGroNext app to see it.`       |

The e-mail copy follows the same rule: an offer or a launch names the brand (and the offer's last
day) only, never the offer title or the item name, and it is sent only when the parameters above
pass (Ruling 204).

The nightly invoice e-mail from Sales Connect stays as it is (Ruling 194).

## 4. Stopping WhatsApp alerts (Ruling 531, was the STOP webhook of Ruling 193)

myGroNext has **no inbound WhatsApp endpoint**: there is no `/v1/public/whatsapp`, no Meta
callback URL and no webhook secret. The API refuses to start if `WA_WEBHOOK_APP_SECRET` or
`WA_WEBHOOK_VERIFY_TOKEN` is still set in its environment (dmz.yml no longer passes them; remove them from
any compose file and env file), so a stale setting is noticed. In Meta, the notification
number needs no callback.

A person who wants WhatsApp alerts stopped asks in an issue. Staff procedure:

1. Check who the request comes from (the issue is from the signed-in person).
2. On the core VM, in the worker container: `pnpm admin whatsapp-alerts:stop <mobile>` (10 digits,
   `+91...` or `0...`). To switch them on again: `pnpm admin whatsapp-alerts:start <mobile>`.
3. Answer the issue. Each run writes an `admin.whatsapp_alerts_stop` or
   `admin.whatsapp_alerts_start` audit row (last 4 digits only); running it twice changes nothing.

- The command calls `core.staff_set_wa_stop` (migration 081, as `portal_sync`), which sets the same
  state the webhook set: `core.wa_stop`. The sender still honours it through `core.wa_stopped`
  (every message alert to that number is skipped, as before; the in-app bell is not affected).
  A `start` also lifts a stop that an account erase moved to the hashed list.
- Latest staff action wins; there is no message-order rule any more (Ruling 199 applied to the
  webhook only).
- `core.record_wa_keyword` and `core.wa_keyword_seen` (migrations 026, 077) stay in the database,
  unused by the API.
- OTP and security messages use the OTP number and are not affected.

## 5. Retention (Ruling 196)

- Notices are deleted after 90 days, and sent or ended messages after 30 days (daily, 03:30 IST).
- A firm's deactivation purges its notices, read marks, settings, messages and seen keys.
- `core.wa_stop` is kept, because a STOP is the person's choice.
