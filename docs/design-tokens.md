# Design tokens (Ruling 410)

Colours live in one place: `t` in `packages/ui/src/index.ts` (the app imports it through
`apps/mobile/src/theme.ts`) and the same values as CSS custom properties in
`apps/web/src/styles/tokens.css`. `packages/ui/test/tokens-drift.test.ts` fails if the two differ.
Screens never write a hex value or `white`; they use these names. Light mode only.

## Page, cards and search band

| App (`t.`)     | Web                   | Value     | Use                                                  |
| -------------- | --------------------- | --------- | ---------------------------------------------------- |
| `pageBg`       | `--page-bg`           | `#EAEDED` | The page behind the cards (Home, Shop, lists, cart)  |
| `cardBg`       | `--card-bg`           | `#FFFFFF` | Cards and sections on the page; the search field     |
| `cardGap`      | `--card-gap`          | `8` / 8px | The gap between cards (a separate export in the app) |
| `searchBand`   | `--search-band`       | `#EAEDED` | The top bar and the band behind the search field     |
| `photoBg`      | `--photo-bg`          | `#F7F7F7` | The box behind every product photo (Ruling 407)      |
| `band`, `tile` | `--band`, `--tile-50` | `#F5F5F5` | Bands and filled tiles inside a card                 |

The product page keeps a white body with grey separators.

## Buttons

| App (`t.`)            | Web                       | Value     | Use                                                                 |
| --------------------- | ------------------------- | --------- | ------------------------------------------------------------------- |
| `btnPrimary`          | `--btn-primary`           | `#F49A0F` | "Add to cart" and the other main buttons (logo orange, owner 11-12) |
| `btnPrimaryPressed`   | `--btn-primary-pressed`   | `#DC8A0C` | Its hover / pressed state                                           |
| `btnBuy`              | `--btn-buy`               | `#FFA41C` | The stronger step: Proceed to review, Send order request, Buy again |
| `btnBuyPressed`       | `--btn-buy-pressed`       | `#FA8900` | Its hover / pressed state                                           |
| `btnText`             | `--btn-text`              | `#0F1111` | Text and icons on every button (8.5:1 on #F49A0F, 6.9:1 pressed)    |
| `btnSecondary`        | `--btn-secondary`         | `#FFFFFF` | Secondary buttons                                                   |
| `btnSecondaryEdge`    | `--btn-secondary-edge`    | `#D5D9D9` | Their border (also the search field's edge)                         |
| `btnSecondaryPressed` | `--btn-secondary-pressed` | `#F7FAFA` | Their hover / pressed state                                         |

Buttons are pills (`r.pill` / `--r-pill`). Ready-made styles: on the web `.atc-btn` and `.pill`
(primary), `.btn.primary` and `.btn.act.buy` (buy), `.btn.act` and `.dd-btn` (secondary); in the app
`<Btn tone="gold">` (primary), `tone="amber"` (buy), `tone="plain"` (secondary).

## Home hero slides, section boxes and tab bar (preview, branch design/home-hero)

The owner's 11-12-2026 Home look (a preview, not released). App only (`@mygronext/ui`):

- Hero slides (second pass, owner: "less AI-made"): each banner is a brand creative, a rounded card
  (20 pt radius, 180 pt tall at 390) on a deep tone of its brand kit's colour (mixed 72% towards
  `homeHero.ink` `#0B0F14`; `homeHero.ground` `#232F3E` without a kit). The brand's own picture
  (`art`) takes the right 72% and fades into the tone under the words; a product cut-out stands
  large off the right and bottom edges instead. The brand logo sits small on a white plate
  (`logoPlate`) at the top left, then a two-line semibold headline (or a big amount when the
  headline has one, "₹5,000 off"), one detail line (`onDeepSoft`) and a small "See offer ›" link
  (`link` `#F49A0F`, the logo orange). The whole card is the button. Text is AA on every kit's deep tone (white
  9:1+, detail 6.9:1+, link 5.2:1+). The next slide peeks 28 pt; the pager's open dot is a 20 pt
  pill (`dotOn` `#0F1111`, others `dotOff` `#C4C9C9`).
- No section tints (owner 11-12-2026, "the Buy again looks like AI, the colour of it"): every Home
  section is the plain white card; `homeHero.tints` is gone. Colour on Home comes only from the
  hero creatives, the orange buttons, badges and status colours. Every product row on Home (Buy
  again, Bundles, New launches, recently viewed) is one tile: the trimmed photo straight on the
  white card (no grey box), the name in 2 lines, the model, "₹76,110" (no raised "00") with a
  small "incl. GST"; Buy again keeps its existing one-unit add. Every sideways row runs inside
  its card to the card's own edge (`useCardRow`, `peekCardWidth`): whole cards and a 24 pt peek;
  Schemes shows 1 whole card on a phone (304 / 334 / 374 pt at 360 / 390 / 430), 2 on a tablet,
  3 on a wide window; product rows 2 / 4 / 5. Scheme names and next steps wrap to 2 lines and
  the cards in a row share the tallest height. The web Home section titles have no orange bar.
  Owner 11-12-2026 (later): no round black arrow buttons; every Home section's link is a small text link ("See all ›"
  / "Show all ›", 14 pt semibold `ink900`), and Home's section titles are 17 pt semibold. Text links
  on Home are ink (`ink900`, `ink700` for a quiet one), never teal.
- Schemes for you (Home): a sideways row of compact cards, 268 pt wide (web 272 px), at least 124
  tall, radius 14, hairline `line300`: the name on one line (15 semibold, ellipsis), a 4 pt bar
  (`green700` on `line200`) with "18 / 20" (12 semibold, tabular), one next-step line (13 medium,
  ellipsis) and a days-left tag (12 on `homeHero.searchField`; the last day `red700` on `red50`).
  The target and the estimate stay on the scheme's page.
- Home's top (third pass): a white header (the myGroNext lockup 134 x 24, Call GroNext, the bell),
  then the search as a soft grey rounded field (`homeHero.searchField` `#F0F2F2`, radius 14, no
  border), a 36 pt "Ordering for" line (13 pt) and a one-line announcement.
- Total Receivable card (end of Home): white, radius 20; the Dr/Cr figure 30 pt; overdue in
  `danger` red; a 6 pt ageing bar (overdue red, due in 7 days `ink500`, the rest `line200`).
- Shop by category: a type without a photo is a short soft-grey tile (`homeHero.searchField`,
  radius 12, half the tile's width tall) with its icon, not a 4:3 bordered box.
- Web (`apps/web`, `--hh-*` in `tokens.css`): the same creatives. Slides 180 px tall on a phone
  (the next one peeks), 230 px from 768 (up to 620 px wide, the next peeks), and from 1200 two
  side by side in the page column, 260 px tall, with round previous/next arrows (40 px) at the
  column's edges. The ground is `slideTone` from `@mygronext/shared` (`hero-creative.ts`), shared
  with the app. This replaces Ruling 433's 320/340/420 px light stages for the preview.
- Web Home (preview): `.page.home` sets `--link` to `--ink-900`, and "See all", the card link
  and Report a problem are ink. The Total Receivable card (`.rcv-*` in `home-hero.css`): radius
  20, figure 32 px, overdue `--red-700`, ageing bar 6 px (`--red-700`, `--ink-500`, `--line-200`).
- `tabBar`: iOS shows a floating pill bar OVER the screens (owner 11-12-2026: no grey band; the
  content scrolls behind it; page scrollers keep `pillSpace` = 6 + 64 + max(bottom inset - 6, 10)
  - 12 pt at their foot so the last item clears it) (16 pt side inset, 32 pt radius, `glass`
    `rgba(255,255,255,0.94)` with a `glassEdge` hairline and a soft shadow), the open tab a filled icon on a light
    logo-orange pill (`onPill` `#FDEBD3`). Owner 12-12-2026: Android shows the same floating pill (solid `glass` white, no blur, shadow by `elevation` 8). The Material 3 bar below is kept only behind the web preview's `?bar=android`: `material` `#F3F4F4`
    with a 1 dp `materialEdge` `#D5D9D9` line on top, 64 dp tall with its labels (the iOS pill's height; owner 12-12-2026: 80 dp was "very big compared to ios"), 22 dp icons (ink 700, the open
    one filled ink 900), 11 sp labels (semibold when open), and a 56 x 28 `onPill` indicator that grows from its
    centre when a tab opens (scale 0.4 to 1 and fade, 200 ms, Material's emphasized decelerate curve); the press
    ripple is drawn inside that pill only. The wide-window rail is unchanged.

## Search and product page (owner 11-12-2026, preview)

- Search screen: a white top bar with a hairline under it; the field is Home's
  (`homeHero.searchField` `#F0F2F2`, radius 14, no border). Group labels while typing are 13 pt
  semibold `ink600`; a product suggestion is a 52 pt photo, a 15/20 name (typed part bold) and a
  13 pt `ink600` "model · price" line. Popular brands are plain text chips (radius 18 web / pill
  app, 1 px `line300`, white). Bought before cards are 96 pt wide.
- Results: Home's tile (`PhotoOnWhite`, `WholePrice`). The slim filter row is white with a
  hairline, 34 pt chips (radius 17, 1 px `line300`, 13 pt medium); a chip in use is `ink900` with
  white text. A facet's sheet is a white bottom sheet, radius 16 at the top, a 36 x 4 grabber,
  at most 78% of the screen, on a `rgba(15,17,17,0.4)` dim (fades, never slides; Ruling 553).
- No results: white card, title 18 pt semibold, tips 14 pt `ink700`, chips 36 pt tall.
- Product top bar: 52 pt, white, hairline under; icons 44 pt targets; the cart count is the tab
  bar's orange badge (`#F49A0F`, dark text).
- Gallery: full width, height `min(width x 0.82, 400)`, white; slim dots (6 pt, the open one 16
  pt wide); "New" a `green700` tag on the photo. Viewer: white, zoom 1x to 4x, double tap 2.5x.
- Title block: store link 14 pt `ink700` with a chevron; title 19/25 semibold; model line 14 pt
  `ink600`; price figure 28 pt in whole rupees with "incl. GST" 14 pt; the scheme line
  `green700`, 14 pt medium. Key specs: a two-column grid, label 12 pt `ink600`, value 15 pt.
- Add bar: white, 66 pt plus the tab bar's space, a hairline on top; the stepper and the orange
  Add to cart (`#F49A0F`, dark text); "Ask the price" is the same orange, full width.
- Web: `pdp-web.css`, `results-web.css`, `.sh-group`, `.nores-*` follow the same values.

## Other screens (owner 11-12-2026, preview)

- Text links everywhere are ink: `link` / `--link` `#171717` (`ink900`), pressed and hover
  `#3F3B35` (`ink700`); was teal `#007185`. The tab rail's open-tab bar keeps its own colour.
- A chosen radio row or day/time chip is white with an ink edge (`selectBg` `#FFFFFF`,
  `selectEdge` / `selectChipEdge` `#171717`); the filled radio is the sign. No peach tint.
- Product photos sit on white on every screen (`PhotoOnWhite` defaults to on; web
  `.ph-box:has(> img)` takes `--card-bg`); a box with no photo keeps `photoBg` and its icon.
- Product lists (category, search, Wish List) price in whole rupees, as Home.
- Applied filter chips: white, 1.5 pt `ink900` edge (no amber fill).
- No box inside a card: the document's delivery track, the booked pickup, the scheme's figures
  and its next rung sit on the card (a hairline at most); a customer offer inside its brand's
  card is a white tile with a `line200` hairline; offer chips are outlined, not grey.
- Scheme page hero: white (no kind-tone wash, no big faded icon); its tags and countdown are
  outlined pills; the kind tile is white with a `line300` edge.
- Notifications: the kind's icon alone (24 pt, no tinted circle); unread is the bold title and
  the orange dot. Letters: every sender mark is a white tile with a hairline.
- The order-sent tick has no tinted circle; the review's price-changed note is plain medium ink.

## Cart (owner 11-12-2026, preview)

- Lines: Home's tile laid sideways: a 96 pt photo on white (no grey box), the name 15/20 in two
  lines, the model 13 pt medium `ink700`, the line total in whole rupees (18) with "incl. GST" 12
  pt `ink600`, "₹X each" from 2 units; a hairline `line300` between lines. Save for later and
  Delete are 14 pt medium `ink700` text links with a 44 pt target (no outline pills).
- Summary: one white section (no lifted card): "Subtotal (N items):" 16 semibold left, the total
  22 right; the scheme hint is a `green700` line with a 4 pt bar (`line200` track) and a 13 pt
  `ink600` note, no box.
- Place order bar (phone): white, hairline on top, the total (18) with "incl. GST · N units" (12
  `ink600`) and the orange button (`#F49A0F`, dark text, up to 220 wide); it sits above the tab
  bar (`useBottomInset`). Web: `.ct-bar` over the tab bar below 768 px; the card's button from 768.
- Empty: centred, a 40 pt `ink500` cart outline (no circle), title 18 semibold, full-width orange
  Go to Shop.

## Home banners (Ruling 419)

| App (`hero.`) | Web                             | Value                 | Use                                       |
| ------------- | ------------------------------- | --------------------- | ----------------------------------------- |
| `tones[0]`    | `--hero-1-from` / `--hero-1-to` | `#FFF3D1` → `#FFDF94` | First banner's wash (warm, GroNext amber) |
| `tones[1]`    | `--hero-2-from` / `--hero-2-to` | `#E6EEF5` → `#C9DAE8` | Second banner's wash (cool)               |
| `tones[2]`    | `--hero-3-from` / `--hero-3-to` | `#E9F4EE` → `#CBE5D6` | Third banner's wash (mint)                |
| `fade`        | `--hero-fade`                   | `#EAEDED`             | The banner's foot fades into the page     |
| `dot`         | `--hero-dot`                    | `#8D9696`             | An inactive carousel dot (non-text)       |
| `stepHover`   | `--hero-step-hover`             | `#0F11110F`           | Previous / Next hover wash (web)          |
| (web only)    | `--shadow-hero-card`            | soft 2/8 px           | The white cards over the banner's foot    |

Text on every tone is `ink900`. The photo sits on a white (`cardBg`) plate with `--shadow-pop`.

The app's banner is 390 : 320 (`BANNER_ASPECT`), with the white cards 84 pt over its foot (`BANNER_CARD_OVERLAP`). In
a brand login no cards sit there, so the banner is 96 pt shorter at 390 pt (`BANNER_BARE_CUT` in
`apps/mobile/src/home/Hero.tsx`, scaled with the banner's width) and its fade into the page is 24 pt instead of 96 pt
(Ruling 545). A store's banner is unchanged.

## Skeleton placeholders (Ruling 406; phone look 07-12-2026)

`skeleton` in `packages/ui/src/index.ts`. `fill` (`#DDE1E1`), `pulseMs` and `pulseMin` are the web's (`--skel-fill`,
`--skel-pulse`). The phone app has its own three, because the first set was too faint on Android:
`phoneFill` `#D6DBDB` (small blocks on white cards), `phoneSoft` `#E4E8E8` (photo areas and the Home banner) and
`phonePulseMin` 0.7 (a block never drops below 70% opacity). Only the blocks pulse, never the white card or row behind
them, and every block runs on one shared clock. The shapes copy the real screens (card, order row, document row,
Home account card, banner with its cards) so nothing moves when the data arrives.

## Motion (Ruling 547)

Curves, sheets, toasts, entrances and web motion: Ruling 553 (approved by the owner 10-12-2026).

`MOTION` in `apps/mobile/src/ui/motion.ts` (phone app) and `apps/web/src/styles/motion.css` (web). Every motion is
short, starts when the finger goes down or the state changes, and never delays a tap or a screen change. The app uses
React Native's own `Animated` (native driver; JS-driven on the web build), `LayoutAnimation` for folds and
`PanResponder` for sheet drags. No native module, so the motion ships as an over-the-air update.

**Curves** (Emil Kowalski's set; the same numbers in `motion.ts` and `motion.css`). Nothing eases in.

| Name        | Curve                             | Used for                                       |
| ----------- | --------------------------------- | ---------------------------------------------- |
| `easeOut`   | `cubic-bezier(0.23, 1, 0.32, 1)`  | presses, entrances, toasts, fades, screen pop  |
| `easeInOut` | `cubic-bezier(0.77, 0, 0.175, 1)` | something moving on screen: the tab marker     |
| `easeSheet` | `cubic-bezier(0.32, 0.72, 0, 1)`  | bottom sheets and the screen push (iOS drawer) |

| What                                                                                                                     | Value                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Button press (`PressScale`: `Btn`, `Pill`, `Chip`, login button, empty-state button, Add to cart, Buy again, cart pills) | scale 0.97, in 100 ms, out 150 ms                                                                                                                                 |
| Card press (product and offer tiles, You grid, Help card, store card)                                                    | scale 0.98, same timings                                                                                                                                          |
| Every other tappable row, link and icon (`pressedFx` in `ds.ts`)                                                         | nothing (owner 12-12-2026: no grey press tint)                                                                                                                    |
| Tab bar marker sliding to the new tab (bar and rail)                                                                     | 200 ms, `easeInOut`                                                                                                                                               |
| Tab change (content)                                                                                                     | fade from 0.5, 120 ms                                                                                                                                             |
| Screen push and pop (`StackView`)                                                                                        | `easeSheet` push, `easeOut` pop                                                                                                                                   |
| Fold height (`foldNext()`, LayoutAnimation) and its chevron turning (`Turn`)                                             | 200 ms                                                                                                                                                            |
| Cart count badge pop (only when its number changes; never a money figure; digits fixed width)                            | to 1.12 in 80 ms, back in 140 ms                                                                                                                                  |
| Cart Undo row: fold                                                                                                      | 200 ms, no timer                                                                                                                                                  |
| Bottom sheet (`ui/Sheet.tsx`: store switch, announcement, share card, scheme pop-up, brand menu; Added to cart)          | rises its own height in 320 ms; every close (its buttons, a tap outside, Back, a drag) runs at once and plays a 200 ms exit; the dim follows the sheet's position |
| Sheet drag (from the handle or the top 64 pt of the panel, measured where it is on screen)                               | follows the finger; closes past 40% or on a flick (0.45 pt/ms); springs back; resists past the top                                                                |
| Toast (`ui/Toast.tsx`: Added to cart, store switched)                                                                    | bottom, above the sticky Add to cart bar; rises 16 pt and fades: 300 ms in, 220 ms out                                                                            |
| Added to cart feedback                                                                                                   | the sheet if suggestions arrive within 300 ms; else the toast, 2 s from when it shows (at most about 3 s), one screen-reader announcement                         |
| Button words changing after a tap (`SwapIn` in `ui/Fill.tsx`: Add to cart → Adding… → Added ✓, the sheet's "+ Add")      | cross-fade, rising 3 pt, 150 ms                                                                                                                                   |
| Scheme progress bars (`BarFill` in `ui/Fill.tsx`)                                                                        | fill from where they were (empty when they first show) to the value, 450 ms                                                                                       |
| Rare-moment entrance (`ui/Enter.tsx`: Order sent, empty states)                                                          | fade + rise 8 pt, 260 ms, steps 0/50/90/120 ms; the tick springs from 0.9 (damping 24, no wobble)                                                                 |

Not animated on purpose (Emil's frequency rule: things done many times a day get no motion): list rows, product grids,
prices, totals, skeleton-to-content, search results. No fly-to-cart, no count-up of money, no shimmer, no pull-to-refresh.

With Reduce Motion (iOS) or Remove animations (Android) on, nothing scales, slides, pops or animates its height; sheets
and toasts appear and go with a short fade (a drag still follows the finger and goes back without a spring); progress
bars and button words simply change; entrances are a 150 ms fade with no steps; the Undo row still shows and goes,
without its fold. Folds animate their height on phones only (`LayoutAnimation` does nothing on the web build; the chevron
still turns there). No number that is money or an amount is ever animated or rolled.

**Web** (`motion.css`, CSS only, no library, nothing inline, so the CSP is unchanged): buttons press to 0.97 and product
and card links to 0.985 (zero-specificity `:where()` rules, so a component's own transition wins; the login screens are
left out); sheets and their backdrops rise and fade on the curves above (centred dialogs grow from 0.96); the Added sheet
uses the sheet curve (in `orders/added.css`); the store-switched toast rises with the `translate` property, so its
centring is kept. Under `prefers-reduced-motion: reduce` every duration is cut (base.css). There is no photo move into
the product page (tried, dropped: it did not show reliably).

## The app's type scale, spacing and card (Ruling 552)

`apps/mobile/src/ui/ds.ts` holds the phone app's layout system. It adds no colour: every value comes from the tokens
above. Presentation only: no screen's data, conditions or navigation depend on it.

| Name (`type.`)       | Size / line | Weight            | Use                                                  |
| -------------------- | ----------- | ----------------- | ---------------------------------------------------- |
| `display`            | 22 / 28     | bold              | A tab's own page title, and a title under a back row |
| `title`              | 20 / 26     | bold              | A pushed page's title in the page head               |
| `section`            | 18 / 24     | bold              | A card's or section's heading                        |
| `heading`            | 16 / 22     | semibold          | A row's main line                                    |
| `body`, `bodyStrong` | 15 / 21     | regular, semibold | Running text                                         |
| `label`              | 14 / 20     | medium            | Chips and small buttons                              |
| `meta`               | 13 / 18     | regular           | A row's second line                                  |
| `caption`            | 12 / 16     | regular           | The smallest text. Nothing in the app is under 12 pt |
| `figure`             | 28 / 34     | bold              | A money figure that leads its card (tabular figures) |

The one text under 12 pt is a brand's initials inside its 48 pt circle on Home (11 pt, held by a test). The sign-in
screens keep their own approved values (`docs/design/login-values.md`).

- **The card.** A section is a white card on the grey page: `card` (6 pt side margin, radius `r.card` 12,
  `cardShadow`) with `cardPad` (10 pt inside, 16 top and bottom). 6 + 10 keeps everything inside a card on the 16 pt
  page gutter (Ruling 511), so the widths the screens work out from "the window less 32" still hold. `Sheet` (account
  screens) and `Block` (ordering) are this card.
- **A card around a virtualised list** (Documents, Outstanding, Notifications; deep review F9) is drawn in slices:
  `SheetPart` gives every row the card's sides, the first row the top corners, the last the foot corners and the
  shadow. A shadow on every slice would draw a line across each row.
- **Bars stay edge to edge.** The page head, a back row with the title band under it (`BackRow join`), filter chips
  and the search band are white bars with one hairline, not cards.
- **The product page** keeps its white body with grey separators (Ruling 410): it wraps its sections in
  `FlatSheetContext`, which turns `Sheet` back into an edge-to-edge band.
- **No second box inside a card.** Rows inside a card are parted by hairlines; a filled tile (`t.band`) is allowed,
  an outlined box is not. Kept on purpose: the open bills on Home, and a brand login's brand rows on You (owner
  09-12-2026).
- **No coloured side stripe** on a card or a row; a state is said in words or a badge. Kept: the HP blue rule beside
  HP's own text on a product page (HP's brand rule).
- **A card never runs under the right safe area** (`ui/Bleed.tsx`): a band still does.
- **Motion is unchanged** (Ruling 547): a card or button that pressed with `PressScale` still does.

## The logo orange is the button colour (owner 11-12-2026)

`t.amber500` / `--amber-500` is the logo's "my" orange `#F49A0F` (was `#F8A90D`). It is now also
the main button fill (`btnPrimary`, pressed `#DC8A0C`, dark text: white text would be 2.2:1), the
hero's "See offer ›" link, the cart count and, as the light tint `#FDEBD3`, the open tab's pill.
`t.gold400` / `--gold-400` (`#FFCC00`) stays the logo's gold. Links use `t.amber800` /
`--amber-800`. Red and green status colours are unchanged.

## New-login card (owner 11-12-2026)

The plain white card with a hairline (`line300`), a small devices icon, "New login on **another
device**." in ink and a muted time line ("Today, 10:42 am", `loginWhen`). "It was me" is the
quiet white button with a hairline; "Not you? Log it out" is the red outline (`red700`). No cream,
no teal, no orange fill.

## App start-up screen (owner 09-12-2026)

The app opens on the **full myGroNext logo** (option A: amber "my" + the GroNext wordmark) on white
`#FFFFFF`, never the "my" mark alone (on Android it read as a garbled shape).

| Value                                                                               | Where                          | Why                                                                                                  |
| ----------------------------------------------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Art: `apps/mobile/assets/brand/splash-icon.png`, 1152 px transparent square         | native splash and `BootScreen` | 1152 px = the 288 dp Android 12 splash canvas at xxxhdpi (4 px a dp)                                 |
| Logo inside the art: 168 dp wide, about 30 dp tall, centred                         | both                           | its corners stay about 10 dp inside the 192 dp circle that Android 12 and later show; nothing is cut |
| `SPLASH.imageWidth` 288 (`app.config.ts`) = `BOOT_MARK_SIZE` 288 (`BootScreen.tsx`) | both                           | the same art at the same size and place, so the native screen and the BootScreen read as one         |
| Spinner 40 pt under the middle, absolutely placed                                   | `BootScreen`                   | appears after 700 ms on a slow start without moving the logo                                         |

The art is made from `docs/brand/mygronext-logo-A/mygronext-A-lockup-light.svg` (rendered at 672 px wide,
centred on the 1152 px square). If the logo changes, make the art again the same way; the config test checks
the size and that the logo stays inside the circle.

## Older names

Kept so existing screens keep working; they hold the new values. New code uses the names above.

- `t.floor`, `light.bg`, `--floor-100`, `--color-bg` = `pageBg`
- `t.surface`, `light.surface`, `--surface`, `--color-surface` = `cardBg`
- `light.primary` / `--color-primary` (+ hover) = `btnPrimary` (+ pressed)
- `light.cta` / `--color-cta` (+ hover) = `btnBuy` (+ pressed)
- `light.barTop/barMid/barEnd`, `--bar-*` = `searchBand`

The sign-in screens keep their own `ink` / `--color-ink*` values (docs/design/login-values.md).

## Native feel (owner 11-12-2026, "like the Flipkart app")

Wave 1 is JavaScript only, so it ships by OTA to the current builds. Wave 2 adds optional native
modules that light up only in a store build that includes them (see the list at the end).

- **Press feedback** (`ui/Press.tsx`): every pressable goes through `Pressable` from `ui/Press`.
  Owner 12-12-2026 ("on selection grey tint ... not looking good ... correct that ... or remove it"):
  no grey press tint anywhere. Nothing adds an Android ripple by default and nothing dims on iOS or
  the web build (`HIGHLIGHT` and `pressedFx` are empty), because a dimmed white card or row let the
  grey page show through as a grey square and React Native's ripple was square too. Buttons and
  cards built on `PressScale` keep their sink (0.97 / 0.98); coloured buttons keep their own
  pressed colour (amber and gold). A control that sets its own `android_ripple` keeps it; the
  shape-clipped ripple (`useShapeRipple`) still serves those.
- **Sideways rows** stop quickly after a flick (`decelerationRate: 'fast'` on every horizontal
  `EdgeScroll`); card rails snap to a card (`snapToInterval` = card width + gap).
- **Back and share per platform** (`ui/platform.ts`): Android shows Material's arrow back and the
  three-dot share; iOS (and the web build) the chevron back and the box-with-arrow share. An
  account page head is Android's top app bar (56 dp, the arrow, the title beside it) or iOS's
  navigation bar ("‹ You" at the left, 17 pt; the title centred, 17 pt semibold; a back label
  over 12 letters reads "Back").
- **Snackbar and banner** (`ui/Snack.tsx`): a short confirmation with at most one action.
  Android: the Material 3 snackbar at the foot (inverse surface `#313033`, 4 dp corners, the
  action in `#FFB95C`, 8.1:1). iOS and the web build: a white banner that comes down from the
  top (16 pt corners, soft shadow, green tick, the action as a small orange pill). "Added to
  cart" carries "View cart".
- **Questions** (`ui/confirm.ts`): "Log out all devices?" and "Switch store?" use the phone's own
  dialog (cancel first, a step that cannot be undone marked destructive); the web build keeps
  the in-page question.
- **Tap the open tab again**: its page scrolls to the top (`ui/tabTop.ts`: each tab's page
  scrollers register; the page on top of that tab's stack answers).
- **Folding Home header** (`ui/collapse.ts`, "like Flipkart"): scrolled down past 120 pt, the logo
  row and the "Ordering for" line fold away (180 ms layout animation) and the search stays at the
  top with the bell beside it; a 40 pt scroll up, or the top of the page, brings them back.
- **Large text** (`TEXT_CAP` in `ui/ds.ts`): body text follows the phone's text size freely;
  fixed-height controls stop growing at a cap (tab labels and badge counts 1.2x, buttons, chips,
  steppers, prices, the snackbar and the search field 1.5x) so nothing is cut or overlaps.
- **Photos fade in** as they arrive (160 ms; at once under Reduce Motion).
- **Loading** shows placeholder rows everywhere (now also Your devices and the order review).
  Long lists draw only the rows near the screen (Documents, Outstanding, Notifications on
  `EdgeList`); Your orders is paged at 10, so it needs no virtual list.

### Wave 2: optional native modules (light up in the 1.1.0 store build)

`src/native/optional.ts` probes the binary and loads a library only when its native half is
there; every use has a JavaScript fallback, so OTA updates to older builds are safe.

| Module                                  | In a build that has it                                                                           | Fallback (today's builds, the web)       |
| --------------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| `expo-haptics`                          | iOS Taptic (Add: light impact; + / −: selection; sent: success; error), Android haptic constants | Android `Vibration` patterns, iOS silent |
| `expo-blur`                             | the iOS tab bar is real frosted glass (`tabBar.frosted` `rgba(255,255,255,0.55)` over the blur)  | near-white `tabBar.glass`                |
| `expo-image`                            | photos from a disk cache with a native 160 ms cross-fade                                         | React Native Image with the JS fade      |
| `react-native-gesture-handler`          | the gesture root view                                                                            | none needed                              |
| `react-native-reanimated` / `-worklets` | linked for the native stack and swipe rows (wave 3)                                              | nothing drawn                            |

Not added yet (blocked by the 7-day package age rule): `react-native-screens` (native stack,
real iOS swipe-back, Android predictive back) and `@expo/ui` (native sheets and menus).
