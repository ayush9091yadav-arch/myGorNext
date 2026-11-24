import { z } from 'zod';
import { withAsOf } from './asof.js';
import { ProductCard } from './catalogue.js';
import { slideAltProblem, slideImageProblem, type SlideRules } from './slides.js';
import { artCategory } from './brand-kit.js';
import { ArtImage, artImage } from './brand-showcase.js';
import { heroArt, kitAndLine } from './hero-stage.js';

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

/** The carousel moves on by itself every 5 seconds (Amazon's pace; the login's is 4). */
export const BANNER_AUTO_MS = 5000;

/**
 * The phone's banner box, width / height (390 x 320; Ruling 427, was 280): tall as Amazon's, so the card row can sit
 * over its foot (BANNER_CARD_OVERLAP px) and the words and the photo still have room above it.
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
]);
export type BannerTarget = z.infer<typeof BannerTarget>;

/** `m1`..`m8` (managed slots), `offer-<brand>`, `new`, `bundles`: also the usage subject id. */
export const BannerId = z.string().regex(/^(m[1-8]|offer-[a-z0-9-]{1,58}|new|bundles)$/);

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
export const HOME_HERO_PATH = '/catalogue/home/hero';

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
        : type === 'offer' || type === 'product'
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
    return 'the target must be offer:<id>, offers, offers:<brand>, brand:<slug>, category:IT|CE|SDA, product:<item code>, bundles or new';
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

/** Gaming laptops by their SAP name (a line's, or the series dealers know). */
const GAMING =
  /\bgaming\b|\b(omen|victus|tuf|rog|strix|legion|loq|nitro|predator|katana|raider|titan|cyborg|sword|crosshair|vector|pulse|stealth|thin gf|gf63)\b/i;

/**
 * Banners made from live data when no managed banner is live (Ruling 407): one per brand with
 * live customer offers (most offers first; its name, a product photo, "N offers live" and the
 * last day), then New launches and Bundles; only with a photo, at most MAX_HOME_BANNERS.
 * Never a price, a computed figure or a promise.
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
  const brands = [...d.brands].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  for (const b of brands) {
    if (b.photoId === null || b.count < 1) continue;
    const id = `offer-${b.slug}`.slice(0, 64);
    if (!BannerId.safeParse(id).success) continue;
    const ends = b.endsOn === today ? 'ends today' : `till ${dayMonth(b.endsOn)}`;
    // Ruling 427: the line and the key visual of what the offer covers (from the catalogue)
    const { kit, line } = kitAndLine(b.slug, b.item?.name ?? null);
    const gaming = line !== null || GAMING.test(b.item?.name ?? '');
    const category = gaming ? 'gaming' : b.item ? artCategory(b.item.group) : null;
    const art = kit ? heroArt(kit.key, { line: line?.key ?? null, category }, today) : null;
    const name = kit?.name ?? b.name;
    out.push({
      id,
      source: 'auto',
      headline: (line
        ? `Customer offers on ${name} ${line.name}`
        : `${b.name} customer offers`
      ).slice(0, BANNER_HEADLINE_MAX),
      sub: `${b.count} ${b.count === 1 ? 'offer' : 'offers'} live · ${ends}`,
      brand: b.name.slice(0, 40),
      photo: { id: b.photoId },
      image: null,
      target:
        b.count === 1 && b.offerId !== null
          ? { type: 'offer', id: b.offerId }
          : { type: 'offers', brand: b.slug },
      kit: kit?.key ?? null,
      line: line?.key ?? null,
      art: art ? artImage(art) : null,
      eyebrow: line ? line.name : 'Brand offers',
    });
  }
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
  return out.slice(0, MAX_HOME_BANNERS);
}

/** Whether the carousel may move on by itself (the login carousel's rule, Ruling 392). */
export { slideAutoAdvance as bannerAutoAdvance, nextSlide as nextBanner } from './slides.js';

/** What the card row is built from; each part is null when the role may not read it or it has not loaded. */
export interface HeroCardInput {
  offerPick: ProductCard | null;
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
  wish: {
    count: number;
    first: { id: string | null; name: string; photo: { id: string } | null };
  } | null;
}

export type HeroCard =
  | { key: 'offers'; title: 'Offers for you'; product: ProductCard }
  | {
      key: 'deliveries';
      title: 'Deliveries';
      awaiting: number;
      out: number;
      /** The latest day goods left (a past fact; never a day they will come: Ruling 92). */
      lastDispatched: string | null;
    }
  | { key: 'buyAgain'; title: 'Buy it again'; product: ProductCard }
  | { key: 'due'; title: 'Outstanding due'; dueThisWeek: string; overdue: string }
  | { key: 'orders'; title: 'Your orders'; waiting: number }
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
 * The white cards over the banner's foot, in order, each only with data (Ruling 407): Offers for
 * you, Deliveries (invoices of the last 30 days not yet delivered), Buy it again (the latest
 * bought product), Outstanding due (overdue plus due within 7 days, from open documents only),
 * Your orders (awaiting approval; never which approval), Wish List (the first wished product).
 */
export function heroCards(d: HeroCardInput): HeroCard[] {
  const out: HeroCard[] = [];
  if (d.offerPick) out.push({ key: 'offers', title: 'Offers for you', product: d.offerPick });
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
  }
  const again = d.boughtBefore?.find((p) => p.photo !== null) ?? d.boughtBefore?.[0];
  if (again) out.push({ key: 'buyAgain', title: 'Buy it again', product: again });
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
  }
  if (d.ordersWaiting !== null && d.ordersWaiting > 0)
    out.push({ key: 'orders', title: 'Your orders', waiting: d.ordersWaiting });
  if (d.wish && d.wish.count > 0) out.push({ key: 'wish', title: 'Wish List', ...d.wish });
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
 * The shortcut row (Ruling 407), in order, for what this person may open: Brand offers, Bundles,
 * New launches, Wish List, Buy again, Orders, Outstanding, Letters, Shop by brand.
 */
export function shortcutsFor(may: {
  catalogue: boolean;
  orders: boolean;
  outstanding: boolean;
  letters: boolean;
}): Shortcut[] {
  const out: Shortcut[] = [];
  if (may.catalogue)
    out.push(
      { key: 'offers', label: 'Brand offers' },
      { key: 'bundles', label: 'Bundles' },
      { key: 'new', label: 'New launches' },
      { key: 'wishlist', label: 'Wish List' },
      { key: 'bought', label: 'Buy again' },
    );
  if (may.orders) out.push({ key: 'orders', label: 'Orders' });
  if (may.outstanding) out.push({ key: 'outstanding', label: 'Outstanding' });
  if (may.letters) out.push({ key: 'letters', label: 'Letters' });
  // owner 24-11: "Shop by brand" wrapped to two lines under its circle; "Brands" fits one
  if (may.catalogue) out.push({ key: 'brands', label: 'Brands' });
  return out;
}
