import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  Product as ProductSchema,
  explainOffers,
  type Offer,
  type OfferBenefit,
  type Product,
  type ProductOffer,
} from '@mygronext/shared';
import { rnMock } from './rn-shim';

vi.mock('react-native', () => ({
  ...rnMock(),
  ScrollView: 'ScrollView',
  TextInput: 'TextInput',
  Share: { share: vi.fn() },
  useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Path: 'Path',
  Rect: 'Rect',
  Circle: 'Circle',
  Image: 'SvgImage',
  Text: 'SvgText',
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { apiBaseUrl: 'https://my.gronext.in' } } },
}));
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'W',
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));
vi.mock('expo-file-system', () => ({ Directory: class {}, File: class {}, Paths: { cache: {} } }));
vi.mock('expo-sharing', () => ({ shareAsync: vi.fn() }));

const ui = await import('../src/shop/ui');
const ps = await import('../src/shop/ProductScreen');
const os = await import('../src/shop/OffersScreens');
const xs = await import('../src/shop/ExplainScreen');
const sm = await import('../src/shop/model');
const b64 = await import('../src/shop/base64');
const sec = await import('../src/security/screens');
const u = await import('../src/usage');

/** Ruling 416 on the phone: "Explain to customer". */
const LEAVES = new Set<unknown>([ui.Photo, ui.ClampedName, ui.SpecText]);
interface El {
  type: unknown;
  props: Record<string, unknown> & { children?: unknown };
}
function expand(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(expand);
  if (!node || typeof node !== 'object' || !('props' in node)) return node;
  const el = node as El;
  if (typeof el.type === 'function' && !LEAVES.has(el.type))
    return expand((el.type as (p: object) => unknown)(el.props));
  return { ...el, props: { ...el.props, children: expand(el.props.children) } };
}
function all(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((n) => all(n, out));
  else if (node && typeof node === 'object' && 'props' in node) {
    out.push(node as El);
    all((node as El).props.children, out);
  }
  return out;
}
const textOf = (node: unknown): string => {
  const parts: string[] = [];
  const go = (n: unknown) => {
    if (typeof n === 'string' || typeof n === 'number') parts.push(String(n));
    else if (Array.isArray(n)) n.forEach(go);
    else if (n && typeof n === 'object' && 'props' in n) go((n as El).props.children);
  };
  go(node);
  return parts.join(' ');
};
const render = (c: unknown, props: object): unknown =>
  expand(createElement(c as never, props as never) as ReactElement);
const pressable = (tree: unknown, label: string) =>
  all(tree).find(
    (e) =>
      e.type === 'Pressable' &&
      (e.props.accessibilityLabel === label || textOf(e.props.children).includes(label)),
  );

const line = (x: Partial<OfferBenefit>): OfferBenefit => ({
  appliesTo: { kind: 'brand' },
  upiCashback: null,
  upiNote: null,
  cardCashback: null,
  cardCashbackPct: null,
  cardLabel: 'Bank cashback',
  emiType: null,
  emiTenures: null,
  banks: 'Axis Bank, HDFC Bank, SBI Card',
  minBill: null,
  slabCashback: null,
  maxAmount: null,
  benefitText: null,
  validTo: '2026-11-30',
  ...x,
});
const OID = '0f5a6b7c-8d9e-4f01-a234-56789abcdef0';
const hp: ProductOffer = {
  id: OID,
  brand: { slug: 'hp', name: 'HP' },
  category: 'IT',
  title: 'Welcome Winter Offer',
  type: 'card_cashback',
  audience: 'customers',
  headline: 'Up to ₹4,000 cashback',
  validFrom: '2026-11-16',
  validTo: '2026-12-15',
  lines: [
    line({ cardCashback: '1500.00', minBill: '39999.00' }),
    line({ cardCashback: '2500.00', minBill: '59999.00' }),
    line({ cardCashback: '4000.00', minBill: '89999.00' }),
  ],
};
const partners: ProductOffer = {
  ...hp,
  id: '1f5a6b7c-8d9e-4f01-a234-56789abcdef0',
  audience: 'partners',
  lines: [line({ banks: null, benefitText: 'Dealer incentive ₹700 a unit' })],
};
const product: Product = ProductSchema.parse({
  id: '7b0e8f0a-0f4b-4a54-9d0f-1a2b3c4d5e6f',
  name: 'HP Victus 15 Gaming Laptop',
  brand: 'HP',
  model: 'VICTUS-15',
  photo: { id: '9b0e8f0a-0f4b-4a54-9d0f-1a2b3c4d5e6f' },
  price: { amountInclGst: '58123.45', from: '2026-11-01' },
  isBestseller: false,
  isBack: false,
  isNew: false,
  bundle: null,
  offerCount: 2,
  partNo: null,
  warranty: null,
  category: 'IT',
  group: { slug: 'laptops', name: 'Laptops' },
  photos: [],
  offers: [hp, partners],
});
const view = (x: { price?: string; showPrice?: boolean; showFirm?: boolean } = {}) =>
  explainOffers({
    offers: [hp, partners],
    product: { name: product.name, photo: product.photo },
    sellingPrice: x.price ?? '',
    showPrice: x.showPrice ?? false,
    firmName: 'Shree Traders',
    showFirm: x.showFirm ?? true,
  });
const body = (x: { price?: string; showPrice?: boolean; showFirm?: boolean } = {}, h = {}) =>
  render(xs.ExplainBody, {
    v: view(x),
    price: x.price ?? '',
    showPrice: x.showPrice ?? false,
    showFirm: x.showFirm ?? true,
    msg: '',
    onPrice: () => {},
    onShowPrice: () => {},
    onShowFirm: () => {},
    onShareImage: () => {},
    onShareText: () => {},
    ...h,
  });

describe('Ruling 416: the entry points', () => {
  it('the product page offers have "Explain to customer", opening the explainer for the product', () => {
    const onOpen = vi.fn();
    const tree = render(ps.ProductOffers, { p: product, role: 'owner', onOpen, open: true });
    const b = pressable(tree, 'Explain to customer');
    expect(b).toBeDefined();
    (b?.props.onPress as () => void)();
    expect(onOpen).toHaveBeenCalledWith({ name: 'explain', product: product.id });
  });

  it('none when the product has only a partner-only offer', () => {
    const tree = render(ps.ProductOffers, {
      p: { ...product, offers: [partners] },
      role: 'owner',
      onOpen: () => {},
    });
    expect(pressable(tree, 'Explain to customer')).toBeUndefined();
  });

  it('the offer page has it for a customer offer, not for a partner-only one', () => {
    const open = vi.fn();
    const o: Offer = { ...hp, note: null, productCount: 3 };
    const tree = render(os.OfferView, { o, products: undefined, role: 'owner', nav: { open } });
    (pressable(tree, 'Explain to customer')?.props.onPress as () => void)();
    expect(open).toHaveBeenCalledWith({ name: 'explain', offer: OID });
    const p = render(os.OfferView, {
      o: { ...o, audience: 'partners' },
      products: undefined,
      role: 'owner',
      nav: { open },
    });
    expect(pressable(p, 'Explain to customer')).toBeUndefined();
  });

  it('a brand login never sees the link (the explainer is a store\u2019s selling tool) and reads "Customer offers", "For customers"', async () => {
    const bv = await import('../src/brand/brandView');
    const o: Offer = { ...hp, note: null, productCount: 3 };
    bv.setBrandView({ brands: [{ code: 'LUM', name: 'Lumen', slug: 'lumen' }], prices: true });
    try {
      const onOpen = vi.fn();
      const tree = render(ps.ProductOffers, { p: product, role: 'purchaser', onOpen, open: true });
      expect(pressable(tree, 'Explain to customer')).toBeUndefined();
      expect(textOf(tree)).toContain(`Customer offers (${product.offers.length})`);
      expect(textOf(tree)).not.toContain('Offers for your customer');
      const page = render(os.OfferView, {
        o,
        products: undefined,
        role: 'purchaser',
        nav: { open: onOpen },
      });
      expect(pressable(page, 'Explain to customer')).toBeUndefined();
      expect(textOf(page)).toContain('For customers');
      expect(textOf(page)).not.toContain('For your customers');
    } finally {
      bv.setBrandView(null);
    }
    // a store login is as before
    const store = render(os.OfferView, {
      o,
      products: undefined,
      role: 'owner',
      nav: { open: vi.fn() },
    });
    expect(pressable(store, 'Explain to customer')).toBeDefined();
    expect(textOf(store)).toContain('For your customers');
  });

  it('a Shop route with its Back label, and a protected Shop screen', () => {
    const r = { name: 'explain', product: product.id } as const;
    expect(sm.push([sm.SHOP_ROOT], r)).toEqual([sm.SHOP_ROOT, r]);
    expect(sm.backLabel(r, 'shop')).toBe('Explain to customer');
    expect(sec.protectedScreenFor('shop', null, 'explain')).toBe('shop');
  });
});

describe('Ruling 416: the screen', () => {
  it('the dealer part, then the customer card in plain words', () => {
    const tree = body();
    const t = textOf(tree);
    expect(t).toContain('Only you see this part');
    expect(t).toContain('HP Victus 15 Gaming Laptop');
    // the offer as a row: "Pay with", bank chips (named for the screen reader), the slab table
    expect(t).toContain('Pay with');
    for (const x of ['Bill from', '₹39,999', '₹1,500', '₹59,999', '₹2,500', '₹89,999', '₹4,000'])
      expect(t.replace(/BILL FROM/, 'Bill from')).toContain(x);
    const labels = all(tree).flatMap((e) =>
      e.type === 'Image' && e.props.accessibilityLabel ? [String(e.props.accessibilityLabel)] : [],
    );
    expect(labels).toEqual(['Axis Bank', 'HDFC Bank', 'SBI Card']);
    expect(t).toContain('Valid till 30 Nov 2026');
    expect(t).toContain('Offer by HP. Terms by the brand and bank apply.');
    expect(t).toContain('Ask at Shree Traders');
    expect(t).not.toContain('incentive');
    const input = all(tree).find((e) => e.type === 'TextInput');
    expect(input?.props.accessibilityLabel).toBe('Your selling price ₹');
    expect(input?.props.keyboardType).toBe('decimal-pad');
  });

  it('a typed price: the dealer note and the slab for this bill; the price only with the tick', () => {
    const t = textOf(body({ price: '65000' }));
    expect(t).toContain('At your price, the customer gets ₹2,500 cashback.');
    // the slab for this bill is tagged, not repeated as a bar
    expect(t.match(/Applies at your price/g)).toHaveLength(1);
    expect(t).not.toContain('For this bill');
    expect(t).not.toContain('65,000');
    const shown = body({ price: '65000', showPrice: true });
    expect(textOf(shown)).toContain('Our price');
    expect(textOf(shown)).toContain('₹65,000');
    const tick = pressable(shown, 'Show my price');
    expect(tick?.props.accessibilityState).toEqual({ checked: true });
    expect(textOf(body({ showFirm: false }))).not.toContain('Shree Traders');
  });

  it('no GroNext price and no "Buy for", whatever is typed', () => {
    for (const x of [{}, { price: '95000', showPrice: true }, { price: '20000' }]) {
      const t = textOf(body(x));
      expect(t).not.toMatch(/58,123|58123|buy for|net price|effective|you pay/i);
    }
  });

  it('Share and Share text call their actions', () => {
    const img = vi.fn();
    const txt = vi.fn();
    const tree = body({}, { onShareImage: img, onShareText: txt });
    (pressable(tree, 'Share')?.props.onPress as () => void)();
    (pressable(tree, 'Share text')?.props.onPress as () => void)();
    expect([img.mock.calls.length, txt.mock.calls.length]).toEqual([1, 1]);
  });

  it('opening and sharing are recorded per offer explained (Ruling 398)', () => {
    u.usage.wipe();
    xs.recordExplain('offer_explain_view', view().offerIds);
    xs.recordExplain('offer_explain_share', view().offerIds);
    expect(u.usage.pending().map((e) => `${e.kind}:${e.subjectId}`)).toEqual([
      `offer_explain_view:${OID}`,
      `offer_explain_share:${OID}`,
    ]);
    u.usage.wipe();
  });
});

describe('Ruling 416: the image card', () => {
  it('lays out the customer card (never the dealer note), logos and slabs in order', () => {
    const v = view({ price: '65000' });
    const L = xs.explainCardLayout(v, true, true);
    const text = L.ops.flatMap((o) => (o.t === 'text' ? [o.text] : [])).join(' ');
    expect(text).toContain('HP Victus 15 Gaming Laptop');
    expect(text).toContain('Applies at your price');
    expect(text).toContain('₹2,500');
    expect(text).toContain('Ask at Shree Traders');
    expect(text).not.toMatch(/At your price|65,000|58,123|For this bill/);
    const slots = L.ops.flatMap((o) => (o.t === 'image' ? [o.slot] : []));
    expect(slots).toEqual(expect.arrayContaining(['photo', 'bank']));
    expect(L.height).toBeGreaterThan(700);
    // y only grows for the text lines of the card, left to right within the card
    for (const o of L.ops) if (o.t === 'text') expect(o.x).toBeLessThanOrEqual(xs.CARD_W);
    expect(
      xs.explainCardLayout(v, false).ops.some((o) => o.t === 'image' && o.slot === 'photo'),
    ).toBe(false);
  });

  it('the SVG draws those lines, the bank logos and the photo when there is one', () => {
    const v = view();
    const tree = render(xs.ExplainCardSvg, { v, photo: 'data:image/jpeg;base64,AAAA' });
    const texts = all(tree).filter((e) => e.type === 'SvgText');
    expect(texts.map((e) => textOf(e.props.children)).join(' ')).toContain(
      'Valid till 30 Nov 2026',
    );
    const imgs = all(tree).filter((e) => e.type === 'SvgImage');
    expect(imgs.length).toBe(4); // the photo and three bank logos
    const none = render(xs.ExplainCardSvg, { v, photo: null });
    expect(all(none).filter((e) => e.type === 'SvgImage').length).toBe(3);
  });

  it('base64 both ways (the photo in, the PNG out), no library', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 128, 64, 7]);
    for (let n = 0; n <= bytes.length; n++) {
      const part = bytes.slice(0, n);
      const enc = b64.bytesToBase64(part);
      expect(enc).toBe(Buffer.from(part).toString('base64'));
      expect([...b64.base64ToBytes(enc)]).toEqual([...part]);
    }
    expect([...b64.base64ToBytes('data:image/png;base64,AAEC')]).toEqual([0, 1, 2]);
  });

  it('the PNG goes through the PDF cache folder (Ruling 219), the one file with file access', () => {
    const src = readFileSync(join(import.meta.dirname, '../src/shop/ExplainScreen.tsx'), 'utf8');
    expect(src).not.toMatch(/expo-file-system|expo-sharing/);
    expect(src).toMatch(/import \{ shareImage \} from '\.\.\/account\/pdf'/);
    // The typed price never leaves the screen: nothing here posts or stores it.
    expect(src).not.toMatch(/apiPost|queryCache|SecureStore/);
  });
});
