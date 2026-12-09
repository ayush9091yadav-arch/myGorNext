# myGroNext brand login: review of every screen, before and after

Date: 09-12-2026. Branch `fix/brand-login-redesign`, rebased onto `origin/main` (`7ff3a8f2`) with no conflicts.
Nothing was merged, deployed, built as an app update or run against a live server.

- `index.html`: the gallery. Before on the left, after on the right, 80 pictures.
- `before/`, `after/`: one picture per screen and state, the same names in both.
- `compare/`: one side-by-side picture per screen (JPEG). The caption says "same picture" when nothing changed.
- `capture/`: the scripts that set up the local copy and took the pictures.

The owner's direction of 09-12-2026 was kept: **the brand app is the store app** (the store's Home, Shop and tab bar
with Home, Shop, You; only the login's brands; a short You page with Log out; no range summary card, no brand
switch). This review did not redesign anything. It fixed what a brand person could still see or reach that belongs to a
store, and the places that looked unfinished.

## The short version

| #   | Problem                                                                                                                                                                                                | Fix                                                                                             |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| 1   | **"Explain to customer" was open to a brand login** (offer page and product page). It is a store's selling tool: "Your selling price", "Show my price", "Add my shop name", "What your customer sees". | Not drawn in a brand login. The brand shell also drops the route, with "Bought before".         |
| 2   | **A login with no brand yet got a blank grey Home**, three shortcuts that led nowhere, a Shop that said "The catalogue is being set up", and a You page that read "for : the products".                | Home and Shop say "No brand is open for this login yet" and whom to ask. You says the same.     |
| 3   | **Search went blank while typing.** A brand login has no history and no trending words, so nothing was suggested.                                                                                      | It completes from the login's own brands and product types ("laptops", "brivex laptops").       |
| 4   | **The Home banner had an empty band at its foot.** A store's cards sit there; a brand login has none. The loading skeleton also drew three card placeholders that never arrived.                       | The banner is 96 pt shorter in a brand login and the skeleton matches it.                       |
| 5   | **Store words on brand screens:** "Offers for your customer (1)", "For your customers".                                                                                                                | "Customer offers (1)", "For customers" in a brand login.                                        |
| 6   | **You:** small brand tiles that cut a long name ("ELMS…" on the web build, shrunk type on a phone) and told a screen reader "Brivex, 1 product" (a made-up count).                                     | Brands are rows: the name, "Visit the store", a chevron. The label is "Visit the Brivex store". |

## Leaks: what a brand login must never see or reach

All of these are **server-safe**: no store, account, order, cart, scheme or per-store price data reached the app in
any run. The findings are about what the screens offered.

| Finding                                                                                                                                                | Where                                           | Was data shown?                                                      | Status                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Explain to customer" (a store's selling tool with the store's price and shop name)                                                                    | Offer page; product page, under the offers      | No. The store name was empty and no price was sent.                  | **Fixed** (hidden, and the route is dropped)                                                                                                                                                                                                                                             |
| "Offers for your customer", "For your customers" (store words)                                                                                         | Product page; offer cards and offer page        | No                                                                   | **Fixed**                                                                                                                                                                                                                                                                                |
| "₹2,500 cashback **to your customer** on card payment"                                                                                                 | The offer tile on the product page              | No                                                                   | **Not fixed.** The words are built in the shared package that the web also uses. Changing them there changes the store's screens. Needs an owner decision.                                                                                                                               |
| Sign-in page copy: "Your GroNext business, in one place", "Order 24×7", "Track deliveries, outstanding and documents", "All your stores on one number" | Sign in, before the app knows who is signing in | No                                                                   | **Not changed.** The page cannot know it is a brand person, and its values are owner-approved.                                                                                                                                                                                           |
| "Bestsellers" chip and sort on lists                                                                                                                   | Product list, filters                           | A rank worked out from all stores' buying, never a store or a figure | **Reported only.** The server sends it to a brand login on purpose. Owner may want to decide whether brand staff should see which of their models sell best.                                                                                                                             |
| Dead links or buttons that lead to a refusal (403)                                                                                                     | Every screen                                    | n/a                                                                  | **None found.** 1,154 requests were logged across the after run: every one a brand login made was on the allow-list. The only refusals were the ones the test itself staged (update required, busy, locked number, wrong code) and the usage-event rate limit hit by the script's speed. |

Requests a brand login made (after run): `/me`, `/catalogue/products`, `/catalogue/products/:id`,
`/catalogue/products/:id/similar`, `/catalogue/brands/:slug`, `/catalogue/offers`, `/catalogue/offers/:id`,
`/catalogue/photos/:id`, `/events`, and the two public reads (`/public/contact`, `/public/login-slides`). Nothing else.

Also checked: a Kelvix login searching "Brivex laptop" gets "No products match" (`34-search-other-brand`).

## Screen by screen

Each entry: what was found, what changed, and what was checked to behave the same.

### Sign in (01 to 05, T01)

- **Found:** nothing brand-specific exists here. A brand person sees the same number, code, privacy and locked
  screens as a store person. There is no store to choose. The page's copy is about a store's business (see Leaks).
- **Changed:** nothing.
- **Logic unchanged:** not touched. All five pictures are the same before and after.

### Home (10 to 15)

- **Found:**
  - The banner kept a store's empty foot (about 84 pt of plain colour under the button).
  - While loading, three card skeletons showed over the banner's foot, then vanished.
  - A login with no brand (`14`) got three shortcuts and a blank grey page.
  - With one brand, "Shop by brand" is one tile with "See all" (left as is: it is the store Home's own rail and the
    owner asked for the same Home).
- **Changed:** the banner is 96 pt shorter at 390 pt (scaled with its width) and fades into the page over 24 pt; the
  skeleton is the same height and has no card placeholders; a login with no brand gets an empty state with the icon,
  "No brand is open for this login yet", one line on what happens next, and Call GroNext when the number is set.
- **Logic unchanged:** the same slides in the same order, the same link for each, the same shortcuts, the same rails
  and their "See all" links, the same error state with Try again (`13`, same picture), prices hidden when
  `BRAND_VIEW_PRICES=false` (`15`). A store's banner, cards and skeleton are untouched (see the check below).

### Shop (20 to 27)

- **Found:** the menu, its sections, loading and error states are the store's and read well. Only the no-brand case
  (`27`) was wrong: "The catalogue is being set up", which is a message for GroNext staff.
- **Changed:** `27` shows the same empty state as Home. Everything else is the same picture.
- **Logic unchanged:** Top picks, the categories, Brands and Customer offers show what they showed; "Your orders" is
  not shown (a brand login has no ordering), as before.

### Search and results (30 to 34)

- **Found:** typing gave a blank white panel (`31`). The open panel (`30`), results (`32`), no results (`33`) and a
  search for another brand's product (`34`, no match) are right.
- **Changed:** typing now lists completions from the login's own brands and product types, with the store's "in
  <type>" lines. The data comes from the brand store reads the login already makes. No new request.
- **Logic unchanged:** no search history and no trending words (the server keeps none for a brand login, and the store
  panel read is still never asked); a model code typed still shows only "Search for"; Enter opens the same results.

### Product list, filters, sort (35 to 39)

- **Found:** nothing to fix. With prices off the list says "Prices are not shown on this login" and the price sorts and
  price filter are gone.
- **Changed:** nothing. All five are the same picture.

### Product page (40 to 43)

- **Found:** "Offers for your customer (n)" and, inside it, "Explain to customer" (`43`). No Add to cart, Wish List,
  share card, scheme line, Report or recently viewed: those were already left out.
- **Changed:** the row reads "Customer offers (n)"; "Explain to customer" is gone.
- **Logic unchanged:** the price for a login with prices on, "Price on request" for a product without one (`41`),
  "Prices are not shown on this login" with prices off (`42`); the offers row opens and closes as before; "See offer"
  and "See all offers" go where they went; the rails are the same.

### Brand store and customer offers (50 to 55)

- **Found:** the offer page had "Explain to customer" (`52`, `55`); offer cards said "For your customers". The brand
  store (`50`) is right: no scheme letter spot (a brand login cannot open letters), Share shares the brand's name and
  categories only.
- **Changed:** "Explain to customer" is gone; the label reads "For customers". `55` shows the explainer before and the
  plain offer page after. `54` (offers for a login with no brand) can no longer be reached: the after picture is the
  empty Home.
- **Logic unchanged:** the same offers, chips, counts and dates; Share on an offer; "Visit the store"; the products in
  the offer.

### You (60 to 64)

- **Found:** brand tiles cut a long name and carried a made-up product count for screen readers; with no brand the
  page showed an empty "Your brands" heading and a broken sentence. Call GroNext shows only when GroNext's number is
  set (it is not set in the local copy, so it is not in the pictures). Log out signs the phone out even when the
  server cannot be reached (`63`), which is the store app's rule.
- **Changed:** brands are rows (name, "Visit the store", chevron, the brand's logo when the app has one), 56 pt high,
  hairline between rows, no box per row (Ruling 452). No "Your brands" section and a plain sentence when there is no
  brand.
- **Logic unchanged:** a row opens the same brand store the tile opened; the hello, the note's wording for prices on
  and off, Log out and its error line.

### Whole-app states (90 to 93)

- **Found:** the offline bar, "Update myGroNext", "myGroNext is busy" and "Connect to the internet to continue" are the
  store app's screens and behave the same for a brand login. The last one is bare (no logo, no heading). It is not
  brand-specific, so it was left alone.
- **Changed:** nothing of their own. `90` differs only by the shorter banner, `90b` only by the time in the bar.

### iPad width (T pictures, 820 pt)

- One full-width page on every screen (`TWO_PANES = false`). Home and You pick up the changes above.
- The web build does not draw the left tab rail properly and collapses the product page's text column (`T40`). Both
  are the same before and after and the same for a store login. They need a look on a device.

## Store logins: nothing changed

Eight store pictures (Owner: Home, Shop, You, search, results, product page; Viewer: Home, You) were taken on the old
code and on the new code from the same data, and compared pixel by pixel: **all eight are identical**. The gallery
shows them under "Store logins".

What makes that hold in the code: every change is behind `isBrandView()` / `useBrandView()` or inside
`apps/mobile/src/brand/`. The one shared line that moved, the Home skeleton's height, keeps the store's own expression
unchanged and adds a separate brand line.

## What was changed in the code

| File                                            | Change                                                                                                       |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apps/mobile/src/brand/BrandHome.tsx`           | `brandRouteAllowed` (drops `bought`, `explain`); `BrandEmpty` for a login with no brand; no search band then |
| `apps/mobile/src/brand/BrandYou.tsx`            | Brands as rows; no brands section when there is none                                                         |
| `apps/mobile/src/brand/brandHomeModel.ts`       | Search completions from the login's brands and types; `NO_BRANDS` wording; `loginNote` for no brand          |
| `apps/mobile/src/home/Hero.tsx`, `HomeHero.tsx` | `bare` banner (`BANNER_BARE_CUT = 96`), brand skeleton, no card skeletons or overlap in a brand login        |
| `apps/mobile/src/shop/ui.tsx`                   | `ExplainLink` not drawn in a brand login; "For customers"                                                    |
| `apps/mobile/src/shop/ProductScreen.tsx`        | "Customer offers (n)" in a brand login                                                                       |

No server, API, allow-list or database change. JavaScript only.

## Tests

- No existing test was weakened or edited to pass. One store test that pins the Home skeleton's source line
  (`review-p2.test.ts`) was kept passing by leaving the store's line as it was.
- Added, in existing files: `brand-view.test.ts` (4: route gating, the no-brand state, You rows, the banner),
  `brand-home-model.test.ts` (2: completions, the no-brand note), `offer-explainer.test.ts` (1: no Explain link and
  the brand wording, and a store still gets both), `home-hero.test.ts` (1: banner height).

| Check                                                                                                                                                  | Result                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| `pnpm --dir apps/mobile test`                                                                                                                          | Pass: 78 files, 944 tests (936 before, 8 added) |
| `pnpm --dir apps/mobile lint`, `typecheck`                                                                                                             | Pass                                            |
| Whole repository `pnpm lint`, `pnpm typecheck`                                                                                                         | Pass (8 and 11 tasks)                           |
| API brand-login tests on throwaway databases (`TEST_DB_PREFIX=blrev_t_`): `brand-login`, `brand-login-otp`, `brand-search`, `brand-store`, `brand-art` | Pass: 45 tests                                  |
| Worker `provisioning-brand`                                                                                                                            | Pass: 10 tests                                  |
| `node scripts/check-doc-links.mjs`                                                                                                                     | Pass (499 links)                                |
| `node scripts/check-env-docs.mjs`                                                                                                                      | Pass (171 variables)                            |

Docs updated: `docs/guides/store-guide.md` (For brand staff), `docs/architecture.md` (app gating in a brand login),
`docs/design-tokens.md` (the banner cut), `docs/decisions.md` (Ruling 545: the owner's 09-12 direction and this review).

## For the owner to decide

1. **"to your customer"** inside the offer tile on the product page still reads as store words for a brand login. It
   comes from the shared package. Say if brand logins should get their own wording there.
2. **Bestsellers** (chip, sort, filter) show to brand staff. It is a rank from all stores' buying, with no store or
   number. Keep or hide?
3. **"Shop by brand" on Home with one brand** is a single tile. It was kept because Home is the store's Home. It could
   be left out for a one-brand login.
4. **The login's last day** ("valid until") is still not on You. `/me` does not carry it. Showing it is a server
   change, so it was not built.
5. **Dealer price for brand staff** is still open from the 08-12 ruling (`BRAND_VIEW_PRICES`).

## What could not be shown

- **A real phone.** The pictures are the app's own code drawn by the Expo web build in a headless browser. Safe areas,
  the keyboard, system text size and the left rail on a tablet are not in them. Two web-only stand-ins were used and
  are not in the commit (the phone's secure store, one screen-reader call).
- **Call GroNext** on You and on the empty state: the local copy has no GroNext number set.
- **Real brand logos.** The made-up brands have none, so rows and tiles show names.
- **The Share sheet** is the phone's own screen.

## How the pictures were taken

A separate local copy on its own database (`blrev_demo`) and ports (API 3397 and, with brand prices off, 3399; worker
4397; Expo web 8397), with the repository's made-up catalogue and offers. Three made-up brand logins: one brand
(Kelvix), two brands (Brivex and Elmstrad), and one whose brand has no products. Phone pictures are 390 x 844 pt; long
pages are one tall picture. iPad pictures are 820 x 1180 pt. Sign-in answers were fixed copies, so no real code was
asked for. No real store, customer or brand-staff data is in any picture.

The design skills were used as reviewers of the existing system, not to restyle it: impeccable (polish, native audit),
taste-skill (app-screen rules), frontend-design and ui-ux-pro-max (touch targets, labels, states, copy). The owner was
not asked design questions during the run; the brief and the rulings were taken as the direction.
