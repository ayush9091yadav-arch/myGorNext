# Affinity feed contract (SC-2 kind `affinity`): "Frequently bought together"

The wire contract for the product page's **Frequently bought together** section (owner 23-11-2026). Sales Connect
computes which items dealers buy together from real SAP invoices once a night; the sync worker pulls the result and
the API picks 2 or 3 products for each product page at read time. The code that enforces it is `AffinityFeed` and
`pickBoughtTogether` in `packages/shared/src/affinity.ts`, the worker's `apps/sync-worker/src/affinity/` and the API's
`apps/api/src/catalogue/bought-together.repo.ts`. When this file and a plan disagree on a wire detail, this file wins.

## 1. Transport

Exactly the catalogue feed's (`docs/catalogue-contract.md`): `GET <AFFINITY_FEED_URL>` =
`https://<Sales Connect>/api/method/sales_connect.portal.affinity_feed?v=1`, internal network only, signed with the
catalogue feed keys (`CATALOGUE_KEYS` on the portal, `partner_portal_feed_keys` on Sales Connect), `X-Catalogue-*`
headers over an empty body, ±300 s, a fresh event id; the answer is signed the same way. No new key: it is one more
read-only feed of the same kind (decision on the owner's behalf, 23-11-2026). A new feed kind rather than a field in
the catalogue feed, because both sides parse the catalogue feed strictly: a new field would break a portal that does
not know it.

The worker pulls every 6 hours and once at start. `AFFINITY_FEED_URL` unset (with `CATALOGUE_SOURCE=http`): off, no
product page shows the section. With `CATALOGUE_SOURCE=fixture` (development and test only):
`<CATALOGUE_FIXTURE_DIR>/affinity.json`. A feed file can also be loaded by hand through the same checks:
`node --env-file=<env> apps/sync-worker/scripts/affinity-load.ts <feed.json>` (after `pnpm build`).

## 2. Body (v1, strict everywhere)

```json
{
  "v": 1,
  "kind": "affinity",
  "generatedAt": "2026-11-23T21:00:00Z",
  "computedAt": "2026-11-23T20:30:00Z",
  "items": [
    { "code": "I0005506", "with": [{ "code": "I0005109", "confidence": 0.553, "lift": 6.31 }] }
  ],
  "groups": [{ "code": "194", "with": [{ "code": "209", "confidence": 0.8312, "lift": 2.93 }] }],
  "groupTop": [{ "code": "209", "items": ["I0005109", "I0005181"] }]
}
```

| Field        | Meaning                                                                                            |
| ------------ | -------------------------------------------------------------------------------------------------- |
| `computedAt` | When the nightly job last computed the pairs; `null` = never (then every array is empty).          |
| `items`      | Per item code, 1-8 partner items, best first. At most 20,000 entries.                              |
| `groups`     | Per item group code (the catalogue feed's `group`), 1-5 partner groups, best first. At most 2,000. |
| `groupTop`   | Per item group code, its 1-10 most bought item codes, best first. At most 2,000.                   |
| `confidence` | n(A and B) / n(A), 0-1, at most 4 decimals.                                                        |
| `lift`       | confidence / (n(B) / N), at most 4 decimals.                                                       |

Codes are 1-64 characters. **Never sent:** a customer, card code, basket or customer count, quantity, price, stock or
any stock-like key. The worker walks the raw JSON for stock-like keys before the schema, and refuses the whole run on
a bad shape, a stock key, a repeated code, a repeated partner or a code paired with itself (`affinity_feed_rejected`
alert, at most once a day; the last good pairs stay). A good run replaces all four tables in one transaction.

## 3. How Sales Connect computes it (for the record; Sales Connect's code is the source)

One read-only SELECT a night on SAP (OINV / INV1, last 12 months): not cancelled, price above 0, inventory items
only, and never internal transfers (BP group 109, `[0-9][0-9]INT%` series, the same GSTIN on both sides) or
Replacement documents (SlpCode 17) — `EXCLUDED_SQL` of Sales Connect's customer marketing documents. A basket is one
customer's invoices within 3 days of the basket's first one (so the same invoice and "the same customer within a few
days" both count); baskets over 30 distinct items are dropped. A pair is kept with at least 3 baskets, at least 3
different customers, lift ≥ 1.5 and confidence ≥ 0.02 (groups: ≥ 0.01), never two items of the same item group.
Only catalogue items and listed groups are sent.

## 4. What the portal shows

`GET /v1/catalogue/products/:id` carries `boughtTogether`: 0 or 2-3 product cards (the same card as every rail, so a
price only for Owner and Purchaser). The pick (`pickBoughtTogether`): the item's own partners first, then the group
fallback (the product group's partner groups in order, each group's most bought items); a candidate must be in the
catalogue now (listed, visible and, with Ruling 340, in stock) with a price, never the product itself, its live
bundle's add-ons or a product of its own item group, at most one per item group unless that is the only way to reach
2; fewer than 2 = none, and the section is hidden. The pairs are the same for every partner.

Web and phone: the product and the suggestions with "+" between the photos; for a role that may order, a tick for each
product with a figure (all ticked at first), **Total price** and one button: "Add all 3 to cart", "Add both to cart",
"Add selected to cart" or "Add to cart", adding one unit of each ticked product. Accounts and Viewer see the products
and names only.
