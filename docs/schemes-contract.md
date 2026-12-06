# Schemes contract (GroNext Schemes): Sales Connect to myGroNext

The wire contract for the schemes feed that Sales Connect serves (`sales_connect.portal.schemes_feed?v=1`) and the sync
worker's `schemes` job pulls. The code that enforces it is `SchemesFeed`, `schemeForbiddenKeysIn` and `schemeTextProblem`
in `packages/shared/src/schemes.ts`. The design and the owner rules are in `reports/2026-12-03-mygronext-schemes-design.md`;
the clarifications Sales Connect added on 04-12 are in `reports/2026-12-04-scheme-feed-contract-changes.md`.

Sales Connect's Scheme Master is the master. myGroNext only reads it: no write to Sales Connect or SAP, nothing the feed
does not carry is ever shown to a partner.

## Transport and signing

- `GET https://<Sales Connect address>/api/method/sales_connect.portal.schemes_feed?v=1`, internal network only, pulled
  every 15 minutes and once at start. `SCHEMES_FEED_URL` absent = the module is off (the API answers empty lists, 404 for
  a scheme, no pop-up).
- Signed exactly as the catalogue and offers feeds (`docs/catalogue-contract.md`): the same `X-Catalogue-*` headers,
  HMAC-SHA256, +-300 s window and keys (`CATALOGUE_KEYS`). One JSON document, at most 20 MB.
- In development and test only, `schemes.json` in the catalogue fixture directory is read instead
  (`FixtureSchemesSource`); `pnpm` script `dev-catalogue-fixtures` writes a rich demo one.

## The document (v1)

Every object is strict: an unknown field anywhere rejects the whole run. Wire names are snake_case. A field marked
`null` may be absent and then reads as null.

```json
{
  "v": 1,
  "generated_at": "2026-12-03T18:00:00Z",
  "schemes": [{
    "code": "SCH-2026-0042",
    "title": "Toshiba front load: buy 6, get 1 free",
    "kind": "price_support | buy_x_get_y | target_slab",
    "status": "active | paused",
    "brand": "TOSHIBA", "category": "CE",
    "valid_from": "2026-12-01", "valid_to": "2026-12-31",
    "terms": ["Counts by order date"],
    "letter_url": null,
    "items": ["I0005513"],
    "slabs": [{
      "from_qty": 6, "to_qty": null, "from_value": null,
      "support_per_unit": 1000,
      "block_size": 6, "free_qty": 1, "free_item_code": "I0005513", "free_item_name": "32\" TV",
      "reward_options": ["cn", "free", "trip"], "cn_amount": 12000, "reward_text": "1 free 32\" TV or ₹12,000 CN"
    }],
    "limit": {"scope": "none | per_partner | per_partner_product", "qty": 1}
  }],
  "progress": [{
    "card_code": "C00123", "scheme_code": "SCH-2026-0042",
    "units": 14, "value": 812000,
    "current_slab": 1, "next_gap_units": 4, "next_gap_value": null,
    "blocks_done": 2, "blocks_waiting_choice": 1,
    "earned_amount": 24000, "on_hold_amount": 0, "adjusted_amount": 0,
    "reward_choice": null, "settled": false,
    "updated_at": "2026-12-03T17:59:00Z",
    "lines": [{"date": "2026-12-02", "doc": "IN 12345", "units": 4, "effect": "counted", "amount": null}]
  }]
}
```

Field rules (beyond the types):

- `code`: letters, digits, `.`, `_`, `-`, at most 40 (the notice key `scheme:<code>:reward:<n>` must fit 64).
- `kind` needs its figures: `buy_x_get_y` a slab with `block_size` and a `free_qty` **or** a `cn_amount` (a Buy X get Y
  that pays CN only is allowed); `price_support` a slab with `support_per_unit` > 0; `target_slab` a slab with `from_qty`
  or `from_value`. `valid_to` is not before `valid_from`. At most 2000 `items`, 200 schemes, 50 slabs, 30 terms.
- `letter_url`: `https://...` or a `/path`.
- `current_slab` is 1-based into `slabs` (0 or null: none). `next_gap_units` for buy X get Y is the units to the next
  block; for the other kinds the gap to the next slab; null when there is none.
- `earned_amount` is the CN earned on billed units before return adjustments; `adjusted_amount` is the CN taken back for
  returns after the period (positive; the partner nets the two); `on_hold_amount` is what Sales Connect holds. A free
  piece is goods, never in `earned_amount`.
- `lines[].doc` is 1-64 characters of text; `units` is whole units, `effect` says the direction; at most 500 lines a row.
- `limit` is `{scope, qty, counts}`; `counts` is `units` or `orders` (optional, default `units` for old feeds): what `qty`
  counts. Sales Connect's engine applies the limit (its `next_gap_units`, blocks and rewards already reflect it), so
  myGroNext shows it as given (`limit.counts` in the API) and **never** applies it to a count again.
- Active and Paused schemes are sent whatever their dates; the Active / Ended tabs go by the dates. A Closed scheme is
  never sent. `progress` covers only eligible (firm, scheme) pairs of myGroNext firms; a firm with an eligible scheme and
  nothing bought has a row of zeros.

## What the sync checks and does

1. The raw JSON is walked for forbidden keys: NLC, cost, funding, deviation, an approver, an internal title, credit limit,
   stock, warehouse, on-hand, open-box, available (`SCHEME_FORBIDDEN_KEY`). The catalogue's `qty` guard is **not** used:
   `from_qty`, `to_qty`, `free_qty` and `limit.qty` are the scheme's own thresholds.
2. The strict schema. A duplicate scheme code, a duplicate (card, scheme) pair or progress for an unlisted scheme also
   rejects the run.
3. A rejected run keeps everything as it was and raises one `schemes_feed_rejected` alert a day (reason and key paths,
   never values). A network error just fails the run; `schemes_stale` is raised when the last good run is over 2 hours old.
4. Shrink guard: an empty scheme list after a run that kept 5 or more is refused (`shrunk`) unless
   `CATALOGUE_ALLOW_SHRINK=true`.
5. Each scheme's texts (title, terms, free item name, reward text) must be plain (no markup, link, e-mail, phone number,
   or the word NLC; the word "scheme" is fine). A scheme that fails is dropped on its own with one
   `schemes_text_refused` alert a day naming its code.
6. A scheme ended more than 90 days ago is left out. A card code that is not an active firm is left out.
7. One transaction: upsert schemes by code (ids stay), replace slabs and items, upsert progress by (firm, scheme),
   replace ledger lines, delete what the feed no longer lists, write the notices, then the sync state. Progress is kept
   only for schemes that have started (an upcoming scheme is invisible).
8. Data older than 24 hours (no good run) is hidden by the API.

## Notices (in-app and push)

`dealer.notification` kind `scheme`, one per firm and event, once ever (the event key is fixed):

| event | key | when |
|---|---|---|
| `new` | `scheme:<code>:new` | the first progress row of a live, active scheme for the firm |
| `reward` | `scheme:<code>:reward:<n>` | a block done (buy X get Y) or a slab reached; once per milestone number |
| `confirmed` | `scheme:<code>:confirmed` | `reward_choice` goes from null to set |
| `ending` | `scheme:<code>:ending` | 3 days or fewer left (IST), a gap to the next reward, active |

None on the first (baseline) run, except `ending`. Pushes follow the notification settings
(`docs/notify-settings-contract.md`). The partner API is documented in
`reports/2026-12-04-mygronext-schemes-api.md`.

## Screens (web and app, 04-12-2026)

- Where: Home card "Schemes for you" (top 3), You > Schemes (Active / Ended), scheme page (`#scheme/<code>` on the
  web), a line under the price on a product page, a banner over "Proceed to order" in the cart. No fifth tab. Owner and
  Purchaser only (`catalogue.price`); other roles never call the Schemes API.
- `GET /v1/schemes/for-item/:code` also takes a product id (a uuid): the product page knows the product's id, not the
  item code. An unknown id gives an empty list.
- Usage events: `scheme_view` (the scheme page shown; subject = the scheme code) and `scheme_progress_view` (the list
  shown; no subject) are client events; `scheme_join` stays reserved. The API records a `scheme_view` only for a store
  with a progress row.
- One pop-up per app open (a module flag on the web and the app); on the app the notification explainer comes first and
  a scheme pop-up never follows it in the same open.
- The app's JavaScript is version 1.0.2 over the installed 1.0.1 binary: `runtimeVersion` is pinned to `1.0.1`
  (`NATIVE_RUNTIME_VERSION` in `apps/mobile/app.config.ts`), and `scripts/ota-publish.ts` uses that runtime for the update.

## Polish 06-12-2026

- `GET /v1/schemes/:code` items carry `photo` (the product's own first photo, `{ id }`, `{ id, weak: true }` when
  it fails the catalogue's photo test, `null` when none; same rule as the catalogue cards). The "See all" rows of
  What to buy show it as a 56 px thumbnail; a product with no photo shows the app's usual category glyph.
- Cart banner copy (Buy X get Y): when units already counted from earlier invoices make the cart complete a block,
  the text says so: "Your cart earns 1 free LED TV (6 in cart + 2 already counted). Add 4 more for the next
  1 free". The next-reward gap counts from the units already counted, so it is not "every 6 from the cart".
- The scheme slot (cart banner, product page line) uses the app's own type (14 px regular title, 13 px muted
  sub-line), the link colour `--link` (underlined only under the pointer, as every other link) and the
  `--status-ok` bar. No scheme text is bold-green or hard-coded.
- The old v1 "Rewards" slab list (label and reward, which read the same for a flat price support) no longer
  exists; the v2 scheme page shows the support once.
