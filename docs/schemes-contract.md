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
  "schemes": [
    {
      "code": "SCH-2026-0042",
      "title": "Toshiba front load: buy 6, get 1 free",
      "kind": "price_support | buy_x_get_y | target_slab",
      "status": "active | paused",
      "brand": "TOSHIBA",
      "category": "CE",
      "valid_from": "2026-12-01",
      "valid_to": "2026-12-31",
      "terms": ["Counts by order date"],
      "letter_url": null,
      "items": ["I0005513"],
      "slabs": [
        {
          "from_qty": 6,
          "to_qty": null,
          "from_value": null,
          "support_per_unit": 1000,
          "block_size": 6,
          "free_qty": 1,
          "free_item_code": "I0005513",
          "free_item_name": "32\" TV",
          "reward_options": ["cn", "free", "trip"],
          "cn_amount": 12000,
          "reward_text": "1 free 32\" TV or ₹12,000 CN"
        }
      ],
      "limit": { "scope": "none | per_partner | per_partner_product", "qty": 1 },
      "photos": [
        {
          "id": "3fa9c2d1b07e46aa",
          "caption": "Winter offer poster",
          "order": 1,
          "url": "/api/method/sales_connect.portal.scheme_photo?v=1&scheme=SCH-2026-0042&photo=<sha256>",
          "sha256": "<64 hex>",
          "width": 1600,
          "height": 1000
        }
      ]
    }
  ],
  "progress": [
    {
      "card_code": "C00123",
      "scheme_code": "SCH-2026-0042",
      "units": 14,
      "value": 812000,
      "current_slab": 1,
      "next_gap_units": 4,
      "next_gap_value": null,
      "blocks_done": 2,
      "blocks_waiting_choice": 1,
      "earned_amount": 24000,
      "on_hold_amount": 0,
      "adjusted_amount": 0,
      "reward_choice": null,
      "settled": false,
      "updated_at": "2026-12-03T17:59:00Z",
      "lines": [
        { "date": "2026-12-02", "doc": "IN 12345", "units": 4, "effect": "counted", "amount": null }
      ]
    }
  ]
}
```

Field rules (beyond the types):

- `code`: letters, digits, `.`, `_`, `-`, at most 40 (the notice key `scheme:<code>:reward:<n>` must fit 64).
- `kind` needs its figures: `buy_x_get_y` a slab with `block_size` and a `free_qty` **or** a `cn_amount` (a Buy X get Y
  that pays CN only is allowed); `price_support` a slab with `support_per_unit` > 0; `target_slab` a slab with `from_qty`
  or `from_value`. `valid_to` is not before `valid_from`. At most 2000 `items`, 200 schemes, 50 slabs, 30 terms.
- `letter_url`: an `https://` address on `gronext.in` or one of its sub-domains, or a `/path` (not `//...`, no backslash).
  Anything else is refused with the feed (review 09-12, Ruling 550); an older stored value that fails the check is
  answered as `null`.
- `current_slab` is 1-based into `slabs` (0 or null: none). `next_gap_units` for buy X get Y is the units to the next
  block; for the other kinds the gap to the next slab; null when there is none.
- `earned_amount` is the CN earned on billed units before return adjustments; `adjusted_amount` is the CN taken back for
  returns after the period (positive; the partner nets the two); `on_hold_amount` is what Sales Connect holds. A free
  piece is goods, never in `earned_amount`.
- `lines[].doc` is 1-64 characters of text; `units` is whole units, `effect` says the direction; at most 500 lines a row.
- `limit` is `{scope, qty, counts}`; `counts` is `units` or `orders` (optional, default `units` for old feeds): what `qty`
  counts. Sales Connect's engine applies the limit (its `next_gap_units`, blocks and rewards already reflect it), so
  myGroNext shows it as given (`limit.counts` in the API) and **never** applies it to a count again.
- `photos` (06-12, `reports/2026-12-04-scheme-feed-contract-changes.md` change 14): the posters staff attach to a scheme,
  at most 6, in display order; `[]` or absent (an older Sales Connect) means none. **Contract `v` stays 1.** Each is
  `{id, caption, order, url, sha256, width, height}`: `id` the first 16 hex characters of `sha256`; `caption` 1-140 plain
  characters or null; `order` 1-6; `url` a **path** on the Sales Connect server
  (`/api/method/sales_connect.portal.scheme_photo?v=1&scheme=<code>&photo=<sha256>`, never a host or a public link);
  `sha256` of the file's bytes; `width`/`height` whole pixels. The schema is strict inside a photo too (an unknown key or
  a `url` that is not that path rejects the run), and a repeated `sha256` in one scheme rejects it.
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
4. Shrink guard (Ruling 549, below): an empty or halved scheme list, or progress list, is refused (`shrunk`) unless
   `emptyConfirmed` (empty only) or `CATALOGUE_ALLOW_SHRINK=true`.
5. Each scheme's texts (title, terms, free item name, reward text) must be plain (no markup, link, e-mail, phone number,
   or the word NLC; the word "scheme" is fine). A scheme that fails keeps its last good stored copy (Ruling 549; a
   new one is not added), with one `schemes_text_refused` alert a day naming its code.
6. A scheme ended more than 90 days ago is left out. A card code that is not an active firm is left out.
7. One transaction: upsert schemes by code (ids stay), replace slabs and items, upsert progress by (firm, scheme),
   replace ledger lines, delete what the feed no longer lists, write the notices, then the sync state. Progress is kept
   only for schemes that have started (an upcoming scheme is invisible).
8. Data older than 24 hours (no good run) is hidden by the API.
9. **Scheme photos**, after the transaction above has committed (a photo that cannot be had never blocks the schemes):
   - A photo already held under the same `sha256` for that scheme is **never fetched again**; only its caption and order
     are refreshed.
   - A new one is downloaded with `GET <feed host>/api/method/sales_connect.portal.scheme_photo?v=1&scheme=<code>&photo=<sha256>`
     (the worker builds the address from the feed's own host; the `url` in the feed is checked and not followed). The
     request is signed like the feed (the catalogue keys, `X-Catalogue-*` headers over an empty body, redirects are
     errors) and the answer (raw bytes, `application/octet-stream`) is signed over the bytes with the request's key; the
     worker verifies that signature exactly as it does for a letter file (`HttpSchemesSource.photo`), then the bytes'
     SHA-256 against the feed's `sha256`, then re-encodes them as the catalogue photos are (`reencode`: JPEG, PNG or WebP
     by the first bytes, strict decode, no metadata) into a **wide** WebP (1200 px at most) and a **thumbnail** (400 px).
     The original bytes are not kept. At most 5 MB per file and 60 downloads per run (the rest follow in 15 minutes).
   - A photo that is refused (404, bad signature, SHA mismatch, not an image, too large) is skipped, stays absent, is
     retried by the next run, and raises one `scheme_photo_refused` alert a day (scheme codes only). A caption the plain-text
     rule refuses is stored as no caption; the picture stays.
   - A photo the feed no longer lists is deleted (also when it was replaced under a new `sha256`); a scheme that leaves the
     feed takes its photos with it (`ON DELETE CASCADE`).
   - Storage: `catalogue.scheme_photo` (migration `087_scheme_photos.sql`): `scheme_id`, `ord`, `sha256`, `caption`,
     `width`, `height`, `full_webp`, `thumb_webp`, unique `(scheme_id, sha256)`. A row exists only once its bytes are held.
   - In development and test, `FixtureSchemesSource.photo` reads `<fixture dir>/scheme-photos/<sha256>`.

## Shrink guard and `emptyConfirmed` (Ruling 549)

The document may carry `"emptyConfirmed": true` at the top level (optional; leave it out normally).

- A run that would leave **no** schemes where schemes are stored now, or **under half** of them when at least 4 are
  stored, is held back: nothing is written, the last good copy stays on every screen, and `schemes_feed_rejected`
  (reason `shrunk`, detail `before` and `kept`) is raised once a day. The next run tries again.
- Only stored schemes the new list would still keep count as `before` (schemes still inside the 90-day keep window), so ordinary expiry never trips it.
- An **empty** list is applied only when the document says `"emptyConfirmed": true` (Sales Connect really has nothing to
  show). It never lets a shrunken, non-empty list through.
- `CATALOGUE_ALLOW_SHRINK=true` on the worker switches the guard off for every feed, for one deliberate clear-out; set it
  back after.
- **Progress is guarded on its own** (`part: progress` in the alert): `progress: []` or a halved progress list while stored progress exists holds the **whole** run back, so the schemes, every store's progress and its ledger stay as they were. `emptyConfirmed` confirms an empty `schemes` list and an empty `progress` list.
- A scheme refused for its text is **not deleted**: its last good stored copy (and every store's progress, ledger, photos and pop-up marks) stays, and only the update is skipped. One that was never stored is not added.
- A store that first appears in a scheme's progress (activated late) gets the "new scheme" notice only while the scheme started within the last 7 days (`NOTIFY_RECENT_DAYS`); otherwise it is recorded silently, not a burst of pushes.
- Amounts are rounded to 2 decimals before they are stored.

## Notices (in-app and push)

`dealer.notification` kind `scheme`, one per firm and event, once ever (the event key is fixed):

| event       | key                        | when                                                                    |
| ----------- | -------------------------- | ----------------------------------------------------------------------- |
| `new`       | `scheme:<code>:new`        | the first progress row of a live, active scheme for the firm            |
| `reward`    | `scheme:<code>:reward:<n>` | a block done (buy X get Y) or a slab reached; once per milestone number |
| `confirmed` | `scheme:<code>:confirmed`  | `reward_choice` goes from null to set                                   |
| `ending`    | `scheme:<code>:ending`     | 3 days or fewer left (IST), a gap to the next reward, active            |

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
- One pop-up per app open (a module flag on the web and the app); on the app the notification ask comes first and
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

## Photos on the screens (06-12-2026)

- API: every scheme card (`GET /v1/schemes`), the detail (`GET /v1/schemes/:code`) and the pop-up carry `photos`
  (`[{id, caption, w, h}]`, display order; the pop-up carries `photo`, the first one or null). `id` is the photo's own
  id; `w`/`h` are the pixels of the wide copy. An older API sends none, and the apps read a missing list as none.
- `GET /v1/schemes/photos/:id?size=thumb|full` (default `thumb`; `catalogue.price` roles; its own `photos` rate bucket)
  answers the WebP bytes with `cache-control: private, max-age=31536000, immutable` (an id never changes its picture).
  **Scope:** the photo is read through the firm's own scheme progress, so a store gets 404 for the photo of a scheme it
  does not have, and also when the schemes are older than 24 hours. The database enforces the same:
  `catalogue.scheme_photo` has forced row-level security (`scheme_scope`: the session firm has a `dealer.scheme_progress`
  row for the scheme).
- Scheme page (web and app): a large photo at the top, above the title band. Two or more are a swipeable row with dots
  (arrows on a computer); the caption of the photo in view sits under it. A tap opens a full-screen viewer (a dark
  neutral stage, the picture contained): pinch with two fingers, drag a zoomed picture, double tap to zoom in and out,
  swipe sideways to the next one; a computer also has the wheel, arrows and Esc. The box takes the first photo's shape
  (4:5 to 2:1) and the picture is never cropped.
- Schemes list: a 72-76 px thumbnail on the left of the card. Home card: the first photo across the top of the card.
  New-scheme pop-up: the first photo in place of the icon.
- A scheme with no photo renders none of this: no box, no gap, no chevron change; its page and cards are exactly what
  they were.

## Complex-schemes test fixes (07-12-2026)

Found by feeding complex synthetic schemes (slabs, 10+1 with a free item or a credit note, overlaps, 50 slabs,
Hindi and Gujarati text, zero amounts, a store not targeted) through the real sync, API, web and app:

- **Dates in a text are dates.** The phone-number check of step 5 above sets written dates (`01-12-2026`,
  `1/12/26`, `01.12.2026`) aside first, so a term such as "Valid on bills dated 01-12-2026 - 31-12-2026" no longer
  reads as a 16-digit number and no longer drops the whole scheme. A real phone number next to a date is still
  refused. Hindi and Gujarati texts pass as before.
- **A zero amount is no amount.** A slab whose `cn_amount` is `0` reads "a reward" (and a CN-only Buy X get Y
  "Buy 3, earn a reward"), never "₹0 credit note" or "₹0 CN".
- **List order (Active tab, and so the Home card's three).** Schemes with a next reward to chase come first, the
  closest to it first; then the active schemes with nothing left to add (top slab reached, flat support) by the
  nearest end; then paused ones. Before, a scheme at its top slab (bar full) sorted first and could push a scheme
  ending today out of Home.
- **Long ladders on the track.** A scheme with more than 6 slabs draws only the first, the next and the top slab
  on the track (each at least 12% of the track from another); the list under the track still shows every slab
  (`SlabStop.mark`, `SLAB_TRACK_MARKS_MAX` in `packages/shared/src/scheme-detail.ts`).
- **Web pop-up under React StrictMode.** The one pop-up ask of a page load is kept for the store it was asked
  for, so a second mount of the host (StrictMode on the dev server) shows it instead of losing it. Production
  behaviour is unchanged: one ask per open, nothing for another store after a switch.

## Follow-up rulings (07-12-2026)

Decided on the owner's behalf after the complex-schemes test:

- **Product page: biggest reward first.** `GET /v1/schemes/for-item/:code` orders the chips by reward value,
  biggest first: the largest rupee figure the scheme names (special support per unit, or a credit note per block
  or slab; `schemeRewardValue` in `packages/shared/src/schemes.ts`). A free piece with no stated value counts 0.
  Ties go by progress, then code. The page shows two lines (`PRODUCT_SCHEME_LINES`), then "+N more schemes",
  which opens the schemes list (web `#schemes`, app You > Schemes); `productSchemeLines` in
  `packages/shared/src/scheme-ui.ts`.
- **"Scheme ends today" first.** On the day a scheme ends (0 days left, a gap to the next reward), its pop-up
  comes before any milestone. The order is: ends today, milestone, ending soon (1-3 days), new scheme.
- **The achieved cycle of a Buy X get Y.** When a block was just completed (rewards earned, nothing of the next
  block counted yet), the card and the scheme page no longer say "Add 10 more for 1 free". They say
  "1 reward earned. Add 10 more for the next 1 free" when Sales Connect sends a gap to the next block (the scheme
  repeats). They say "1 reward earned" when it sends none, and "Reward settled" once `settled` is true (the period
  is closed: nothing more to chase). The block meter shows the completed block full (10 of 10), not 0 of 10. A
  part-filled block and a cart on top read as before.
