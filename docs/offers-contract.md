# Offers contract (SC-2 offers): Xcelerate (Sales Connect) to the partner portal

This is the wire contract for the brand offers and bundles feed that Sales Connect serves and the portal's sync worker
pulls. When this file and a plan disagree on a wire detail, this file wins. The code that enforces it is `OffersFeed`,
`plainTextProblem` and `stockKeysIn` in `packages/shared/src/offers.ts` and `catalogue.ts`. Decisions 116-126
(`docs/decisions.md`) are the rules behind it; the Sales Connect side is planned in the companion plan
`plans/2026-11-22-sc2-offers-bundles-feed.md`.

Sales Connect stays the master of offers and bundles. The portal never writes to Sales Connect or SAP. Until SC-2 has
this endpoint, the worker reads the same document from `offers.json` in the catalogue fixture directory (development
and test only).

## Transport and signing

- `GET https://<Sales Connect address>/api/method/<SC-2 offers endpoint>?v=1`, on the internal network only, pulled by
  the sync worker right after each catalogue run (every 30 minutes). Never published through Cloudflare.
- One JSON document, at most 20 MB, encoded exactly as the catalogue feed
  (`json.dumps(feed, separators=(",", ":"), sort_keys=True, ensure_ascii=False)`).
- Request authentication and response signing are **the catalogue feed's** (`docs/catalogue-contract.md`): the same
  `X-Catalogue-*` headers, HMAC-SHA256 scheme, ±300 s window and keys (`CATALOGUE_KEYS`). The body's
  `"kind": "offers"` binds the document to this endpoint, so a catalogue document can never pass as offers (and the
  catalogue schema refuses `kind`).
- A rejected run (bad signature, bad shape, stock key, a 4xx answer) keeps the old offers and bundles and raises an
  `offers_feed_rejected` alert (key paths, never values). A 5xx answer or a network error just fails that run.

## The document (v1)

All objects are strict: an unknown field anywhere makes the whole document invalid.

```json
{
  "v": 1,
  "kind": "offers",
  "generatedAt": "2026-11-22T08:30:00Z",
  "offers": [
    {
      "code": "BO-2026-00012",
      "brand": "BRAND-1",
      "category": "IT",
      "title": "Festive card cashback on laptops",
      "offerType": "card_cashback",
      "audience": "customers",
      "status": "Live",
      "validFrom": "2026-11-01",
      "validTo": "2026-11-30",
      "partnerNote": "Share with customers buying on credit cards.",
      "lines": [
        {
          "appliesTo": "group",
          "items": [],
          "group": "LAPTOP",
          "upiCashback": null,
          "upiNote": null,
          "cardCashback": 2000,
          "cardCashbackPct": null,
          "cardLabel": "Credit cards",
          "emiType": "no_cost",
          "emiTenures": "3, 6, 9",
          "banks": "Bank One, Bank Two",
          "minBill": 40000,
          "slabCashback": null,
          "maxAmount": null,
          "benefitText": null,
          "lineFrom": null,
          "lineTo": null,
          "showToCustomers": true,
          "showToPartners": true
        }
      ]
    }
  ],
  "bundles": [
    {
      "code": "SB-00012",
      "mainItem": "ITEM-0001",
      "validFrom": "2026-11-01",
      "validTo": null,
      "showToPartners": true,
      "addOns": [{ "item": "BAG-01", "name": "Laptop backpack 15.6", "units": 1, "category": "IT" }]
    }
  ]
}
```

### Offers

Sales Connect sends a Brand Offer only when **all** of these hold: it is submitted (approved by the category head,
so the PDF review and the suspicious-text checks were done), its status is Live or Scheduled (never Draft, Expired or
Cancelled; an amended offer's withdrawn original is Cancelled) and it is not over. There is **no "Show to partners"
tick on a brand offer** (Ruling 337, owner 23-11-2026): brand offers are the brands' own consumer and cashback offers,
and once approved in Sales Connect they are always shown to partners.

| Field                   | Source in Sales Connect   | Rule                                                                                |
| ----------------------- | ------------------------- | ----------------------------------------------------------------------------------- |
| `code`                  | Brand Offer name          | 1-64 characters; the portal keeps the same offer id across runs by it.              |
| `brand`                 | Brand Offer `brand`       | The catalogue brand code. An offer of a brand not in the catalogue is not shown.    |
| `category`              | Brand Offer `category`    | `IT`, `CE` or `SDA`.                                                                |
| `title`                 | `title`                   | Plain text, 1-140.                                                                  |
| `offerType`             | `offer_type`              | `card_cashback` (Bank / card cashback), `upi_cashback`, `emi`, `exchange`, `other`. |
| `audience`              | new `partner_audience`    | `customers` (default: a consumer offer) or `partners` (a dealer offer).             |
| `status`                | `status`                  | `Live` or `Scheduled`.                                                              |
| `showToPartners`        | none (retired)            | Not sent (Ruling 337). An older v1 feed may still carry it: accepted and ignored.   |
| `validFrom` / `validTo` | `valid_from` / `valid_to` | ISO dates, from ≤ to; live through the whole end date (IST).                        |
| `partnerNote`           | new `partner_note`        | Plain text ≤ 300 or `null`, written by the category head.                           |
| `lines[]`               | Brand Offer Line rows     | 1-100 (Ruling 337: every benefit line, HP sends 42). "Rule text" rows never sent.   |

Each line:

| Field                                                                 | Source                                   | Rule                                                                                                                                                                                                                                                                                                                                               |
| --------------------------------------------------------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `appliesTo`                                                           | `applies_to`                             | `items`, `group` or `brand` ("All items of brand").                                                                                                                                                                                                                                                                                                |
| `items`                                                               | Item rows resolved by Sales Connect      | Item codes the line covers (model match of `printed_code`, hand-picked items, a `series` filter resolved to items). Non-empty only for `items`; at most 2,000.                                                                                                                                                                                     |
| `group`                                                               | `item_group`                             | The item group code; set only for `group` (a group line with a `series` is sent as `items`).                                                                                                                                                                                                                                                       |
| `upiCashback`, `cardCashback`, `minBill`, `slabCashback`, `maxAmount` | the currency fields                      | Whole rupees ≥ 0 or `null`.                                                                                                                                                                                                                                                                                                                        |
| `cardCashbackPct`                                                     | `card_cashback_pct`                      | 0-100 or `null`.                                                                                                                                                                                                                                                                                                                                   |
| `dbdPct` (optional)                                                   | `dbd_pct` (finance lines)                | 0-100 or `null`/absent. The store's own cost of an EMI line, shown to the store as "Your cost: x%". Sales Connect sends it only while its "Send DBD (Your cost)" switch is on; the brand's MBD is never sent. Store-only: the customer explainer and share card never show it. Migration 094.                                                      |
| `cardLabel`, `upiNote`, `emiTenures`, `banks`, `benefitText`          | the text fields                          | Plain text (≤ 80 / 140 / 60 / 300 / 300) or `null`.                                                                                                                                                                                                                                                                                                |
| `emiType`                                                             | `emi_type`                               | `no_cost`, `low_cost` or `null` ("Not available" is sent as `null`).                                                                                                                                                                                                                                                                               |
| `lineFrom` / `lineTo`                                                 | `line_from` / `line_to`                  | Both or neither; inside the offer's dates.                                                                                                                                                                                                                                                                                                         |
| `showToCustomers` / `showToPartners`                                  | `show_to_customers` / `show_to_partners` | Owner 28-11-2026: the line's two ticks, both on by default; `true`, `false` or absent (= `true`). `showToPartners: false` lines are dropped by the portal; `showToCustomers: false` lines are shown to the partner only, never in the customer explainer or share card.                                                                            |
| `onlyStores`                                                          | the line's store list (Sales Connect)    | Optional (the version stays 1, Ruling 532). An array of 1-5,000 store card codes (the SAP business-partner code the store has in myGroNext, 1-32 characters of letters, digits, `.`, `_`, `-`) or `null` / absent = every store. Duplicates are fine (the portal drops them). An empty array, a bad code or more than 5,000 rejects the whole run. |

A line must carry at least one benefit (a cashback, a percentage, an EMI type or a benefit text).

#### Lines for selected stores (`onlyStores`)

A line with `onlyStores` is shown only to the stores whose card code is in the list. Every other store behaves as if
the line did not exist: an offer with no line left for a store is not listed for it, is not counted in its badges,
brand and category counts, Home rail, hero (including the "N offers live from M brands" banner count) or product filters, is not announced to it by a notification, and its page
is "not found". A line without `onlyStores` (or `null`) is for every store, exactly as before. The portal only compares
the codes; it does not check that a code belongs to a known store (a code that matches no store simply shows the line
to nobody).

```json
{
  "appliesTo": "brand",
  "items": [],
  "group": null,
  "benefitText": "Extra 1% for selected stores",
  "cardCashback": null,
  "emiType": null,
  "onlyStores": ["C00138", "C00201"],
  "...": "the other line fields"
}
```

What the app gets: the line, with `selectedOnly: true` when it is for selected stores (shown as "For selected stores").
**No client ever receives the list or any other store's code.** The list is stored in `catalogue.offer_line_store`
(only the sync worker reads and writes it; the API asks `catalogue.store_line_ids()`, which answers for the store of
the request only).

**Compatibility and order of release.** The schema is strict, so a feed carrying `onlyStores` is rejected as a bad shape
by a portal that does not know the field. **Deploy myGroNext (this change, migration 084) before Sales Connect starts
sending `onlyStores`.** A feed without the field works the same before and after.

### Bundles

Sales Connect sends a Sales Bundle only when it is **active**, its new **Show to partners** tick is set and it is not
over (`valid_to` empty or today or later).

| Field            | Source                   | Rule                                                                                                                        |
| ---------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `code`           | Sales Bundle name        | 1-64.                                                                                                                       |
| `mainItem`       | `main_item`              | Item code; a bundle whose main item is not in the catalogue is not shown.                                                   |
| `validFrom`      | `valid_from`             | ISO date.                                                                                                                   |
| `validTo`        | `valid_to`               | ISO date or `null` (open-ended).                                                                                            |
| `showToPartners` | new `show_to_partners`   | Only `true` bundles are kept.                                                                                               |
| `addOns[]`       | Sales Bundle Add-on rows | 1-5: `item` (code), `name` (item name, plain text ≤ 200), `units` (1-20, the row's quantity), `category` (optional, below). |

Each add-on's `category` (added in v1 by Ruling 279, optional: the version stays 1) is `IT`, `CE`, `SDA` or `OTHER`,
worked out by Sales Connect exactly as its order intake (SC-7) checks every order line, add-ons included
(`basket.category.item_categories`: the item group's own category, else the brand's; IT Peripherals counts as IT and
Cooler as CE; `OTHER` when there is none). It is sent for every add-on, from any item group, listed or not. The portal
stores it (`catalogue.bundle_add_on.category`) and shows a bundle only when its main item is a shown product and every
add-on is `IT`, `CE` or `SDA`; any other bundle is treated as if it did not exist (the main item shows on its own). An
add-on without the field (an older feed) counts only when it is itself a shown catalogue product (Ruling 278's rule).
Because every feed object is strict, the portal must understand the field (Ruling 279) before Sales Connect sends it.

The bundle price partners see is the main item's partner NLC (Sales Connect rule #429), from the catalogue feed, and
only Owner and Purchaser logins see it. **No add-on price is sent.**

## Plain text (decision 118)

Every text field must be plain text. The portal drops an offer or bundle (the rest of the run goes on, with one
`offers_text_refused` alert a day carrying codes only) when a text holds markup (`<` or `>`), a link, an e-mail
address, a phone-like number, or stock, delivery, ordering, scheme or promise wording (`plainTextProblem`). It also
removes control characters and collapses white space. Sales Connect should not send such text at all.

**Brand offer text may say "scheme" (Ruling 337).** The "no schemes" rule is about GroNext's own dealer schemes
(Scheme Master, not designed yet), not about the brands' offers. So an offer's `title` and its lines' `upiNote`,
`cardLabel`, `emiTenures`, `banks` and `benefitText` (the brand's own text) may carry "scheme" or "schemes", for example
"Dealer Scheme - Midea …"; every other check above still applies to them. GroNext's own texts keep the full rule: the
`partnerNote` (written by the category head) and bundle add-on names.

**Brand offer text may carry the brand's own promise words (Ruling 338).** In the same brand texts, the promise words
of decision 120 ("guarantee", "assured", "coming soon", "launching soon", "stay tuned") are allowed too, for example
"Assured Buyback up to 45% on your next ASUS purchase": the offer is shown as the brand wrote it, under
"<Brand>'s offer. <Brand>'s terms and dates apply.", and is the brand's promise, not GroNext's. Markup, links, e-mail,
phone numbers and the stock, delivery and ordering words are still refused there, and GroNext's own texts (the
`partnerNote`, add-on names) still refuse the promise words.

## Shrink guard and `emptyConfirmed` (Ruling 549)

The document may carry `"emptyConfirmed": true` at the top level (optional; leave it out normally).

- A run that would leave **no** offers and bundles where offers and bundles are stored now, or **under half** of them when at least 4 are
  stored, is held back: nothing is written, the last good copy stays on every screen, and `offers_feed_rejected`
  (reason `shrunk`, detail `before` and `kept`) is raised once a day. The next run tries again.
- Only stored offers and bundles the new list would still keep count as `before` (an offer or bundle whose end date is today or later), so ordinary expiry never trips it.
- An **empty** list is applied only when the document says `"emptyConfirmed": true` (Sales Connect really has nothing to
  show). It never lets a shrunken, non-empty list through.
- `CATALOGUE_ALLOW_SHRINK=true` on the worker switches the guard off for every feed, for one deliberate clear-out; set it
  back after.
- A offer or bundle refused for its text is **not deleted**: its last good stored copy (and its lines and add-ons) stays, and only the update is skipped. One that was never stored is not added.

## Never sent

The feed must never carry any of these, under any key name:

- stock, quantity, warehouse, on-hand, open-box or availability of any kind (the add-on count is `units`); "bundles
  ready" is stock and is never sent;
- any price other than what this contract lists: no add-on price, NLC, cost, MOP or MRP;
- the brand's PDF or a link to it, `rule_text`, `printed_code`, PDF pages, extraction or check flags, the review note
  or the withdrawal reason;
- GroNext's own dealer schemes (Scheme Master) of any kind; a brand offer whose own text says "scheme" is a brand
  offer, not a GroNext scheme, and is sent (Ruling 337);
- any person's name, mobile or e-mail (no "approved by").

A raw JSON key anywhere in the document that matches `/qty|quantity|stock|warehouse|on_?hand|open_?box|available/i`
rejects the whole run before the schema is checked.

## How the portal shows it

- An offer shows only while today (IST) is within its dates, and a line only within its own dates when it has them;
  scheduled, expired and withdrawn offers never show (decision 119).
- A line covers catalogue products of the offer's brand only: the listed item codes, every item of the group, or
  every item of the brand, worked out when read (decision 121).
- When the last good offers run is more than 24 hours old, no offer and no bundle is shown anywhere (decision 123).
- A bundle with an add-on that is not `IT`, `CE` or `SDA` is never shown (Rulings 279 and 280, above).
- A line limited to selected stores (`onlyStores`) is shown only to those stores (above).
- Every offer carries "<Brand>'s offer. <Brand>'s terms and dates apply." and no GroNext promise (decision 120).
