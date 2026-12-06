/**
 * Local development only: a synthetic SC-2 catalogue feed (docs/catalogue-contract.md), so the
 * Shop, product pages and Home rails have something to show without Sales Connect. Nothing here
 * is real: the brands are made-up names, the models are invented codes, the prices are round
 * figures, and every photo is a placeholder drawn from SVG (a neutral silhouette per item group
 * plus the brand and model text). Real product photos are never generated or committed.
 *
 * Writes, under the output directory (default `.dev-data/catalogue/` at the repo root,
 * git-ignored), what FixtureCatalogueSource reads:
 *   feed.json            the v1 feed (about 240 items, 12 listed brands, 13 listed groups,
 *                        plus a few disabled / unlisted items the sync must drop)
 *   offers.json          the SC-2 offers feed (plan 7, docs/offers-contract.md): made-up brand
 *                        offers and bundles over those items, plus a few the sync must drop
 *   schemes.json         the GroNext Schemes feed (docs/schemes-contract.md): demo schemes of every
 *                        kind for the three dev firms (price support, buy X get Y with blocks
 *                        done and one waiting for GroNext's reward choice, target slabs, a paused
 *                        scheme, one ending soon, an ended one, a return), plus one the sync drops
 *   settings.json        the notification settings feed (docs/notify-settings-contract.md): every
 *                        type on, amounts off, no quiet hours, a daily broadcast cap of 2
 *   broadcasts.json      the broadcasts feed: a Home notice, a product, a brand and a scheme
 *                        notice, an announcement push (ann:) and a letter push (let:), for the
 *                        three dev firms, plus one the sync drops (a price in its text)
 *   team.json            the SC-6 team feed (plan 9, docs/team-issues-contract.md): made-up
 *                        salesperson and territory-owner NAMES for the three dev firms (never a
 *                        phone number), plus a card code the portal has not activated
 *   photos/<code>/<n>.png  the placeholder photos the feed's items name
 *
 * The story: IT (laptops, desktops, monitors, keyboards and mice, printers), CE (LED TVs, air
 * conditioners, soundbars), SDA (refrigerators, washing machines, microwaves, mixer grinders)
 * and one "Other" group (never stored by the worker: Ruling 280); a handful at NLC 0 (price on
 * request); creation dates spread over two years with about 15 in the last 60 days ("New
 * launches"). Deterministic for a given `today`.
 *
 *   node scripts/dev-catalogue-fixtures.ts [--out <dir>] [--today YYYY-MM-DD]
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import type {
  CatalogueFeed,
  FeedBundle,
  FeedOffer,
  FeedOfferLine,
  FeedScheme,
  FeedSchemeProgress,
  FeedSchemeSlab,
  BroadcastsFeed,
  OffersFeed,
  SchemesFeed,
  SettingsFeed,
  TeamFeed,
} from '@mygronext/shared';

/** `.dev-data/catalogue/` at the repo root (git-ignored), beside the account fixtures. */
export const DEFAULT_CATALOGUE_OUT = resolve(
  fileURLToPath(new URL('../../../.dev-data/catalogue', import.meta.url)),
);

type Feed = CatalogueFeed;
type FeedItem = Feed['items'][number];

const DAY_MS = 86_400_000;
const addDays = (iso: string, days: number): string =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

// ---------------------------------------------------------------- brands and groups (made up)

/** code, name, model prefix. Invented names; not any real company's. */
const BRANDS: readonly [string, string, string][] = [
  ['AURELON', 'Aurelon', 'AU'],
  ['BRIVEX', 'Brivex', 'BX'],
  ['CALQUIN', 'Calquin', 'CQ'],
  ['DRAVONA', 'Dravona', 'DV'],
  ['ELMSTRAD', 'Elmstrad', 'EL'],
  ['FENWYN', 'Fenwyn', 'FW'],
  ['GLIMORA', 'Glimora', 'GM'],
  ['HEXLEY', 'Hexley', 'HX'],
  ['ISTRAVA', 'Istrava', 'IS'],
  ['JORVANE', 'Jorvane', 'JV'],
  ['KELVIX', 'Kelvix', 'KX'],
  ['LUMORA', 'Lumora', 'LM'],
];

type Shape =
  | 'laptop'
  | 'desktop'
  | 'monitor'
  | 'keyboard'
  | 'printer'
  | 'tv'
  | 'ac'
  | 'soundbar'
  | 'fridge'
  | 'washer'
  | 'microwave'
  | 'mixer'
  | 'cable';

interface Group {
  code: string;
  name: string;
  category: string | null;
  shape: Shape;
  brands: string[];
  count: number;
  /** Rupees, GST-inclusive. */
  price: [number, number];
  warranty: string;
  title: (pick: <T>(xs: readonly T[]) => T) => string;
}

const GROUPS: readonly Group[] = [
  {
    code: 'LAPTOP',
    name: 'Laptops',
    category: 'IT',
    shape: 'laptop',
    brands: ['AURELON', 'BRIVEX', 'CALQUIN', 'HEXLEY'],
    count: 34,
    price: [32_000, 1_45_000],
    warranty: '1 year onsite',
    title: (pick) =>
      `Laptop ${pick(['i3', 'i5', 'i7', 'Ryzen 5', 'Ryzen 7'])} ${pick([8, 16, 32])}GB ${pick([256, 512, 1024])}GB SSD ${pick(['14"', '15.6"', '16"'])}`,
  },
  {
    code: 'DESKTOP',
    name: 'Desktops',
    category: 'IT',
    shape: 'desktop',
    brands: ['AURELON', 'CALQUIN', 'HEXLEY'],
    count: 18,
    price: [28_000, 95_000],
    warranty: '3 years onsite',
    title: (pick) =>
      `Desktop Tower ${pick(['i3', 'i5', 'i7'])} ${pick([8, 16])}GB ${pick([512, 1024])}GB SSD`,
  },
  {
    code: 'MONITOR',
    name: 'Monitors',
    category: 'IT',
    shape: 'monitor',
    brands: ['BRIVEX', 'GLIMORA', 'HEXLEY'],
    count: 22,
    price: [7_500, 42_000],
    warranty: '3 years',
    title: (pick) =>
      `Monitor ${pick(['21.5"', '24"', '27"', '32"'])} ${pick(['FHD IPS', 'QHD IPS', '4K UHD'])} ${pick([75, 100, 144])}Hz`,
  },
  {
    code: 'KEYBOARD-MOUSE',
    name: 'Keyboards & Mice',
    category: 'IT',
    shape: 'keyboard',
    brands: ['BRIVEX', 'FENWYN'],
    count: 16,
    price: [450, 6_500],
    warranty: '1 year',
    title: (pick) =>
      `${pick(['Wireless', 'USB'])} ${pick(['Keyboard', 'Mouse', 'Keyboard and Mouse Combo'])}`,
  },
  {
    code: 'PRINTER',
    name: 'Printers',
    category: 'IT',
    shape: 'printer',
    brands: ['CALQUIN', 'FENWYN'],
    count: 12,
    price: [9_000, 48_000],
    warranty: '1 year',
    title: (pick) =>
      `${pick(['Ink Tank', 'Laser'])} Printer ${pick(['Print only', 'Print Scan Copy'])} ${pick(['USB', 'Wi-Fi'])}`,
  },
  {
    code: 'LED-TV',
    name: 'LED TVs',
    category: 'CE',
    shape: 'tv',
    brands: ['DRAVONA', 'GLIMORA', 'JORVANE', 'LUMORA'],
    count: 30,
    price: [11_000, 1_60_000],
    warranty: '1 year + 1 year on panel',
    title: (pick) =>
      `LED TV ${pick(['32"', '43"', '50"', '55"', '65"', '75"'])} ${pick(['HD Ready', 'Full HD Smart', '4K UHD Smart', 'QLED 4K Smart'])}`,
  },
  {
    code: 'AC',
    name: 'Air Conditioners',
    category: 'CE',
    shape: 'ac',
    brands: ['DRAVONA', 'ISTRAVA', 'KELVIX'],
    count: 22,
    price: [28_000, 68_000],
    warranty: '1 year, 5 years on compressor',
    title: (pick) =>
      `Split AC ${pick(['1.0', '1.5', '2.0'])} Ton ${pick(['3 Star', '5 Star'])} ${pick(['Inverter', 'Inverter Convertible'])}`,
  },
  {
    code: 'SOUNDBAR',
    name: 'Soundbars',
    category: 'CE',
    shape: 'soundbar',
    brands: ['JORVANE', 'LUMORA'],
    count: 12,
    price: [4_500, 32_000],
    warranty: '1 year',
    title: (pick) =>
      `Soundbar ${pick(['2.0', '2.1', '3.1', '5.1'])} Channel ${pick([80, 120, 160, 300])}W`,
  },
  {
    code: 'FRIDGE',
    name: 'Refrigerators',
    category: 'SDA',
    shape: 'fridge',
    brands: ['ELMSTRAD', 'ISTRAVA', 'KELVIX'],
    count: 24,
    price: [14_000, 98_000],
    warranty: '1 year, 10 years on compressor',
    title: (pick) =>
      `Refrigerator ${pick([190, 240, 340, 465, 580])}L ${pick(['Single Door', 'Double Door Frost Free', 'Side by Side'])}`,
  },
  {
    code: 'WASHER',
    name: 'Washing Machines',
    category: 'SDA',
    shape: 'washer',
    brands: ['ELMSTRAD', 'KELVIX'],
    count: 20,
    price: [12_000, 58_000],
    warranty: '2 years, 10 years on motor',
    title: (pick) =>
      `Washing Machine ${pick([6, 7, 8, 9])}kg ${pick(['Top Load', 'Front Load', 'Semi Automatic'])}`,
  },
  {
    code: 'MICROWAVE',
    name: 'Microwave Ovens',
    category: 'SDA',
    shape: 'microwave',
    brands: ['ELMSTRAD', 'FENWYN'],
    count: 12,
    price: [6_000, 22_000],
    warranty: '1 year',
    title: (pick) =>
      `Microwave Oven ${pick([20, 23, 28, 32])}L ${pick(['Solo', 'Grill', 'Convection'])}`,
  },
  {
    code: 'MIXER',
    name: 'Mixer Grinders',
    category: 'SDA',
    shape: 'mixer',
    brands: ['ELMSTRAD', 'FENWYN', 'ISTRAVA'],
    count: 12,
    price: [2_200, 9_500],
    warranty: '2 years',
    title: (pick) => `Mixer Grinder ${pick([500, 750, 1000])}W ${pick([3, 4])} Jars`,
  },
  {
    code: 'CABLES',
    name: 'Cables & Adapters',
    category: 'Accessories',
    shape: 'cable',
    brands: ['BRIVEX', 'FENWYN'],
    count: 6,
    price: [250, 2_400],
    warranty: '6 months',
    title: (pick) =>
      `${pick(['HDMI Cable', 'USB-C Adapter', 'Power Extension'])} ${pick(['1.5m', '3m', '5m'])}`,
  },
];

// ---------------------------------------------------------------- placeholder photos

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A neutral silhouette per group: grey shapes on a light ground, nothing photographic. */
function silhouette(shape: Shape): string {
  const f = 'fill="#9aa3ad"';
  const d = 'fill="#6b7480"';
  switch (shape) {
    case 'laptop':
      return `<rect x="210" y="170" width="380" height="250" rx="12" ${d}/><rect x="228" y="188" width="344" height="214" ${f}/><path d="M150 430h500l-40 40H190z" ${d}/>`;
    case 'desktop':
      return `<rect x="300" y="130" width="200" height="360" rx="14" ${d}/><circle cx="400" cy="200" r="16" ${f}/><rect x="330" y="260" width="140" height="10" ${f}/><rect x="330" y="290" width="140" height="10" ${f}/>`;
    case 'monitor':
      return `<rect x="150" y="140" width="500" height="290" rx="10" ${d}/><rect x="166" y="156" width="468" height="258" ${f}/><rect x="385" y="430" width="30" height="50" ${d}/><rect x="320" y="480" width="160" height="14" rx="7" ${d}/>`;
    case 'keyboard':
      return `<rect x="130" y="300" width="420" height="140" rx="14" ${d}/>${Array.from({ length: 24 }, (_, i) => `<rect x="${148 + (i % 12) * 33}" y="${318 + Math.floor(i / 12) * 40}" width="26" height="30" rx="4" ${f}/>`).join('')}<ellipse cx="620" cy="360" rx="44" ry="66" ${d}/>`;
    case 'printer':
      return `<rect x="200" y="250" width="400" height="190" rx="16" ${d}/><rect x="270" y="180" width="260" height="80" ${f}/><rect x="260" y="400" width="280" height="70" ${f}/>`;
    case 'tv':
      return `<rect x="110" y="150" width="580" height="330" rx="8" ${d}/><rect x="124" y="164" width="552" height="302" ${f}/><path d="M200 480l-30 40h30l30-40zM600 480l30 40h-30l-30-40z" ${d}/>`;
    case 'ac':
      return `<rect x="130" y="230" width="540" height="170" rx="40" ${d}/><rect x="170" y="350" width="460" height="16" rx="8" ${f}/><circle cx="620" cy="275" r="8" ${f}/>`;
    case 'soundbar':
      return `<rect x="100" y="330" width="600" height="90" rx="45" ${d}/>${Array.from({ length: 10 }, (_, i) => `<circle cx="${180 + i * 50}" cy="375" r="12" fill="#9aa3ad"/>`).join('')}`;
    case 'fridge':
      return `<rect x="270" y="90" width="260" height="440" rx="18" ${d}/><rect x="270" y="250" width="260" height="8" ${f}/><rect x="495" y="140" width="12" height="70" rx="6" ${f}/><rect x="495" y="290" width="12" height="90" rx="6" ${f}/>`;
    case 'washer':
      return `<rect x="230" y="120" width="340" height="400" rx="20" ${d}/><rect x="230" y="120" width="340" height="70" rx="20" ${f}/><circle cx="400" cy="350" r="115" ${f}/><circle cx="400" cy="350" r="80" ${d}/>`;
    case 'microwave':
      return `<rect x="150" y="200" width="500" height="260" rx="18" ${d}/><rect x="180" y="230" width="330" height="200" rx="10" ${f}/><circle cx="590" cy="270" r="18" ${f}/><circle cx="590" cy="340" r="18" ${f}/>`;
    case 'mixer':
      return `<path d="M330 150h140l-20 210h-100z" ${f}/><rect x="300" y="360" width="200" height="140" rx="20" ${d}/><circle cx="400" cy="430" r="22" ${f}/>`;
    case 'cable':
      return `<path d="M180 400c120-200 320 120 440-80" stroke="#6b7480" stroke-width="18" fill="none"/><rect x="140" y="390" width="80" height="44" rx="6" ${d}/><rect x="580" y="300" width="80" height="44" rx="6" ${d}/>`;
  }
}

function photoSvg(shape: Shape, brand: string, model: string, view: number): string {
  const ground = ['#eef1f4', '#f4f1ec', '#ecf2ef'][view % 3]!;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800">
<rect width="800" height="800" fill="${ground}"/>
<g transform="translate(0 ${view === 0 ? 40 : 60}) scale(${view === 0 ? 1 : 0.92})">${silhouette(shape)}</g>
<text x="400" y="640" text-anchor="middle" font-family="sans-serif" font-size="40" font-weight="700" fill="#3d4550">${esc(brand)}</text>
<text x="400" y="690" text-anchor="middle" font-family="sans-serif" font-size="30" fill="#59626e">${esc(model)}</text>
<text x="400" y="760" text-anchor="middle" font-family="sans-serif" font-size="18" fill="#8a929c">Placeholder image (development data)</text>
</svg>`;
}

// ---------------------------------------------------------------- the feed

export interface DevCatalogue {
  feed: Feed;
  /** ref -> the SVG to render for it. */
  photos: Map<string, string>;
}

/** The synthetic feed for `today` and the photos it names (pure; nothing is written). */
export function devCatalogue(today: string): DevCatalogue {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error('today must be YYYY-MM-DD');
  const r = rng(606);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const brandName = new Map(BRANDS.map(([code, name]) => [code, name]));
  const prefix = new Map(BRANDS.map(([code, , p]) => [code, p]));
  const items: FeedItem[] = [];
  const photos = new Map<string, string>();
  let n = 0;
  let fresh = 0;

  const add = (
    g: Pick<Group, 'code' | 'shape' | 'price' | 'warranty' | 'title'>,
    brand: string,
    o: Partial<FeedItem> = {},
  ): void => {
    n++;
    const code = `CAT-${String(n).padStart(4, '0')}`;
    const model = `${prefix.get(brand) ?? 'XX'}-${g.code.slice(0, 2)}${String(100 + Math.floor(r() * 900))}${pick(['', 'A', 'B', 'N', 'S'])}`;
    // About 15 items are new (created in the last 60 days); the rest spread over two years.
    const isNew = fresh < 15 && r() < 0.075;
    if (isNew) fresh++;
    const createdOn = addDays(
      today,
      -(isNew ? 1 + Math.floor(r() * 55) : 70 + Math.floor(r() * 650)),
    );
    const [lo, hi] = g.price;
    const nlc = Math.round((lo + r() * (hi - lo)) / 10) * 10 - 10;
    const priced = addDays(createdOn, Math.floor(r() * 30));
    const nlcFrom = priced > today ? today : priced;
    const views = n % 9 === 0 ? 0 : n % 5 === 0 ? 3 : n % 3 === 0 ? 2 : 1;
    const refs: string[] = [];
    for (let v = 0; v < views; v++) {
      const ref = `${code.toLowerCase()}/${v + 1}.png`;
      refs.push(ref);
      photos.set(ref, photoSvg(g.shape, brandName.get(brand) ?? brand, model, v));
    }
    items.push({
      code,
      name: g.title(pick),
      model,
      partNo: r() < 0.8 ? `${model}-${String(Math.floor(r() * 9000) + 1000)}` : null,
      warranty: g.warranty,
      brand,
      group: g.code,
      displayStatus: 'Enabled',
      createdOn,
      nlc,
      nlcFrom,
      photos: refs,
      ...o,
    });
  };

  for (const g of GROUPS) for (let i = 0; i < g.count; i++) add(g, g.brands[i % g.brands.length]!);
  // Price on request (NLC 0) on a handful.
  for (const i of [4, 41, 77, 133, 170, 205]) {
    const it = items[i];
    if (it) Object.assign(it, { nlc: 0, nlcFrom: null });
  }
  // What the sync must drop: disabled items, an unlisted group, an unlisted brand.
  const laptop = GROUPS[0]!;
  add(laptop, 'AURELON', { displayStatus: 'Disabled' });
  add(laptop, 'HEXLEY', { displayStatus: 'Disabled' });
  add({ ...laptop, code: 'SERVICE-SPARES' }, 'CALQUIN', { group: 'SERVICE-SPARES' });
  add(laptop, 'DORMANT', { brand: 'DORMANT' });

  const feed: Feed = {
    v: 1,
    generatedAt: `${today}T03:00:00Z`,
    // Fixture photos are files, not URLs: the fixture source accepts only this host name.
    photoHost: 'local',
    brands: [
      ...BRANDS.map(([code, name]) => ({ code, name, listed: true })),
      { code: 'DORMANT', name: 'Dormant Brand', listed: false },
    ],
    groups: [
      ...GROUPS.map((g) => ({ code: g.code, name: g.name, listed: true, category: g.category })),
      { code: 'SERVICE-SPARES', name: 'Service Spares', listed: false, category: 'IT' },
    ],
    items,
  };
  return { feed, photos };
}

// ---------------------------------------------------------------- offers and bundles (plan 7)

const benefit = (o: Partial<FeedOfferLine>): FeedOfferLine => ({
  appliesTo: 'brand',
  items: [],
  group: null,
  upiCashback: null,
  upiNote: null,
  cardCashback: null,
  cardCashbackPct: null,
  cardLabel: null,
  emiType: null,
  emiTenures: null,
  banks: null,
  minBill: null,
  slabCashback: null,
  maxAmount: null,
  benefitText: null,
  lineFrom: null,
  lineTo: null,
  ...o,
});

/**
 * Made-up brand offers and bundles over the synthetic catalogue (plan 7). Shown: a dozen live
 * offers across IT, CE and SDA (group, brand and item lines; card, UPI, EMI, slab, exchange) and
 * six live bundles. Dropped by the sync: an offer not ticked for partners, an expired one and
 * one whose text holds a link; a bundle not ticked and an expired one. One scheduled offer is
 * stored but not shown until it starts. Pure; deterministic for a given `today`.
 */
export function devOffers(today: string, feed: Feed): OffersFeed {
  const from = addDays(today, -10);
  const to = (d: number) => addDays(today, d);
  const items = (brand: string, group: string) =>
    feed.items.filter(
      (i) => i.brand === brand && i.group === group && i.displayStatus === 'Enabled',
    );
  const offer = (
    code: string,
    brand: string,
    category: FeedOffer['category'],
    title: string,
    offerType: FeedOffer['offerType'],
    validTo: string,
    lines: FeedOfferLine[],
    o: Partial<FeedOffer> = {},
  ): FeedOffer => ({
    code: `BO-DEV-${code}`,
    brand,
    category,
    title,
    offerType,
    audience: 'customers',
    status: 'Live',
    validFrom: from,
    validTo,
    partnerNote: null,
    lines,
    ...o,
  });
  const offers: FeedOffer[] = [
    offer(
      '001',
      'AURELON',
      'IT',
      'Festive card cashback on Aurelon laptops',
      'card_cashback',
      to(4),
      [
        benefit({
          appliesTo: 'group',
          group: 'LAPTOP',
          cardCashback: 3000,
          cardLabel: 'Credit cards',
          banks: 'Bank One, Bank Two',
          minBill: 45000,
        }),
        benefit({
          appliesTo: 'group',
          group: 'LAPTOP',
          cardCashback: 1500,
          cardLabel: 'Debit cards',
          banks: 'Bank One',
          minBill: 45000,
        }),
      ],
      { partnerNote: 'Tell customers paying by card. The bank credits the cashback.' },
    ),
    offer('002', 'HEXLEY', 'IT', 'Hexley UPI cashback on every product', 'upi_cashback', to(20), [
      benefit({ upiCashback: 1000, upiNote: 'On UPI payments of the full bill', minBill: 20000 }),
    ]),
    offer('003', 'BRIVEX', 'IT', 'No-cost EMI on Brivex monitors', 'emi', to(25), [
      benefit({
        appliesTo: 'group',
        group: 'MONITOR',
        emiType: 'no_cost',
        emiTenures: '3, 6, 9',
        banks: 'Bank One, Bank Three',
      }),
    ]),
    offer(
      '004',
      'CALQUIN',
      'IT',
      'Calquin launch cashback on two laptops',
      'card_cashback',
      to(12),
      [
        benefit({
          appliesTo: 'items',
          items: items('CALQUIN', 'LAPTOP')
            .slice(0, 2)
            .map((i) => i.code),
          cardCashbackPct: 7.5,
          maxAmount: 4000,
          cardLabel: 'Credit cards',
        }),
      ],
    ),
    offer('005', 'DRAVONA', 'CE', 'Big screen days on Dravona TVs', 'card_cashback', to(9), [
      benefit({
        appliesTo: 'group',
        group: 'LED-TV',
        cardCashbackPct: 10,
        maxAmount: 6000,
        cardLabel: 'Credit cards',
        banks: 'Bank Two',
      }),
      benefit({ appliesTo: 'group', group: 'LED-TV', emiType: 'no_cost', emiTenures: '6, 9, 12' }),
    ]),
    offer(
      '006',
      'GLIMORA',
      'CE',
      'Glimora TV exchange support for partners',
      'exchange',
      to(30),
      [
        benefit({
          appliesTo: 'group',
          group: 'LED-TV',
          benefitText: 'Extra exchange value on any old TV, credited to the partner',
          slabCashback: 2000,
        }),
      ],
      { audience: 'partners' },
    ),
    offer('007', 'KELVIX', 'CE', 'Kelvix summer AC cashback', 'card_cashback', to(40), [
      benefit({
        appliesTo: 'group',
        group: 'AC',
        slabCashback: 2500,
        minBill: 35000,
        banks: 'Bank One, Bank Two, Bank Three',
      }),
      benefit({
        appliesTo: 'group',
        group: 'AC',
        slabCashback: 4000,
        minBill: 50000,
        banks: 'Bank One, Bank Two, Bank Three',
      }),
    ]),
    offer('008', 'JORVANE', 'CE', 'Jorvane soundbar EMI', 'emi', to(15), [
      benefit({ appliesTo: 'group', group: 'SOUNDBAR', emiType: 'low_cost', emiTenures: '3, 6' }),
    ]),
    offer(
      '009',
      'ELMSTRAD',
      'SDA',
      'Elmstrad refrigerator weekend cashback',
      'card_cashback',
      to(18),
      [
        benefit({
          appliesTo: 'group',
          group: 'FRIDGE',
          cardCashback: 2000,
          cardLabel: 'Credit and debit cards',
          lineFrom: from,
          lineTo: to(2),
        }),
        benefit({
          appliesTo: 'group',
          group: 'FRIDGE',
          cardCashback: 1200,
          cardLabel: 'Credit and debit cards',
          lineFrom: to(3),
          lineTo: to(18),
        }),
      ],
    ),
    offer('010', 'ISTRAVA', 'SDA', 'Istrava kitchen UPI offer', 'upi_cashback', to(22), [
      benefit({ appliesTo: 'group', group: 'MIXER', upiCashback: 300 }),
    ]),
    offer('011', 'KELVIX', 'SDA', 'Kelvix washing machine no-cost EMI', 'emi', to(35), [
      benefit({
        appliesTo: 'group',
        group: 'WASHER',
        emiType: 'no_cost',
        emiTenures: '3, 6, 9, 12',
        banks: 'Bank Two, Bank Three',
      }),
    ]),
    offer('012', 'FENWYN', 'SDA', 'Fenwyn microwave combo benefit', 'other', to(28), [
      benefit({
        appliesTo: 'group',
        group: 'MICROWAVE',
        benefitText: 'Free baking tray set from Fenwyn with every convection model',
      }),
    ]),
    // Not shown: GroNext's own note says "scheme" (a brand's text may, Ruling 337), already
    // over, a link in the text (dropped by the sync), and one that starts next month (stored,
    // shown from its first day).
    offer(
      '090',
      'AURELON',
      'IT',
      'Aurelon note with a GroNext scheme',
      'other',
      to(10),
      [benefit({ benefitText: 'Internal' })],
      { partnerNote: 'Part of the GroNext dealer scheme' },
    ),
    offer(
      '091',
      'BRIVEX',
      'IT',
      'Brivex offer that ended',
      'upi_cashback',
      to(-1),
      [benefit({ upiCashback: 500 })],
      { validFrom: to(-30) },
    ),
    offer('092', 'LUMORA', 'CE', 'Lumora offer with a link', 'other', to(10), [
      benefit({ benefitText: 'See www.lumora.example for details' }),
    ]),
    offer(
      '093',
      'DRAVONA',
      'CE',
      'Dravona new year cashback',
      'card_cashback',
      to(60),
      [benefit({ cardCashback: 5000 })],
      { status: 'Scheduled', validFrom: to(40) },
    ),
  ];

  const bundle = (
    code: string,
    main: string | undefined,
    addOns: FeedBundle['addOns'],
    o: Partial<FeedBundle> = {},
  ): FeedBundle[] =>
    main === undefined
      ? []
      : [
          {
            code: `SB-DEV-${code}`,
            mainItem: main,
            validFrom: from,
            validTo: null,
            showToPartners: true,
            addOns,
            ...o,
          },
        ];
  const bag = [{ item: 'ACC-BAG-156', name: 'Laptop backpack 15.6"', units: 1 }];
  const bundles: FeedBundle[] = [
    ...bundle('01', items('AURELON', 'LAPTOP')[0]?.code, bag),
    ...bundle('02', items('BRIVEX', 'LAPTOP')[0]?.code, bag),
    ...bundle('03', items('HEXLEY', 'LAPTOP')[1]?.code, [
      ...bag,
      { item: 'ACC-MOUSE-W', name: 'Wireless mouse', units: 1 },
    ]),
    ...bundle('04', items('CALQUIN', 'DESKTOP')[0]?.code, [
      { item: 'ACC-KBM-W', name: 'Wireless keyboard and mouse', units: 1 },
    ]),
    ...bundle(
      '05',
      items('DRAVONA', 'LED-TV')[0]?.code,
      [{ item: 'ACC-WALL-32', name: 'Wall mount kit', units: 1 }],
      { validTo: to(30) },
    ),
    ...bundle('06', items('ISTRAVA', 'FRIDGE')[0]?.code, [
      { item: 'ACC-STAB-1', name: 'Voltage stabiliser', units: 1 },
    ]),
    // Not shown: not ticked, and over.
    ...bundle('90', items('AURELON', 'LAPTOP')[1]?.code, bag, { showToPartners: false }),
    ...bundle('91', items('BRIVEX', 'LAPTOP')[1]?.code, bag, {
      validFrom: to(-40),
      validTo: to(-2),
    }),
  ];
  return { v: 1, kind: 'offers', generatedAt: `${today}T03:00:00Z`, offers, bundles };
}

/**
 * The SC-6 team feed for the dev firms (plan 9). Names only, all made up: C-DEV-0001 has a
 * territory with an IT owner (CE falls back to the salesperson, SDA is not bought: the desk);
 * C-DEV-0002 has a salesperson and no territory map; C-DEV-0003 has nobody (desks only).
 * C-DEV-0099 is not a portal firm and is ignored. No issues: their status comes from Sales
 * Connect once a report has been pushed.
 */
export function devTeam(today: string): TeamFeed {
  return {
    v: 1,
    kind: 'team',
    generatedAt: `${today}T03:00:00Z`,
    firms: [
      {
        cardCode: 'C-DEV-0001',
        territory: 'Sample West',
        buys: ['IT', 'CE'],
        salesPerson: { name: 'Asha Sample' },
        territoryOwners: { IT: { name: 'Ravi Sample' }, CE: null, SDA: null },
        issues: [],
      },
      {
        cardCode: 'C-DEV-0002',
        territory: null,
        buys: ['CE', 'SDA'],
        salesPerson: { name: 'Kiran Sample' },
        territoryOwners: null,
        issues: [],
      },
      {
        cardCode: 'C-DEV-0003',
        territory: null,
        buys: ['IT'],
        salesPerson: null,
        territoryOwners: null,
        issues: [],
      },
      {
        cardCode: 'C-DEV-0099',
        territory: 'Sample East',
        buys: ['IT'],
        salesPerson: { name: 'Dev Nobody' },
        territoryOwners: null,
        issues: [],
      },
    ],
  };
}

// ---------------------------------------------------------------- schemes (GroNext Schemes)

const slab = (o: Partial<FeedSchemeSlab>): FeedSchemeSlab => ({
  from_qty: null,
  to_qty: null,
  from_value: null,
  support_per_unit: null,
  block_size: null,
  free_qty: null,
  free_item_code: null,
  free_item_name: null,
  reward_options: [],
  cn_amount: null,
  reward_text: null,
  ...o,
});

/**
 * Made-up schemes over the synthetic catalogue for the three dev firms (C-DEV-0001..3), covering
 * every screen: price support, buy X get Y (blocks done, one waiting for GroNext's reward choice,
 * one chosen), target slabs by value and by units, a paused scheme, one ending in 2 days with a
 * gap, an ended one, a return and an adjustment. SCH-DEV-090 carries a link in a term, which the
 * sync must drop. Pure; deterministic for a given `today`.
 */
export function devSchemes(today: string, feed: Feed): SchemesFeed {
  const to = (d: number) => addDays(today, d);
  const pool = (brand: string | null, group: string, n = 12): FeedItem[] =>
    feed.items
      .filter(
        (i) =>
          i.group === group &&
          i.displayStatus === 'Enabled' &&
          (brand === null || i.brand === brand),
      )
      .slice(0, n);
  const codes = (xs: FeedItem[]) => xs.map((i) => i.code);
  const base = {
    brand: null,
    category: null,
    letter_url: null,
    limit: { scope: 'none' as const, qty: null, counts: 'units' as const },
    photos: [],
  };
  const laptops = pool('AURELON', 'LAPTOP');
  const tvs = pool(null, 'LED-TV');
  const washers = pool(null, 'WASHER');
  const acs = pool(null, 'AC');
  const fridges = pool(null, 'FRIDGE');
  const tv = tvs[0] as FeedItem;
  const terms = ['Counts by order date', 'Returns in the period are taken off'];
  const schemes: FeedScheme[] = [
    {
      ...base,
      code: 'SCH-DEV-001',
      title: 'Aurelon laptops: special support on every unit',
      kind: 'price_support',
      status: 'active',
      brand: 'AURELON',
      category: 'IT',
      valid_from: to(-10),
      valid_to: to(20),
      terms: [...terms, 'Support is given on the bill'],
      items: codes(laptops),
      slabs: [slab({ support_per_unit: 1000 })],
    },
    {
      ...base,
      code: 'SCH-DEV-002',
      title: 'LED TV: buy 6, get 1 free',
      kind: 'buy_x_get_y',
      status: 'active',
      category: 'CE',
      valid_from: to(-15),
      valid_to: to(15),
      terms: [...terms, 'The free piece is added to the order that completes a block'],
      items: codes(tvs),
      slabs: [
        slab({
          block_size: 6,
          free_qty: 1,
          free_item_code: tv.code,
          free_item_name: tv.name,
          reward_options: ['cn', 'free', 'trip'],
          cn_amount: 12000,
          reward_text: `1 free ${tv.name} or ₹12,000 credit note`,
        }),
      ],
    },
    {
      ...base,
      code: 'SCH-DEV-003',
      title: 'Washing machines: reach ₹5,00,000 and earn a credit note',
      kind: 'target_slab',
      status: 'active',
      category: 'SDA',
      valid_from: to(-20),
      valid_to: to(25),
      terms,
      items: codes(washers),
      slabs: [
        slab({ from_value: 500000, cn_amount: 10000, reward_text: '₹10,000 credit note' }),
        slab({ from_value: 1000000, cn_amount: 25000, reward_text: '₹25,000 credit note' }),
        slab({ from_value: 2000000, cn_amount: 60000, reward_text: '₹60,000 credit note' }),
      ],
    },
    {
      ...base,
      code: 'SCH-DEV-004',
      title: 'Air conditioners: sell 20, earn a trip or ₹30,000',
      kind: 'target_slab',
      status: 'active',
      category: 'CE',
      valid_from: to(-28),
      valid_to: to(2),
      terms,
      items: codes(acs),
      slabs: [
        slab({ from_qty: 10, to_qty: 19, cn_amount: 12000, reward_text: '₹12,000 credit note' }),
        slab({
          from_qty: 20,
          reward_options: ['cn', 'trip'],
          cn_amount: 30000,
          reward_text: 'A trip or ₹30,000 credit note',
        }),
      ],
    },
    {
      ...base,
      code: 'SCH-DEV-005',
      title: 'Refrigerators: special support on every unit',
      kind: 'price_support',
      status: 'paused',
      category: 'SDA',
      valid_from: to(-5),
      valid_to: to(30),
      terms,
      items: codes(fridges),
      slabs: [slab({ support_per_unit: 750 })],
    },
    {
      ...base,
      code: 'SCH-DEV-006',
      title: 'Washing machines: buy 4, get 1 free (ended)',
      kind: 'buy_x_get_y',
      status: 'active',
      category: 'SDA',
      valid_from: to(-45),
      valid_to: to(-5),
      terms,
      limit: { scope: 'per_partner', qty: 2, counts: 'orders' },
      items: codes(washers),
      slabs: [
        slab({
          block_size: 4,
          free_qty: 1,
          free_item_code: (washers[0] as FeedItem).code,
          free_item_name: (washers[0] as FeedItem).name,
          reward_options: ['cn', 'free'],
          cn_amount: 18000,
          reward_text: 'A free washing machine or ₹18,000 credit note',
        }),
      ],
    },
    {
      ...base,
      code: 'SCH-DEV-090',
      title: 'Dropped by the sync',
      kind: 'price_support',
      status: 'active',
      valid_from: to(-1),
      valid_to: to(10),
      terms: ['See https://example.test/scheme for details'],
      items: codes(laptops.slice(0, 2)),
      slabs: [slab({ support_per_unit: 500 })],
    },
  ];
  const stamp = `${today}T06:00:00Z`;
  const row = (
    card: string,
    scheme: string,
    o: Partial<FeedSchemeProgress> = {},
  ): FeedSchemeProgress => ({
    card_code: card,
    scheme_code: scheme,
    units: 0,
    value: 0,
    current_slab: null,
    next_gap_units: null,
    next_gap_value: null,
    blocks_done: 0,
    blocks_waiting_choice: 0,
    earned_amount: 0,
    on_hold_amount: 0,
    adjusted_amount: 0,
    reward_choice: null,
    settled: false,
    updated_at: stamp,
    lines: [],
    ...o,
  });
  const line = (
    d: number,
    doc: string,
    units: number,
    effect: FeedSchemeProgress['lines'][number]['effect'],
    amount: number | null = null,
  ) => ({ date: to(d), doc, units, effect, amount });
  const [c1, c2, c3] = ['C-DEV-0001', 'C-DEV-0002', 'C-DEV-0003'] as const;
  const progress: FeedSchemeProgress[] = [
    // price support: a lot, a little, nothing yet
    row(c1, 'SCH-DEV-001', {
      units: 9,
      value: 540000,
      lines: [line(-8, 'IN 20041', 5, 'counted'), line(-3, 'IN 20077', 4, 'counted')],
    }),
    row(c2, 'SCH-DEV-001', {
      units: 2,
      value: 118000,
      lines: [line(-2, 'IN 20090', 2, 'counted')],
    }),
    row(c3, 'SCH-DEV-001'),
    // buy 6 get 1: c1 has 2 blocks done and one waiting for GroNext's choice; c2 chose a credit
    // note and had a return; c3 nothing yet
    row(c1, 'SCH-DEV-002', {
      units: 14,
      value: 812000,
      current_slab: 1,
      next_gap_units: 4,
      blocks_done: 2,
      blocks_waiting_choice: 1,
      earned_amount: 12000,
      reward_choice: null,
      lines: [
        line(-12, 'IN 19980', 6, 'counted'),
        line(-12, 'IN 19980', 1, 'free_piece'),
        line(-6, 'IN 20033', 6, 'counted'),
        line(-6, 'IN 20033', 0, 'earned', 12000),
        line(-1, 'IN 20105', 2, 'counted'),
      ],
    }),
    row(c2, 'SCH-DEV-002', {
      units: 5,
      value: 301000,
      current_slab: 1,
      next_gap_units: 1,
      blocks_done: 1,
      earned_amount: 8000,
      adjusted_amount: -4000,
      reward_choice: 'cn',
      lines: [
        line(-10, 'IN 19990', 6, 'counted'),
        line(-10, 'IN 19990', 0, 'earned', 12000),
        line(-4, 'GR 3012', -1, 'returned'),
        line(-4, 'GR 3012', 0, 'adjusted', -4000),
      ],
    }),
    row(c3, 'SCH-DEV-002'),
    // target by value
    row(c1, 'SCH-DEV-003', {
      units: 7,
      value: 612000,
      current_slab: 1,
      next_gap_value: 388000,
      earned_amount: 10000,
      lines: [line(-9, 'IN 20001', 4, 'counted'), line(-2, 'IN 20088', 3, 'counted')],
    }),
    row(c2, 'SCH-DEV-003', { units: 1, value: 64000, next_gap_value: 436000 }),
    // target by units, ending in 2 days with a gap of 2
    row(c1, 'SCH-DEV-004', {
      units: 18,
      value: 990000,
      current_slab: 1,
      next_gap_units: 2,
      earned_amount: 12000,
      lines: [line(-14, 'IN 19900', 10, 'counted'), line(-3, 'IN 20060', 8, 'counted')],
    }),
    // paused
    row(c1, 'SCH-DEV-005', {
      units: 3,
      value: 150000,
      lines: [line(-4, 'IN 20070', 3, 'counted')],
    }),
    row(c2, 'SCH-DEV-005'),
    // ended
    row(c1, 'SCH-DEV-006', {
      units: 8,
      value: 400000,
      blocks_done: 2,
      earned_amount: 36000,
      reward_choice: 'cn',
      settled: true,
      lines: [line(-30, 'IN 19500', 8, 'counted'), line(-6, 'IN 19999', 0, 'earned', 36000)],
    }),
    // the dropped one
    row(c1, 'SCH-DEV-090'),
  ];
  return { v: 1, generated_at: stamp, schemes, progress };
}

/** The settings feed of a fresh Sales Connect: every type on, amounts off, no quiet hours. */
export function devSettings(today: string): SettingsFeed {
  const kinds = [
    'invoice',
    'credit_note',
    'receipt',
    'dispatched',
    'delivered',
    'order',
    'issue',
    'offer',
    'launch',
    'letter',
    'announcement',
    'broadcast',
    'scheme_new',
    'scheme_reward',
    'scheme_reward_confirmed',
    'scheme_ending',
  ] as const;
  return {
    v: 1,
    generated_at: `${today}T03:00:00Z`,
    notification_types: kinds.map((kind) => ({
      kind,
      push: true,
      in_app: true,
      show_amounts: false,
    })),
    quiet_hours: null,
    broadcast_daily_cap: 2,
    contact: null,
  };
}

/**
 * Made-up broadcasts for the three dev firms. Due now and valid for a day, so a run of the local
 * stack shows them in the Notifications list (and in the fake push inbox). One carries a price,
 * which the sync must drop. Deterministic for a given `today`.
 */
export function devBroadcasts(today: string, feed: Feed): BroadcastsFeed {
  const at = (h: number) =>
    new Date(Date.parse(`${today}T00:00:00Z`) + h * 3_600_000).toISOString();
  const cards = ['C-DEV-0001', 'C-DEV-0002', 'C-DEV-0003'];
  const item = feed.items.find((i) => i.displayStatus === 'Enabled');
  const base = { send_at: at(-6), expires_at: at(30), card_codes: cards };
  return {
    v: 1,
    generated_at: at(3),
    broadcasts: [
      {
        ...base,
        id: 'BCN-DEV-0001',
        title: 'Orders cut-off today',
        text: 'Orders placed after 6 PM are processed on the next working day.',
        opens: { kind: 'home', ref: null },
      },
      {
        ...base,
        id: 'BCN-DEV-0002',
        title: 'Festive pick',
        text: 'Have a look at this product before the festive rush.',
        opens: { kind: 'product', ref: item?.code ?? 'NONE' },
      },
      {
        ...base,
        id: 'BCN-DEV-0003',
        title: 'Aurelon store',
        text: 'See everything Aurelon in one place.',
        opens: { kind: 'brand', ref: 'AURELON' },
      },
      {
        ...base,
        id: 'BCN-DEV-0004',
        title: 'LED TV scheme',
        text: 'Buy 6, get 1 free. See how close you are.',
        opens: { kind: 'scheme', ref: 'SCH-DEV-002' },
      },
      {
        ...base,
        id: 'ann:ANN-DEV-0001',
        title: 'Holiday notice',
        text: 'The warehouse is closed on Sunday.',
        opens: { kind: 'home', ref: null },
      },
      {
        ...base,
        id: 'let:LET-DEV-0001',
        title: 'New letter',
        text: 'A letter from GroNext is ready to read.',
        opens: { kind: 'letter', ref: 'LET-DEV-0001' },
      },
      {
        ...base,
        id: 'BCN-DEV-0090',
        title: 'Dropped by the sync',
        text: 'Pay ₹5,000 today.',
        opens: null,
      },
    ],
  };
}

/** Writes `<out>/feed.json`, `<out>/offers.json`, `<out>/schemes.json`, `<out>/team.json` and `<out>/photos/**`. */
export async function writeDevCatalogue(out: string, today: string): Promise<Feed> {
  const { feed, photos } = devCatalogue(today);
  await rm(join(out, 'photos'), { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  for (const [ref, svg] of photos) {
    const file = join(out, 'photos', ref);
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer());
  }
  await writeFile(join(out, 'feed.json'), `${JSON.stringify(feed, null, 1)}\n`);
  await writeFile(join(out, 'offers.json'), `${JSON.stringify(devOffers(today, feed), null, 1)}\n`);
  await writeFile(
    join(out, 'schemes.json'),
    `${JSON.stringify(devSchemes(today, feed), null, 1)}\n`,
  );
  await writeFile(join(out, 'settings.json'), `${JSON.stringify(devSettings(today), null, 1)}\n`);
  await writeFile(
    join(out, 'broadcasts.json'),
    `${JSON.stringify(devBroadcasts(today, feed), null, 1)}\n`,
  );
  await writeFile(join(out, 'team.json'), `${JSON.stringify(devTeam(today), null, 1)}\n`);
  // Ruling 525: the fake Sales Connect contact feed. The store reviewer switch is off; set
  // "enabled": true and an "until" date here to try the reviewer sign-in locally.
  await writeFile(
    join(out, 'contact.json'),
    `${JSON.stringify({ v: 1, phone: null, reviewLogin: { enabled: false, until: null } }, null, 1)}\n`,
  );
  return feed;
}

// ---------------------------------------------------------------- CLI

function istToday(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { out: { type: 'string' }, today: { type: 'string' } },
  });
  const out = resolve(values.out ?? DEFAULT_CATALOGUE_OUT);
  const today = values.today ?? istToday();
  const feed = await writeDevCatalogue(out, today);
  console.log(`dev-catalogue-fixtures: wrote ${feed.items.length} items for ${today} to ${out}`);
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main().catch((err: unknown) => {
    console.error(`dev-catalogue-fixtures: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
