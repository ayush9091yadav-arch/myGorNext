# Catalogue contract (SC-2): Xcelerate (Sales Connect) to the partner portal

This is the wire contract for the catalogue feed that Sales Connect serves and the portal's sync worker pulls. When this
file and a plan disagree on a wire detail, this file wins. The code that enforces it is `CatalogueFeed` and
`stockKeysIn` in `packages/shared/src/catalogue.ts`. Decisions 101-113 (`docs/decisions.md`) are the rules behind it.

Sales Connect stays the master of what is listed. The portal never writes to Sales Connect or SAP. SC-2 itself (the
Sales Connect side) is a separate companion plan; until it exists the worker reads the same document from a fixture
directory.

## Transport

- `GET https://<Sales Connect address>/api/method/<SC-2 endpoint>?v=1`, pulled by the
  sync worker every 30 minutes. https only outside development and test; every request is signed (below). The worker is the only
  caller, and it reaches Sales Connect from the host's worker network (on the R440, at Sales Connect's https address).
- The response is one JSON document (`Content-Type: application/json`), at most 20 MB. If Sales Connect later pages
  it, each page is a full v1 document with the same `generatedAt`, and the worker applies a run only when every page
  arrived and verified. A run is all or nothing: a bad page means the old catalogue is kept.
- Sales Connect encodes the body as `json.dumps(feed, separators=(",", ":"), sort_keys=True, ensure_ascii=False)`.
  The worker verifies the exact bytes it received; it does not re-encode them.

## Request authentication

SC-2 must authenticate every request before the endpoint is enabled: it serves the feed only to the portal's sync
worker. The worker already signs its GET with the same scheme and keys as the response (below), over an **empty
body**: `X-Catalogue-Key-Id`, `X-Catalogue-Timestamp`, `X-Catalogue-Event-Id` (a new UUID per request) and
`X-Catalogue-Signature` = base64 HMAC-SHA256 over `keyId + "\n" + timestamp + "\n" + eventId + "\n"`. SC-2 checks the
key id, the ±300 s window and the signature in constant time and answers 401 otherwise (it may also remember event ids
for 300 s to refuse a replay). An API key instead of the signature is acceptable only if SC-2 cannot verify HMAC; it
then lives in the same secret store and is never logged.

## Signing

The response is signed with the provisioning HMAC scheme (`docs/provisioning-contract.md`, `signature.ts`), with its
own key (never the provisioning key).

| Header                  | Value                                                                                                                                                                  |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `X-Catalogue-Key-Id`    | The id of the key used, for example `k1`.                                                                                                                              |
| `X-Catalogue-Timestamp` | Unix seconds as a decimal string. It must be within ±300 s of the worker.                                                                                              |
| `X-Catalogue-Event-Id`  | A UUID (v4). Planned: the request's own `X-Catalogue-Event-Id`, echoed (the worker checks it when `FEED_REQUIRE_EVENT_ECHO` is on; until then a new UUID is accepted). |
| `X-Catalogue-Signature` | base64 of HMAC-SHA256 over the signing string below.                                                                                                                   |

Signing string: `keyId + "\n" + timestamp + "\n" + eventId + "\n" + rawBody` (the body bytes as sent).

- The key is at least 32 random bytes, kept as base64. `CATALOGUE_KEYS` on portal-core is `keyId:base64[,keyId:base64]`;
  two keys are allowed during a rotation.
- Comparison is constant-time. An unknown key id, a stale timestamp or a wrong signature rejects the run.
- The key and the signature are never logged or put in an error message, on either side.
- The provisioning golden vector applies unchanged to the signing function; only the header names differ.

## The document (v1)

All objects are strict: an unknown field anywhere makes the whole document invalid.

```json
{
  "v": 1,
  "generatedAt": "2026-11-22T08:30:00Z",
  "photoHost": "photos.example.test",
  "brands": [{ "code": "BRAND-1", "name": "Brand One", "listed": true }],
  "groups": [{ "code": "LAPTOP", "name": "Laptops", "listed": true, "category": "IT" }],
  "items": [
    {
      "code": "ITEM-0001",
      "name": "Laptop i5 16GB 512GB",
      "model": "LX-15",
      "partNo": "P-0001",
      "warranty": "1 year",
      "brand": "BRAND-1",
      "group": "LAPTOP",
      "displayStatus": "Enabled",
      "createdOn": "2026-11-01",
      "nlc": 52000,
      "nlcFrom": "2026-11-01",
      "photos": ["https://photos.example.test/item-0001/1.jpg"],
      "category": "IT"
    }
  ]
}
```

| Field                    | Source in Sales Connect                                    | Rule                                                             |
| ------------------------ | ---------------------------------------------------------- | ---------------------------------------------------------------- |
| `v`                      |                                                            | Always `1`.                                                      |
| `generatedAt`            |                                                            | ISO 8601 UTC time the document was built.                        |
| `photoHost`              | configuration                                              | The only host photo URLs may use.                                |
| `brands[].code` / `name` | Brand                                                      | 1-64 / 1-200 characters.                                         |
| `brands[].listed`        | Brand `custom_brand_is_listed`                             | Only listed brands are shown.                                    |
| `groups[].listed`        | Item Group `custom_is_listed`                              | Only listed groups are shown.                                    |
| `groups[].category`      | Item Group `custom_brand_category`                         | `IT`, `CE` or `SDA`; anything else (or `null`): not shown (280). |
| `items[].model`          | Item `custom_model_no`                                     | Text or `null`.                                                  |
| `items[].partNo`         | Item `custom_part_number`                                  | Text or `null`.                                                  |
| `items[].warranty`       | Item `custom_warranty`                                     | Text or `null`.                                                  |
| `items[].displayStatus`  | Item `custom_display_status`                               | Only `Enabled` items are shown.                                  |
| `items[].createdOn`      | Item creation date                                         | ISO date; drives "New launches" (60 days).                       |
| `items[].nlc`            | the effective `partner_nlc` (`basket/nlc.py`, NLC History) | Whole rupees, GST-inclusive, ≥ 0. `0` = price on request.        |
| `items[].nlcFrom`        | NLC History effective date                                 | ISO date or `null`.                                              |
| `items[].photos`         | Item images                                                | At most 6 `https` URLs on `photoHost`.                           |
| `items[].category`       | `basket.category.item_categories` (281)                    | Optional: `IT`, `CE`, `SDA` or `OTHER`; wins over the group's.   |

- `partner_nlc` is GST-inclusive in SAP (owner 21-11-2026, decision 114). The portal shows it as one indicative
  figure to the Owner and Purchaser logins only, with no limit on how many prices they see (decision 114 removed the
  plan-6 price budget); it records which prices a firm was shown (`dealer.price_view`) for audit only.
- Brand product photos may be used (owner 21-11-2026, decision 114); brand logos are not sent or shown.
- Sales Connect sends every Enabled item of a listed group and a listed brand **whether or not it is in stock**
  (decision 104). It may also send unlisted brands and groups; the portal shows only what is listed.
- Ruling 280 (owner 22-11-2026): the portal stores, and so shows, only items whose category is `IT`, `CE` or `SDA`.
  Any other item is not stored at all (one already stored is deleted like an item gone from the feed, and an emptied
  group with it), so on every partner surface it is exactly an item that never existed.
- Ruling 281: `items[].category` (optional, added in v1; the version stays 1) is the item's own category, worked out
  by Sales Connect exactly as its order intake (SC-7 `item_no_category`) judges an order line: the item group's own
  category, else the item's brand's (IT Peripherals counts as IT, Cooler as CE), `OTHER` when there is none. When it
  is present the portal stores it (`catalogue.item.category`) and judges, files and tiles the item by it, so a group
  whose items span categories shows under each; an older feed without it falls back to `groups[].category`. Every
  feed object is strict, so the portal must be at Ruling 281 before Sales Connect sends the field.
- An item missing from a good feed is deleted on the portal, with its photos, on that run. A feed that would keep no
  item at all, or fewer than half of the last good run's items when that run had 20 or more, is rejected instead
  (reason `shrunk`, old catalogue kept, alert) unless the worker runs with `CATALOGUE_ALLOW_SHRINK=true` for a
  deliberate clear-out. The same guard now covers the offers, letters, announcements, team and schemes feeds
  (Ruling 549, `apps/sync-worker/src/feed-guard.ts`; see each contract).
- Sales Connect unreachable: the run fails (the job watch counts it), and `catalogue_stale` is raised once the last good
  run is over 6 hours old (Ruling 549; prices are withheld from stores at 24 hours).
- `photoHost` must be one of the worker's `CATALOGUE_PHOTO_HOSTS` (fixture feeds: `local`), else the run is rejected
  (reason `photo_host`).
- Photos: JPEG, PNG or WebP, at most 10 MB each. The portal fetches them from `photoHost` only, re-encodes them and
  serves them itself behind login; browsers never load Sales Connect URLs. A photo that is refused (wrong host, not an
  image, not found, any 4xx) is skipped; one whose fetch fails for a transient reason (a timeout, a 5xx, the network)
  keeps the copy the portal already has.

## HP product content (feed v1.1, additive)

An item may carry an optional `hp` object: what HP says about the product. It is **absent** when there is none. The
version stays `1`; the worker accepts the field, and an older worker (every object is strict) must be upgraded before
Sales Connect sends it. Code: `HpContent`, `parseHp`, `restrictHpHosts` in `packages/shared/src/hp-content.ts`.

| Field           | Rule                                                                                                                                                           |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hp.sku`        | string, at most 20 characters                                                                                                                                  |
| `hp.name`       | string, at most 200                                                                                                                                            |
| `hp.overview`   | string, at most 1000                                                                                                                                           |
| `hp.ksps`       | array of at most 8 of `{ headline` (at most 80), `description` (optional, at most 240) `}`                                                                     |
| `hp.keySpecs`   | array of at most 10 of `{ name, value }` (value at most 140)                                                                                                   |
| `hp.specs`      | array of at most 12 groups of `{ group, items }`, `items` at most 40 of `{ name, value }`                                                                      |
| `hp.facets`     | object, each optional: `processor` (string), `ramGb` (int), `storage` (string), `storageGb` (int), `screenInches` (number), `graphics` (string), `os` (string) |
| `hp.inTheBox`   | string, at most 400                                                                                                                                            |
| `hp.warranty`   | string, HP's own wording. Stored, **never shown as GroNext's warranty**                                                                                        |
| `hp.image`      | `https` URL                                                                                                                                                    |
| `hp.gallery`    | array of at most 8 of `{ url` (`https`), `view` (string) `}`                                                                                                   |
| `hp.documents`  | array of at most 3 of `{ type, title, url` (`https`, a PDF) `}`                                                                                                |
| `hp.videos`     | array of at most 3 of `{ category, url` (`https`) `}`                                                                                                          |
| `hp.companions` | array of `{ itemCode, recommended` (boolean) `}`; our own catalogue item codes only                                                                            |
| `hp.syncedOn`   | date, `yyyy-mm-dd`                                                                                                                                             |

Rules:

- `hp` and everything inside it is strict. An invalid `hp` object (an unknown key, a value too long, a link that is not
  `https`) drops **only that item's HP content**, never the item and never the run. The worker logs one line per run
  with the count and the key paths (never values), `catalogue hp content dropped`; no alert is raised.
- An `hp` object that is valid but would be refused by the database (more than 48 KB of JSON, or a NUL character in any text) is
  dropped the same way, item by item, with a warning that names the item code in the `item` field (`catalogue hp content dropped for an item`,
  reason `too_big` or `nul`). Lone surrogate characters in text are stripped. The run and every other item are not affected.
- Links stay on HP's hosts. The worker keeps a picture, document or video link only when its host is in
  `HP_CONTENT_HOSTS` (default `product-images.www8-hp.com`, `ssl-product-images.www8-hp.com`, `hp.widen.net`, `h20195.www2.hp.com`;
  `docs/reference/configuration.md`). A link on any other host is dropped; a list left empty is left out. The portal
  never fetches or re-encodes HP's files: browsers and the app load them from HP.
- The worker stores the object (`catalogue.item.hp`, migration 089) and replaces it on every run: an item whose feed
  entry has no `hp` loses the stored one. The API returns it on the product detail route only (`GET
/v1/catalogue/products/:id`, field `hp`), never in lists. It leaves out `hp.warranty` and `hp.facets`, merges `image`
  and `gallery` into one `pictures` list, and turns `companions` into our own product cards (recommended first, at most
  6, only items in the catalogue now, never the item itself, priced as every card).
- A key selling point needs a headline; its `description` is optional (HP's text can be empty), so one empty field never
  drops the item's HP content.
- A unit row follows its number in HP's table ("Processor maximum frequency" = `4.7`, then "Processor maximum frequency uom" =
  `GHz`). `parseHp` and the API read (`readHp`) fold a row named `<name> uom` (or `<name> uom 01`) into the row with the
  same name (`4.7 GHz`) and drop the unit row, so Sales Connect may send them raw; rows already stored are fixed on read.
- `hp.facets` only fill a computer's key specs the item-name reader could not read (`fillComputerSpecs`); a value the
  name gave is never overridden.
- HP content is shown beside GroNext's own price, stock, warranty and name, never instead of them.
- **Never in `hp`:** a price, stock or PLC, under any key name. The stock-key scan of the whole document applies to `hp`
  keys too.

## Never sent

The feed must never carry any of these, under any key name:

- stock, quantity, warehouse, on-hand, open-box or availability of any kind;
- cost, purchase price, supplier, MOP or any price other than the partner NLC;
- schemes, offers or bundles (offers and bundles have their own contract, `docs/offers-contract.md`);
- any person's name, mobile or e-mail.

A raw JSON key anywhere in the document (the `hp` object included) that matches `/qty|quantity|stock|warehouse|on_?hand|open_?box|available/i`
rejects the whole run before the schema is checked. A rejected run (bad signature, bad shape, stock key, a 4xx answer) keeps the old
catalogue and raises a `catalogue_feed_rejected` alert; the alert carries the key path, never the values. A 5xx answer
or a network error just fails that run (no alert); the next run tries again.
