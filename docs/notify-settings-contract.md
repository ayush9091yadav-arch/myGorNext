# Notification settings and broadcasts: Sales Connect to myGroNext

Two signed feeds made in Sales Connect by GroNext staff and pulled by the sync worker. Both are signed as the catalogue
feed (`docs/catalogue-contract.md`, `CATALOGUE_KEYS`). Code: `SettingsFeed`, `BroadcastsFeed`, `noticeSettingKey`,
`broadcastTextProblem` in `packages/shared/src/notify-settings.ts`. Strict objects: an unknown field rejects the run.
Wire names are snake_case. (The shapes below are what myGroNext implements; Sales Connect matches them.)

## Settings feed: `sales_connect.portal.settings_feed?v=1`

`SETTINGS_FEED_URL` absent = off. Every 5 minutes and once at start. The sync keeps **the last good copy**
(`catalogue.notify_settings`, one row): a rejected or unreachable run changes nothing. With no copy ever, the defaults
apply: every type on (push and in-app), amounts off, no quiet hours.

```json
{
  "v": 1,
  "generated_at": "2026-12-04T05:55:00Z",
  "notification_types": [
    {"kind": "invoice", "push": true, "in_app": true, "show_amounts": false},
    {"kind": "scheme_reward", "push": true, "in_app": true, "show_amounts": false}
  ],
  "quiet_hours": {"start": "21:00", "end": "09:00"},
  "broadcast_daily_cap": 2,
  "contact": null
}
```

- `kind` is one of: `invoice`, `credit_note`, `receipt`, `dispatched`, `delivered`, `order`, `issue`, `offer`,
  `launch`, `letter`, `announcement`, `broadcast`, `scheme_new`, `scheme_reward`, `scheme_reward_confirmed`,
  `scheme_ending`. Each at most once. A kind with no row is push on, in-app on, amounts off.
- `push`: the type sends a push. `in_app`: it shows in the Notifications list and the bell. `show_amounts`: the push may
  carry the amount (invoice, credit note, receipt, as before).
- `quiet_hours`: one global pair (IST, `HH:MM`, different), or null. Pushes inside it wait for its end.
- `broadcast_daily_cap`: broadcasts a partner can get per IST day (1-20, default 2); myGroNext enforces it too.
- `contact`: accepted (an object or null) and not used by the notify jobs.
- **Once a copy exists it decides the push** (the per-type row, the quiet hours, the amounts); a person's own saved
  settings no longer gate a push (the API for them stays, for tests and admin). The message channels (WhatsApp, e-mail)
  keep the consent defaults and the person's settings. With no copy, a person who never saved settings has every group
  on for push and none of the quiet hours; the message channels keep marketing off until opt-in.
- **Consent.** Offers, launches and broadcasts are promotional; the consent text says promotional messages go only to
  people who opted in. The `offer`, `launch` and `broadcast` rows' `push` flag is the owner's switch for them: default
  on, as asked, but the owner should decide it knowingly.

## Broadcasts feed: `sales_connect.portal.broadcasts_feed?v=1`

`BROADCASTS_FEED_URL` absent = off. Every 2 minutes and once at start. Approved, due, not yet expired items with the
audience already resolved to card codes.

```json
{
  "v": 1,
  "generated_at": "2026-12-04T05:55:00Z",
  "broadcasts": [{
    "id": "BCN-2026-0012",
    "title": "Orders cut-off today",
    "text": "Orders placed after 6 PM are processed on the next working day.",
    "opens": {"kind": "home", "ref": null},
    "send_at": "2026-12-04T05:00:00Z",
    "expires_at": "2026-12-05T05:00:00Z",
    "card_codes": ["C00123", "C00456"]
  }]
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
- Due means `send_at` <= now < `expires_at`; `expires_at` after `send_at`. Anything the stock/cost key guard refuses
  (`schemeForbiddenKeysIn`) rejects the run, as do a bad shape and a duplicate id (`broadcasts_feed_rejected`, once a day).
- One in-app notice per (firm, broadcast id) (`dealer.notification` kind `broadcast`, event key `broadcast:<id>`), so a
  rerun, a resend or an edit after sending changes nothing. The push fan-out then pushes it to each person of the firm
  (every role; the settings row and quiet hours apply; push expires 24 hours after the notice).
- A firm gets at most the daily cap per IST day; one over the cap waits and is made on a later run if still unexpired.
- A tap opens the target; a target that is gone, or a page the role may not open (scheme and letter are for the price
  roles), opens Home. Cards unknown or not active are left out.

## Old apps

Installed 1.0.1 apps parse answers strictly. The notification kinds `scheme` and `broadcast`, the link pages `scheme`,
`brand`, `home` and the alert groups `schemes`, `announcements` are served only to the web and to an app that sends
`X-App-Version` >= `1.0.2` (`NEW_NOTIFICATIONS_MIN_APP_VERSION`). An older app is served exactly what it was; test
`apps/api/test/old-app-compat.test.ts` replays the answers through the frozen 1.0.1 schemas.
