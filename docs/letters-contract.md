# Letters contract (SC-8): Sales Connect to myGroNext

**Version 1, 23-11-2026** (Ruling 401). Official letters for partners: GroNext scheme letters and the
brands' letters (dealer schemes, price changes, launches, policies). A letter is one or more PDFs or
pictures, sometimes with a short note. Brand consumer offers are a separate thing (the offers
contract) and never come through here.

Sales Connect is the master: one person (the maker) loads a **Partner Letter**, another person (the
checker) approves it and must tick **"OK to show to dealers"** (some brand letters are for the
distributor only). Only approved letters that are not withdrawn are sent. The portal never writes to
Sales Connect except the read counts (section 3).

## 1. The letters feed

- `GET https://<Sales Connect>/api/method/sales_connect.portal.letters_feed?v=1`, internal network
  only, pulled by the sync worker after each offers run (every 30 minutes).
- Request authentication and response signing are **the catalogue feed's** (`X-Catalogue-*`,
  `CATALOGUE_KEYS`, ±300 s, a fresh event id). `"kind": "letters"` binds the document to this
  endpoint. Encoded as the catalogue feed (compact, sorted keys, UTF-8), at most 20 MB.
- A rejected document (signature, shape, a stock key, a 4xx) keeps the old letters and raises
  `letters_feed_rejected` (key paths, never values). A 5xx or a network error just fails the run.

```json
{
  "v": 1,
  "kind": "letters",
  "generatedAt": "2026-11-23T08:30:00Z",
  "letters": [
    {
      "code": "PL-2026-00001",
      "kind": "gronext_scheme",
      "brand": null,
      "category": "IT",
      "title": "Winter dealer scheme 2026",
      "note": "Applies to invoices dated 1 to 31 December.",
      "letterDate": "2026-11-23",
      "validFrom": "2026-12-01",
      "validTill": "2026-12-31",
      "publishedAt": "2026-11-23T08:00:00Z",
      "audience": "firms",
      "firms": ["C0001", "C0002"],
      "files": [
        { "id": "<sha256 hex>", "name": "Winter scheme.pdf", "type": "pdf", "bytes": 182311 }
      ]
    }
  ]
}
```

| Field         | Rule                                                                                                                         |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `code`        | The Partner Letter name, 1-64 `[A-Za-z0-9._-]`; unique in the document.                                                      |
| `kind`        | `gronext_scheme`, `brand_scheme`, `price_change`, `launch`, `policy`, `other`.                                               |
| `brand`       | The catalogue brand code or `null` (a GroNext letter).                                                                       |
| `category`    | `IT`, `CE`, `SDA` or `null`.                                                                                                 |
| `title`       | Plain text 1-140. `note`: plain text 1-1000 or `null`. A letter's own words may say "scheme".                                |
| dates         | `letterDate` ISO date; `validFrom` / `validTill` ISO date or `null`, from ≤ till.                                            |
| `publishedAt` | When the checker approved it (UTC, seconds, `Z`).                                                                            |
| `audience`    | `all` (every myGroNext firm, now and later; `firms` is `[]`) or `firms` (1-10,000 card codes).                               |
| `files`       | 1-5; `id` = SHA-256 of the bytes (64 lower-case hex), `name` plain 1-120, `type` `pdf`, `jpeg`, `png`, `bytes` 1-20,971,520. |

Sales Connect resolves every filtered audience (brand dealers: firms with net sales of the brand in
the last N months; territory; category; a hand-picked list) to card codes of firms with an active
myGroNext user, at feed time. A letter whose audience resolves to no firm is not sent.

**What is sent:** approved (submitted), not withdrawn, "OK to show to dealers" ticked, and either
no `validTill` or a `validTill` within the last 365 days (an expired letter stays readable for 12
months under "Older"). **Never:** who made or approved it, review notes, the withdrawal reason, the
audience rule itself, any amount Sales Connect holds, or a firm outside the letter's audience.

The portal keeps a letter only for the listed firms (`all`: every active firm); a letter the feed no
longer lists (withdrawn, over its 12 months) is deleted with its files at once.

## Shrink guard and `emptyConfirmed` (Ruling 549)

The document may carry `"emptyConfirmed": true` at the top level (optional; leave it out normally).

- A run that would leave **no** letters where letters are stored now, or **under half** of them when at least 4 are
  stored, is held back: nothing is written, the last good copy stays on every screen, and `letters_feed_rejected`
  (reason `shrunk`, detail `before` and `kept`) is raised once a day. The next run tries again.
- Only stored letters the new list would still keep count as `before` (letters of the last 360 days), so ordinary expiry never trips it.
- An **empty** list is applied only when the document says `"emptyConfirmed": true` (Sales Connect really has nothing to
  show). It never lets a shrunken, non-empty list through.
- `CATALOGUE_ALLOW_SHRINK=true` on the worker switches the guard off for every feed, for one deliberate clear-out; set it
  back after.
- A letter refused for its text is **not deleted**: its last good stored copy (and its files and read marks) stays, and only the update is skipped. One that was never stored is not added.
- Letter files: a file refused for its hash, size or type waits before it is asked again (`tries`, `next_try_at`: 30 minutes doubled each time, at most 24 hours; migration 101), so refused files no longer block every other file. `letter_file_refused` is still raised.

## 2. A letter file

- `GET https://<Sales Connect>/api/method/sales_connect.portal.letter_file?v=1&letter=<code>&file=<id>`,
  signed exactly as the feed request (`X-Catalogue-*`, catalogue keys, empty body).
- `200`: the raw bytes, `Content-Type: application/octet-stream`, signed over the exact bytes with
  `X-Catalogue-*` response headers. `404` (empty) when the letter is not one the feed would send or
  has no such file; `401` (empty) for any authentication failure.
- The worker fetches a file only when the feed names an id it does not hold, refuses anything over
  20 MB, checks the SHA-256 against the id, the size against `bytes`, and the first bytes against
  `type` (`%PDF-`, `FF D8 FF`, `89 50 4E 47 0D 0A 1A 0A`). A refused file keeps the letter hidden
  (a letter is shown only with all its files) and raises `letter_file_refused` (codes only).

## 3. Read counts (portal to Sales Connect)

- `POST https://<Sales Connect>/api/method/sales_connect.portal.letter_reads`, its OWN keys
  (`LETTER_READS_KEYS` on the portal, `partner_portal_letter_reads_keys` in Sales Connect's
  site_config; never equal to any other key), `X-Portal-*` headers signed over the exact body.
- Body `{"v": 1, "asOf": "<UTC Z>", "letters": [{"code", "opened", "downloaded"}]}`, 0-2,000
  letters, counts whole numbers 0-1,000,000: the number of **distinct firms** that opened / downloaded
  the letter (usage events `letter_view`, `letter_download`, Ruling 398).
- Sales Connect sets the letter's "Firms opened", "Firms downloaded" and "Counts as of" (unknown
  codes ignored; nothing else is written) and answers `200 {"updated": N}` signed for the request's
  event id; a body it refuses is a signed empty `400`.
- Sent by the worker every 30 minutes, after the letters run.
