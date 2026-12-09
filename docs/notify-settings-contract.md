# Notification settings and broadcasts: Sales Connect to myGroNext

Two signed feeds made in Sales Connect by GroNext staff and pulled by the sync worker. Both are signed as the catalogue
feed (`docs/catalogue-contract.md`, `CATALOGUE_KEYS`). Code: `SettingsFeed`, `BroadcastsFeed`, `noticeSettingKey`,
`broadcastTextProblem` in `packages/shared/src/notify-settings.ts`. Strict objects: an unknown field rejects the run.
The first release of these feeds (migration 080) was server side only; the Schemes release adds the scheme notice kind and the app and web links that read these values (see "Old apps" below).
Wire names are snake_case. Live on the R440 since 4 December 2026 11:05 (release `20261204-notify-16dcae4`): both feed URLs are set in `/srv/mygronext/config/r440.env` and the first settings copy (16 types) and broadcasts run were checked. Pairing and keys: [Sales Connect settings](operations/sales-connect-config.md). (The shapes below are what myGroNext implements; Sales Connect matches them.)

## Settings feed: `sales_connect.portal.settings_feed?v=1`

`SETTINGS_FEED_URL` absent = off. Every 5 minutes and once at start. The sync keeps **the last good copy**
(`catalogue.notify_settings`, one row): a rejected or unreachable run changes nothing. With no copy ever, the defaults
apply: every type on (push and in-app), amounts off, no quiet hours; in practice nothing changes until the first copy
arrives (the person's own settings decide, exactly as before).

```json
{
  "v": 1,
  "generated_at": "2026-12-04T05:55:00Z",
  "notification_types": [
    { "kind": "invoice", "push": true, "in_app": true, "show_amounts": false },
    { "kind": "scheme_reward", "push": true, "in_app": true, "show_amounts": false }
  ],
  "quiet_hours": { "start": "21:00", "end": "09:00" },
  "broadcast_daily_cap": 2,
  "contact": null
}
```

- `kind` is one of: `invoice`, `credit_note`, `receipt`, `dispatched`, `delivered`, `order`, `issue`, `offer`,
  `launch`, `letter`, `announcement`, `broadcast`, `scheme_new`, `scheme_reward`, `scheme_reward_confirmed`,
  `scheme_ending`. Each at most once. A kind with no row is push on, in-app on, amounts off. The `scheme_*` rows govern
  the four scheme notices of the Schemes module (`scheme_new` a new scheme, `scheme_reward` a reward reached,
  `scheme_reward_confirmed` the reward confirmed by GroNext, `scheme_ending` ending soon: `noticeSettingKey`).
- `push`: the type sends a push. `in_app`: it shows in the Notifications list and the bell. `show_amounts`: the push may
  carry the amount (invoice, credit note, receipt, as before).
- `quiet_hours`: one global pair (IST, `HH:MM`, different), or null. Pushes inside it wait for its end.
- `broadcast_daily_cap`: broadcasts a partner can get per IST day (1-20, default 2); myGroNext enforces it too.
- `contact`: accepted (an object or null) and not used by the notify jobs.
- **How a copy gates the push.** No app or web screen shows or saves a person's alert settings any more (push
  review 09-12-2026); a row saved earlier still counts. A type whose row says `push: false` sends no push (checked at
  fan-out and again at send, `type_off`). For **`offer` and `launch` this row is the only switch** (Ruling 544): on
  means every registered phone of every role that may see it, at most 2 offer or launch pushes a week per person.
  The other kinds also honour a group a person turned off earlier. Push quiet hours are fixed at 21:00-09:00 IST for
  everyone; the global `quiet_hours` hold a push as well (both apply). An amount would show only when the type row's
  `show_amounts` **and** the person's stored "Show amounts" are on; nothing can set the latter, so amounts stay off.
  `in_app: false` hides the type from the Notifications list and the bell (API and the badge count alike). The
  message channels (WhatsApp, e-mail) ignore the copy: consent defaults and the person's settings, as before.
- **Consent.** Offers, launches and broadcasts are promotional; the consent text says promotional messages go only to
  people who opted in. The `offer`, `launch` and `broadcast` rows' `push` flag is the owner's switch for them: default
  on, as asked (Ruling 544, 09-12-2026), but the owner should decide it knowingly. A person who does not want them
  turns the "Brand offers" or "New launches" channel off in the phone's settings (Android), or myGroNext's
  notifications (iPhone).

## Broadcasts feed: `sales_connect.portal.broadcasts_feed?v=1`

`BROADCASTS_FEED_URL` absent = off. Every 2 minutes and once at start. Sent, due, not yet expired items with the
audience already resolved to card codes. Sales Connect's "Send notification" has no approval step (only the CE, IT and
SDA Heads send; statuses Draft / Scheduled / Sent / Cancelled) and the feed lists only due, sent items: there is **no
approval or status field**, and myGroNext reads none (an `approved_by` key is a forbidden key and rejects the run).

```json
{
  "v": 1,
  "generated_at": "2026-12-04T05:55:00Z",
  "broadcasts": [
    {
      "id": "BCN-2026-0012",
      "title": "Orders cut-off today",
      "text": "Orders placed after 6 PM are processed on the next working day.",
      "opens": { "kind": "home", "ref": null },
      "send_at": "2026-12-04T05:00:00Z",
      "expires_at": "2026-12-05T05:00:00Z",
      "card_codes": ["C00123", "C00456"]
    }
  ]
}
```

- `id`: letters, digits, `: . _ -`, at most 56. **`ann:` and `let:` prefixes** mark an announcement or a letter pushed on
  request (`ann:ANN-2026-0007`, `let:LET-2026-0003`); their setting kind is `announcement` / `letter`, every other id is
  `broadcast`. Use `opens` home for an announcement and letter (with `ref` the letter code) for a letter.
- `opens`: null (= home) or `{kind, ref}`; `kind` is `home` (ref null), `product` (the item code), `brand` (the brand
  code), `scheme` (the scheme code) or `letter` (the letter code). Every kind but home needs a `ref`.
- `title` at most 60 and `text` at most 180 after cleaning. The partner rules are checked again here: no price or
  amount, link, e-mail, phone number, markup, nor the words NLC, stock, credit limit, firm, portal. A broadcast that
  fails is dropped on its own with one `broadcasts_text_refused` alert a day (ids only).
- Due means `send_at` <= now < `expires_at`, and `send_at` at most 24 hours ago (a broadcast still listed a day
  later is never made); `expires_at` after `send_at`. Anything the stock/cost key guard refuses
  (`schemeForbiddenKeysIn`) rejects the run, as do a bad shape and a duplicate id (`broadcasts_feed_rejected`, once a day).
- One in-app notice per (firm, broadcast id) (`dealer.notification` stored kind `broadcast`, event key
  `broadcast:<id>`), so a rerun, a resend or an edit after sending changes nothing. The push fan-out then pushes it to
  each person of the firm (every role, push only, never WhatsApp or e-mail; no alert group of the person's gates it;
  the type's settings row and both quiet hours apply; push expires 24 hours after the notice; Android channel
  `orders`, which every installed app has). A type whose row is off for both push and in-app makes no notice.
- A firm gets at most the daily cap per IST day (the earliest `send_at` first); one over the cap waits and is made on
  a later run if still due.
- Cards unknown or not active are left out.

## Old apps (installed 1.0.1) and new clients (the web, and an app from 1.0.2)

Installed 1.0.1 apps parse answers strictly: an unknown notification kind, link page or alert group makes them reject
the whole answer. The API therefore decides per client (`clientReadsNewNotifications`: no `X-App-Version` header = the
web = new; an app header below `1.0.2` = old; `NEW_NOTIFICATIONS_MIN_APP_VERSION`):

**Old apps get exactly what they got before the Schemes release:**

- A broadcast is served as kind **`letter`** (the envelope; `wireKindOf`), title = GroNext's title, body = its text.
- Its link is one 1.0.1 knows: `product` (the item, when `opens` is a product still in the catalogue), `letter` (when
  `opens` is a letter this firm can see and the role has `letters.view`), else **`deliveries`**: the 1.0.1 phone has no
  screen for it, so a tap stays on the Notifications list where the whole text is shown. Home, brand and scheme targets
  behave alike for them.
- A scheme notice (kind `scheme`) is never listed or counted for them.
- The push data stays `{n, firm}` (a tap opens the Notifications list and that notice, as for every push).
- The alert group `schemes` is not listed in `/v1/notifications/prefs` and is kept as it was when they save their groups
  (the other groups are theirs to change). No alert group exists for broadcasts.
- The settings copy changes no field of any answer, only which notices are listed.

**New clients** (the web and an app from 1.0.2) get the stored kinds (`broadcast`, `scheme`), the real links (`home`,
`brand`, `scheme`, besides `product` and `letter`; a target that is gone, or a page the role may not open (scheme and
letter are for the price roles), opens Home) and the `schemes` alert group.

`apps/api/test/old-app-compat.test.ts` replays the answers (with broadcasts and schemes, and with and without a
settings copy) through the frozen 1.0.1 schemas (`apps/api/test/fixtures/app-1.0.1-notifications.ts`).
