import { z } from 'zod';
import { withAsOf } from './asof.js';
import { ProductCard } from './catalogue.js';
import { slideAltProblem, slideImageProblem, type SlideRules } from './slides.js';
import { ArtImage } from './brand-showcase.js';
import {
  HeroProduct,
  HeroStageKey,
  stageForType,
  type HeroArtRow,
  type HeroAutoSlide,
} from './hero-slides.js';

/**
 * The rich Home (owner 23-11-2026, "add image like Amazon, our app is very bland"; Ruling 407):
 * a row of round shortcuts, a hero carousel of banners and a row of white cards over its foot.
 *
 * Banners are managed content, set as the login slides are (Ruling 46): the admin CLI writes
 * `content.home_banner` (`banners:set`, `banners:disable`, `banners:list`), the API checks every
 * row again when it serves it and leaves out a bad one. With no managed banner live for the
 * firm, the API makes banners from live data: one per brand with live customer offers, New
 * launches and Bundles. A banner never carries a price (a brand offer is the customer's, never a
 * "Buy for" figure: Ruling 347), stock, or a day goods will come.
 */

/** At most this many banners in the carousel; managed slots are 1..MAX_HOME_BANNERS. */
export const MAX_HOME_BANNERS = 8;

/** The carousel moves on by itself every 8 seconds (owner 02-12-2026: 5 s was too fast; every platform). */
export const BANNER_AUTO_MS = 8000;

/**
 * The phone's banner box, width / height (390 x 320; Ruling 427, was 280): tall as Amazon's, so the card row can sit
 * over its foot (BANNER_CARD_OVERLAP px) and the words and the photo still have room above it.
 * Ruling 433: the one size of the hero and of its loading skeleton; the web mirrors it as the CSS
 * var --hero-ratio-phone (tokens.css), with --hero-h-wide (420 px) on a computer.
 */
export const BANNER_ASPECT = 390 / 320;

/** How far the card row sits over the banner's foot, in px (phone). */
export const BANNER_CARD_OVERLAP = 84;

/** A managed banner's words. */
export const BANNER_HEADLINE_MAX = 60;
export const BANNER_SUB_MAX = 90;

/** Who sees a managed banner: everyone, or the dealers who buy that category. */
export const BannerAudience = z.enum(['all', 'IT', 'CE', 'SDA']);
export type BannerAudience = z.infer<typeof BannerAudience>;

const Slug = z.string().regex(/^[a-z0-9-]{1,60}$/);

/** Where a banner opens. */
export const BannerTarget = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('offer'), id: z.uuid() }),
  /** The Offers page, of one brand when given. */
  z.strictObject({ type: z.literal('offers'), brand: Slug.optional() }),
  z.strictObject({ type: z.literal('brand'), slug: Slug }),
  z.strictObject({ type: z.literal('category'), code: z.enum(['IT', 'CE', 'SDA']) }),
  z.strictObject({ type: z.literal('product'), id: z.uuid() }),
  z.strictObject({ type: z.literal('bundles') }),
  z.strictObject({ type: z.literal('new') }),
  /** One letter (review P0 point 1): a managed slot 1 can open a GroNext letter, as a scheme's. */
  z.strictObject({ type: z.literal('letter'), id: z.uuid() }),
]);
export type BannerTarget = z.infer<typeof BannerTarget>;

/**
 * `m1`..`m8` (managed slots), `offer-<brand>`, `new`, `bundles`, and (Ruling 433) `again` and
 * `type-<item group slug>`: also the usage subject id.
 */
export const BANNER_ID_RE =
  /^(m[1-8]|offer-[a-z0-9-]{1,58}|new|bundles|again|type-[a-z0-9-]{1,58})$/;
export const BannerId = z.string().regex(BANNER_ID_RE);

/** Ruling 433: where a newer slide opens when no older target says it (a type's list, Buy again). */
export const BannerOpen = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('group'), slug: Slug }),
  z.strictObject({ type: z.literal('bought') }),
]);
export type BannerOpen = z.infer<typeof BannerOpen>;

export const HomeBanner = z.object({
  id: BannerId,
  source: z.enum(['managed', 'auto']),
  headline: z.string().min(1).max(BANNER_HEADLINE_MAX),
  sub: z.string().max(BANNER_SUB_MAX).nullable(),
  /** The brand's name, set as a wordmark (no logos until a brand confirms: decision 105). */
  brand: z.string().max(40).nullable(),
  /** A catalogue photo (product photo), or a picture on the CDN; at least one. */
  photo: z.object({ id: z.uuid() }).nullable(),
  image: z.string().max(2048).nullable(),
  target: BannerTarget,
  /**
   * Ruling 427 (all optional: an older API sends none, an older app drops them): the brand's kit
   * key (its logo chip and glow), the line's key when the offer is a line's ("asus-tuf"), the
   * brand's own key visual for what the offer covers, and the eyebrow over the headline.
   */
  kit: z.string().max(40).nullable().optional(),
  line: z.string().max(40).nullable().optional(),
  art: ArtImage.nullable().optional(),
  eyebrow: z.string().max(40).nullable().optional(),
  /**
   * Ruling 433 (review points 69 to 75, option A; all optional: an older app drops them and draws
   * `photo`): the products standing on the stage, 1st to 4th (the API's one shared rule,
   * heroSlides; a managed banner's own product alone), the light stage, the button's words, and
   * where the slide opens when `target` cannot say it. Only in the `look=a` answer.
   */
  products: z.array(HeroProduct).min(1).max(4).optional(),
  stage: HeroStageKey.optional(),
  cta: z.string().min(1).max(30).optional(),
  open: BannerOpen.optional(),
});
export type HomeBanner = z.infer<typeof HomeBanner>;

/**
 * GET /v1/catalogue/home/hero: the banners for this firm, and "Offers for you" (a product a live
 * brand offer covers, of a brand the firm buys when it has one; its price for price roles only,
 * as every card).
 */
export const HomeHero = withAsOf(
  z.object({
    banners: z.array(HomeBanner).max(MAX_HOME_BANNERS),
    offerPick: ProductCard.nullable(),
  }),
);
export type HomeHero = z.infer<typeof HomeHero>;
/**
 * Ruling 433: `look=a` asks for the option-A slider (the new slide order and kinds, a managed
 * banner taking its slot, products on every slide). Without it the API answers as before, so an
 * older app (whose BannerId knows no `again` or `type-...`) keeps its hero.
 */
export const HOME_HERO_PATH = '/catalogue/home/hero?look=a';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-15" -> "15 Dec". */
export function dayMonth(iso: string): string {
  return `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1] ?? ''}`;
}

/** A banner target as the CLI writes it: `offer:<uuid>`, `offers`, `offers:<brand>`, ... */
export function parseBannerTarget(s: string): BannerTarget | null {
  const [type, ref, ...more] = s.trim().split(':');
  if (more.length > 0) return null;
  const raw =
    type === 'offers'
      ? ref === undefined
        ? { type }
        : { type, brand: ref }
      : type === 'bundles' || type === 'new'
        ? ref === undefined
          ? { type }
          : null
        : type === 'offer' || type === 'product' || type === 'letter'
          ? { type, id: ref }
          : type === 'brand'
            ? { type, slug: ref }
            : type === 'category'
              ? { type, code: ref }
              : null;
  const r = raw === null ? null : BannerTarget.safeParse(raw);
  return r?.success ? r.data : null;
}

/** The CLI's words for a target (the inverse of parseBannerTarget). */
export function bannerTargetText(t: BannerTarget): string {
  switch (t.type) {
    case 'offer':
    case 'product':
    case 'letter':
      return `${t.type}:${t.id}`;
    case 'offers':
      return t.brand === undefined ? 'offers' : `offers:${t.brand}`;
    case 'brand':
      return `brand:${t.slug}`;
    case 'category':
      return `category:${t.code}`;
    default:
      return t.type;
  }
}

/** A managed banner as stored (content.home_banner). The product target and photo are item codes. */
export interface BannerRow {
  slot: number;
  headline: string;
  sub: string | null;
  imageUrl: string | null;
  photoItem: string | null;
  /** `product:<item code>` here; the API turns it into the product's id. */
  target: string;
  audience: string;
  activeFrom: string | null;
  activeTo: string | null;
}

/**
 * Why a managed banner cannot be stored or shown, or null. Words as a login slide's alt text
 * (one plain line; while the pilot is read-only, nothing about ordering: Ruling 58), a picture
 * as a slide's (https PNG / WebP / JPEG on the CDN origin) or a catalogue item's photo, a known
 * target, an audience, and dates in order.
 */
export function bannerProblem(b: BannerRow, rules: SlideRules): string | null {
  if (!Number.isInteger(b.slot) || b.slot < 1 || b.slot > MAX_HOME_BANNERS)
    return `the slot must be a whole number from 1 to ${MAX_HOME_BANNERS}`;
  if (b.headline.length > BANNER_HEADLINE_MAX)
    return `the headline is longer than ${BANNER_HEADLINE_MAX} characters`;
  const words =
    slideAltProblem(b.headline, rules.pilotReadOnly) ??
    (b.sub === null ? null : slideAltProblem(b.sub, rules.pilotReadOnly));
  if (words !== null) return words.replace('the alt text', 'the headline or sub-line');
  if (b.sub !== null && b.sub.length > BANNER_SUB_MAX)
    return `the sub-line is longer than ${BANNER_SUB_MAX} characters`;
  if ((b.imageUrl === null) === (b.photoItem === null))
    return 'a banner needs one picture: --image <url> or --photo <item code>';
  if (b.imageUrl !== null) {
    const p = slideImageProblem(b.imageUrl, rules.cdnOrigin);
    if (p !== null) return p;
  }
  if (b.photoItem !== null && !/^[A-Za-z0-9._-]{1,40}$/.test(b.photoItem))
    return 'the photo must be a catalogue item code';
  const [type, ref] = b.target.split(':');
  const target =
    type === 'product'
      ? ref !== undefined && /^[A-Za-z0-9._-]{1,40}$/.test(ref)
      : parseBannerTarget(b.target) !== null;
  if (!target)
    return 'the target must be offer:<id>, offers, offers:<brand>, brand:<slug>, category:IT|CE|SDA, product:<item code>, letter:<id>, bundles or new';
  if (!BannerAudience.safeParse(b.audience).success)
    return 'the audience must be all, IT, CE or SDA';
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (
    (b.activeFrom !== null && !iso.test(b.activeFrom)) ||
    (b.activeTo !== null && !iso.test(b.activeTo))
  )
    return 'dates must be YYYY-MM-DD';
  if (b.activeFrom !== null && b.activeTo !== null && b.activeFrom > b.activeTo)
    return 'the banner ends before it starts';
  return null;
}

/** Whether a managed banner is live today for a firm that buys these categories. */
export function bannerLive(
  b: Pick<BannerRow, 'audience' | 'activeFrom' | 'activeTo'>,
  today: string,
  firmCategories: ReadonlySet<string>,
): boolean {
  if (b.activeFrom !== null && b.activeFrom > today) return false;
  if (b.activeTo !== null && b.activeTo < today) return false;
  return b.audience === 'all' || firmCategories.has(b.audience);
}

/** One brand with live offers, as the API reads it for the auto banners. */
export interface OfferBrand {
  slug: string;
  name: string;
  /** Live offers of the brand. */
  count: number;
  /** The one offer when there is one. */
  offerId: string | null;
  /** The last day of the offer ending last. */
  endsOn: string;
  /** A photo of a product the brand's offers cover. */
  photoId: string | null;
  /** That product's SAP name and item group (Ruling 427: the banner's line and key visual). */
  item?: { name: string; group: string } | null;
}

/** The one customer-offer banner's id (it fits BannerId, so an older app still reads it). */
export const CUSTOMER_OFFERS_BANNER_ID = 'offer-all';

/**
 * Banners made from live data when no managed banner is live (Ruling 407; review P0 points 1
 * and 2): New launches, Bundles, then at most one customer-offer banner for every brand, "Offers
 * for your customers", with no brand in its words, no brand logo and no brand stage (Home is an
 * "all brands" place); it opens the whole offers list. Its photo is a product one of the brands'
 * offers covers, the brands taken A to Z one a day in turn, so no brand is favoured. Slot 1 is
 * kept for a managed GroNext banner (`banners:set`); while one is live these are not shown.
 * Only with a photo, at most MAX_HOME_BANNERS. Never a price, a computed figure or a promise.
 */
export function autoBanners(
  d: {
    brands: readonly OfferBrand[];
    newLaunches: { count: number; photoId: string | null };
    bundles: { count: number; photoId: string | null };
  },
  today: string,
): HomeBanner[] {
  const out: HomeBanner[] = [];
  if (d.newLaunches.count > 0 && d.newLaunches.photoId !== null)
    out.push({
      id: 'new',
      source: 'auto',
      headline: 'New launches',
      eyebrow: 'Just added',
      sub: `${d.newLaunches.count} added in the last 60 days`,
      brand: null,
      photo: { id: d.newLaunches.photoId },
      image: null,
      target: { type: 'new' },
    });
  if (d.bundles.count > 0 && d.bundles.photoId !== null)
    out.push({
      id: 'bundles',
      source: 'auto',
      headline: 'Bundles',
      eyebrow: 'With add-ons',
      sub: `${d.bundles.count} with add-ons`,
      brand: null,
      photo: { id: d.bundles.photoId },
      image: null,
      target: { type: 'bundles' },
    });
  const live = [...d.brands]
    .filter((b) => b.count > 0 && b.photoId !== null)
    .sort((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug));
  if (live.length > 0) {
    const day = Math.floor(Date.parse(`${today}T00:00:00Z`) / 86_400_000);
    const pick =
      live[(((Number.isFinite(day) ? day : 0) % live.length) + live.length) % live.length]!;
    const count = live.reduce((n, b) => n + b.count, 0);
    out.push({
      id: CUSTOMER_OFFERS_BANNER_ID,
      source: 'auto',
      headline: 'Offers for your customers',
      eyebrow: 'Customer offers',
      sub: `${count} ${count === 1 ? 'offer' : 'offers'} live from ${live.length} ${
        live.length === 1 ? 'brand' : 'brands'
      }`,
      brand: null,
      photo: { id: pick.photoId! },
      image: null,
      target: { type: 'offers' },
      kit: null,
      line: null,
      art: null,
    });
  }
  return out.slice(0, MAX_HOME_BANNERS);
}

/** Whether the carousel may move on by itself (the login carousel's rule, Ruling 392). */
export { slideAutoAdvance as bannerAutoAdvance, nextSlide as nextBanner } from './slides.js';

/** What the card row is built from; each part is null when the role may not read it or it has not loaded. */
export interface HeroCardInput {
  /** M5: the person may order; false titles the card "Bought before". Absent: as true. */
  mayOrder?: boolean;
  /** IN rows of the last 30 days (with their delivery state while deliveries are on). */
  invoices:
    | readonly {
        code: string;
        cancelled: boolean;
        delivery?: {
          state: 'invoiced' | 'dispatched' | 'out_for_delivery' | 'delivered';
          dispatchedOn: string | null;
        } | null;
      }[]
    | null;
  boughtBefore: readonly ProductCard[] | null;
  /** Outstanding's buckets (open documents, never the ledger): overdue and due in 7 days. */
  outstanding: { overdue: string; dueIn7: string } | null;
  /** Orders received and not yet approved (orders.view only). */
  ordersWaiting: number | null;
  /** Ruling 433 (point 76): the photos of the newest of those orders' items (up to 3). */
  ordersPhotos?: readonly { id: string }[];
  wish: {
    count: number;
    first: { id: string | null; name: string; photo: { id: string } | null };
  } | null;
  /**
   * Owner 03-12 ("add all cards"): the five cards always show, each in a plain empty state when
   * its read is loaded and has nothing. A part that is null (not loaded, or the role may not read
   * it) still shows no card. Without it the row is as before (only cards with data).
   */
  showEmpty?: boolean;
}

export type HeroCardKey = 'buyAgain' | 'due' | 'orders' | 'deliveries' | 'wish';

/**
 * UX review 09-12-2026 (M5, L2): one name for the products the store bought before. A person who
 * may order sees "Buy again" everywhere (Home, Shop, Cart, Orders); one who may not (Viewer,
 * Accounts) sees "Bought before" (no button there buys anything).
 */
export const boughtName = (mayOrder: boolean): 'Buy again' | 'Bought before' =>
  mayOrder ? 'Buy again' : 'Bought before';

/** The plain line of an empty card (never an order call-to-action, a promise or a day to come). */
export const HERO_EMPTY_NOTE: Record<HeroCardKey, string> = {
  buyAgain: 'Models you buy show here',
  due: 'Nothing due this week',
  orders: 'No orders awaiting approval',
  deliveries: 'Nothing awaiting delivery',
  wish: 'Products you save show here',
};
const HERO_TITLE: Record<HeroCardKey, string> = {
  buyAgain: 'Buy again',
  due: 'Outstanding due',
  orders: 'Your orders',
  deliveries: 'Deliveries',
  wish: 'Wish List',
};

export type HeroCard =
  | {
      key: 'deliveries';
      title: 'Deliveries';
      awaiting: number;
      out: number;
      /** The latest day goods left (a past fact; never a day they will come: Ruling 92). */
      lastDispatched: string | null;
    }
  | {
      key: 'buyAgain';
      title: 'Buy again' | 'Bought before';
      product: ProductCard;
      /** Ruling 433 (point 76): the last four billed models with a photo, for a 2 x 2 grid. */
      grid: ProductCard[] | null;
    }
  | { key: 'due'; title: 'Outstanding due'; dueThisWeek: string; overdue: string }
  /** A card whose read has nothing yet: its title, one plain line, no figure, no button. */
  | { key: 'empty'; of: HeroCardKey; title: string; note: string }
  | {
      key: 'orders';
      title: 'Your orders';
      waiting: number;
      /** Ruling 433 (point 76): up to three item photos of the newest waiting order. */
      photos: { id: string }[];
    }
  | {
      key: 'wish';
      title: 'Wish List';
      count: number;
      first: { id: string | null; name: string; photo: { id: string } | null };
    };

const paise = (m: string): bigint => {
  const neg = m.startsWith('-');
  const [r = '0', p = ''] = m.replace('-', '').split('.');
  const v = BigInt(r) * 100n + BigInt((p + '00').slice(0, 2));
  return neg ? -v : v;
};
const rupees = (v: bigint): string => {
  const neg = v < 0n;
  const a = neg ? -v : v;
  return `${neg ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`;
};

/**
 * The white cards over the banner's foot, in order, each only with data (Ruling 407; review P0
 * points 4 and 6): Buy again (the latest bought product), Outstanding due (overdue plus due
 * within 7 days, from open documents only), Your orders (awaiting approval; never which
 * approval), Deliveries (invoices of the last 30 days not yet delivered), Wish List (the first
 * wished product). "Offers for you" is gone: its place is kept for "Your schemes" later.
 */
/** A key unique within one row: the four empty cards share `key: 'empty'`, so each is named by what it stands for. */
export function heroCardKey(c: HeroCard): string {
  return c.key === 'empty' ? `empty-${c.of}` : c.key;
}

export function heroCards(d: HeroCardInput): HeroCard[] {
  const out: HeroCard[] = [];
  const empty = (of: HeroCardKey): void => {
    if (d.showEmpty === true)
      out.push({
        key: 'empty',
        of,
        title: of === 'buyAgain' ? boughtName(d.mayOrder !== false) : HERO_TITLE[of],
        note: HERO_EMPTY_NOTE[of],
      });
  };
  const again = d.boughtBefore?.find((p) => p.photo !== null) ?? d.boughtBefore?.[0];
  // Ruling 433 (point 76): four real photos, else the one product as before
  // Ruling 433 (point 79): never a weak photo in the grid
  const four = (d.boughtBefore ?? []).filter((p) => p.photo !== null && !p.photo.weak).slice(0, 4);
  if (again)
    out.push({
      key: 'buyAgain',
      title: boughtName(d.mayOrder !== false),
      product: again,
      grid: four.length === 4 ? four : null,
    });
  else if (d.boughtBefore) empty('buyAgain');
  if (d.outstanding) {
    const overdue = paise(d.outstanding.overdue);
    const week =
      (overdue > 0n ? overdue : 0n) +
      (paise(d.outstanding.dueIn7) > 0n ? paise(d.outstanding.dueIn7) : 0n);
    if (week > 0n)
      out.push({
        key: 'due',
        title: 'Outstanding due',
        dueThisWeek: rupees(week),
        overdue: rupees(overdue > 0n ? overdue : 0n),
      });
    else empty('due');
  }
  if (d.ordersWaiting !== null && d.ordersWaiting > 0)
    out.push({
      key: 'orders',
      title: 'Your orders',
      waiting: d.ordersWaiting,
      photos: (d.ordersPhotos ?? []).slice(0, 3).map((p) => ({ id: p.id })),
    });
  else if (d.ordersWaiting !== null) empty('orders');
  if (d.invoices) {
    let awaiting = 0;
    let n = 0;
    let last: string | null = null;
    for (const x of d.invoices) {
      if (x.code !== 'IN' || x.cancelled || !x.delivery || x.delivery.state === 'delivered')
        continue;
      awaiting += 1;
      if (x.delivery.state === 'out_for_delivery') n += 1;
      const on = x.delivery.dispatchedOn;
      if (on !== null && (last === null || on > last)) last = on;
    }
    if (awaiting > 0)
      out.push({ key: 'deliveries', title: 'Deliveries', awaiting, out: n, lastDispatched: last });
    else empty('deliveries');
  }
  if (d.wish && d.wish.count > 0) out.push({ key: 'wish', title: 'Wish List', ...d.wish });
  else if (d.wish) empty('wish');
  return out;
}

/** A round shortcut under the Deliver to row. */
export interface Shortcut {
  key:
    | 'offers'
    | 'bundles'
    | 'new'
    | 'wishlist'
    | 'bought'
    | 'orders'
    | 'outstanding'
    | 'letters'
    | 'brands';
  label: string;
}

/*
 * Ruling 424 (owner, 24-11-2026): the shortcut row is one look: every circle the same neutral
 * grey; a section (Brand offers, Bundles, New launches, Orders, Outstanding, Letters) shows its
 * dark icon, never a product standing in for it; Wish List and Buy again may show the person's
 * own product. Shop by brand is brand-neutral (owner 24-11: "don't feature any particular
 * brand there"): its own icon, never a brand's logo or name.
 */

/**
 * The shortcut row (Ruling 407; review P0 point 3), in order, for what this person may open: Buy
 * again, Orders, Outstanding, Letters, Bundles, New launches, Wish List, Brands, Customer offers
 * (last: a brand's offer is the end customer's, never the dealer's own). Ruling 445: Bundles only
 * while the server shows bundles (`features.bundles`; off in production).
 */
export function shortcutsFor(may: {
  catalogue: boolean;
  orders: boolean;
  outstanding: boolean;
  letters: boolean;
  bundles?: boolean;
  /** M5: may order (orders.place, ordering on); false: "Bought before". Absent: as true. */
  order?: boolean;
}): Shortcut[] {
  const out: Shortcut[] = [];
  if (may.catalogue) out.push({ key: 'bought', label: boughtName(may.order !== false) });
  if (may.orders) out.push({ key: 'orders', label: 'Orders' });
  if (may.outstanding) out.push({ key: 'outstanding', label: 'Outstanding' });
  if (may.letters) out.push({ key: 'letters', label: 'Letters' });
  if (may.catalogue && may.bundles === true) out.push({ key: 'bundles', label: 'Bundles' });
  if (may.catalogue)
    out.push(
      { key: 'new', label: 'New launches' },
      { key: 'wishlist', label: 'Wish List' },
      // owner 24-11: "Shop by brand" wrapped to two lines under its circle; "Brands" fits one
      { key: 'brands', label: 'Brands' },
      { key: 'offers', label: 'Customer offers' },
    );
  return out;
}

/** Ruling 433: one item of the art set as a product on a slide. */
export const heroProductOf = (r: HeroArtRow): HeroProduct => ({
  id: r.id,
  code: r.code,
  brand: r.brand.name.slice(0, 80),
  name: r.name.slice(0, 200),
  image: r.image,
  width: r.width,
  height: r.height,
});

/**
 * Ruling 433: an automatic slide as a banner. `photo` stays filled (the first product with a
 * catalogue photo) so an older app still draws its single photo; the newer fields carry the rest.
 */
export function slideBanner(s: HeroAutoSlide): HomeBanner {
  const photo = s.products.find((p) => p.photoId !== null)?.photoId ?? null;
  return {
    id: s.id,
    source: 'auto',
    headline: s.headline,
    eyebrow: s.eyebrow,
    sub: s.sub,
    brand: null,
    photo: photo === null ? null : { id: photo },
    image: null,
    target: s.target as BannerTarget,
    kit: null,
    line: null,
    art: null,
    products: s.products.map(heroProductOf),
    stage: s.stage,
    cta: s.cta,
    ...(s.open === undefined ? {} : { open: s.open }),
  };
}

/**
 * Ruling 433 (point 74): a managed banner in the option-A slider. Slot 1 is GroNext's (the amber
 * scheme stage). A banner with a product photo stands on the stage as that product's single
 * cut-out, so it needs the product in the art set (`art`); without it, it is left out (null). A
 * banner with its own picture is drawn full-bleed and keeps it.
 */
export function managedSlide(
  b: HomeBanner,
  slot: number,
  photoItem: string | null,
  art: ReadonlyMap<string, HeroArtRow>,
): HomeBanner | null {
  const stage = slot === 1 ? 'scheme' : undefined;
  if (photoItem === null) return { ...b, stage: stage ?? 'offers' };
  const a = art.get(photoItem);
  if (a === undefined) return null;
  return {
    ...b,
    products: [heroProductOf(a)],
    stage: stage ?? stageForType(a.group.name, a.category),
  };
}

/**
 * Ruling 433 (point 76): a Buy again grid cell's one line, in a narrow cell: the brand and the
 * model when there is one (the name starts with the type, "Laptop ...", which says nothing here).
 */
export function gridLabel(p: { name: string; brand: string; model: string | null }): string {
  const m = p.model?.trim();
  return m ? `${p.brand} ${m}` : p.name;
}
