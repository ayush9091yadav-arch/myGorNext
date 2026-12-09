import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { BRAND_VIEW_FIRM_ID, type Me } from '@mygronext/shared';
import { rnMock } from './rn-shim';

vi.mock('react-native', () => ({
  ...rnMock(),
  ScrollView: 'ScrollView',
  TextInput: 'TextInput',
  BackHandler: { addEventListener: () => ({ remove: () => undefined }) },
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('react-native-svg', () => ({ default: 'Svg', Path: 'Path', Rect: 'Rect' }));
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { apiBaseUrl: 'https://my.gronext.in' } } },
}));
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'W',
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));
vi.mock('../src/session', () => ({ useSession: () => ({ logout: async () => true }) }));
vi.mock('../src/shop/ShopTab', () => ({ ShopTab: 'ShopTab' }));
vi.mock('../src/shop/BrandLogo', () => ({ BrandLogo: 'BrandLogo' }));
vi.mock('../src/shop/ShopScreens', () => ({ ShopSearch: 'ShopSearch' }));
vi.mock('../src/shop/ui', () => ({ PhotoAuth: { Provider: 'PhotoAuth' } }));
vi.mock('../src/offline/OfflineBar', () => ({ OfflineBar: 'OfflineBar' }));
vi.mock('../src/brand/BrandHomePage', () => ({ BrandHomePage: 'BrandHomePage' }));

/* Owner 08-12-2026: brand logins in the app. Synthetic brands and names. */

const bv = await import('../src/brand/brandView');
const bh = await import('../src/brand/BrandHome');

const view = {
  brands: [
    { code: 'LUM', name: 'Lumen', slug: 'lumen' },
    { code: 'VEX', name: 'Vexa', slug: 'vexa' },
  ],
  prices: true,
};
const me = {
  displayName: 'Brand Person',
  mobileLast4: '0000',
  mobile: '+910000000000',
  firm: { id: BRAND_VIEW_FIRM_ID, name: 'Lumen, Vexa', code: 'BRAND' },
  role: 'viewer',
  firms: [],
  newDevice: null,
  features: { deliveries: false, messages: false, ordering: false, push: false },
  brandView: view,
} as unknown as Me;

describe('brand view: the reads it may ask', () => {
  it('the catalogue reads of the brand screens are allowed', () => {
    for (const p of [
      '/me',
      '/catalogue/products',
      '/catalogue/products?q=laptop&sort=price_asc',
      '/catalogue/products/7b000000-0000-4000-8000-000000000001',
      '/catalogue/products/7b000000-0000-4000-8000-000000000001/similar',
      '/catalogue/brands/lumen?group=laptops',
      '/catalogue/photos/abc?size=thumb&fit=trim',
      '/catalogue/brand-art/lumen.webp',
      '/catalogue/offers?brand=lumen',
      '/catalogue/offers/0f5a6b7c-8d9e-4f01-a234-56789abcdef0',
    ])
      expect(bv.brandPathAllowed(p), p).toBe(true);
  });

  it('every store read is left unasked in a brand login, and asked in a store login', () => {
    const store = [
      '/catalogue/home',
      '/catalogue/home/recent',
      '/catalogue/home/hero',
      '/catalogue/searches',
      '/wishlist',
      '/schemes?tab=active',
      '/schemes/for-item/x',
      '/letters',
      '/home/credit',
      '/orders',
      '/documents',
      '/team',
      '/cart',
      '/notifications',
      '/me/devices',
    ];
    bv.setBrandView(null);
    for (const p of store) expect(bv.gatePath(p), p).toBe(p);
    bv.setBrandView(view);
    try {
      for (const p of store) expect(bv.gatePath(p), p).toBeNull();
      expect(bv.gatePath('/catalogue/products')).toBe('/catalogue/products');
      expect(bv.gatePath(null)).toBeNull();
    } finally {
      bv.setBrandView(null);
    }
  });

  it('prices show as for a price role only when the server says so', () => {
    expect(bv.brandDisplayRole(view)).toBe('purchaser');
    expect(bv.brandDisplayRole({ ...view, prices: false })).toBe('viewer');
  });
});

describe('brand view: the reduced app', () => {
  it('the landing has only the search, the brands and Log out', () => {
    const m = bh.brandLanding(me, view);
    expect(m.sections).toEqual(['search', 'brands', 'logout']);
    expect(m.brands).toEqual([
      { slug: 'lumen', name: 'Lumen' },
      { slug: 'vexa', name: 'Vexa' },
    ]);
  });

  it('a search opens the product list for the words; empty does nothing', () => {
    expect(bh.searchRoute('  inverter ac ')).toEqual({
      name: 'products',
      query: { q: 'inverter ac' },
    });
    expect(bh.searchRoute('   ')).toBeNull();
  });

  it('the brand app reuses the store screens: the store search, photo bearer and ShopTab; no own search UI', () => {
    const home = readFileSync(join(__dirname, '../src/brand/BrandHome.tsx'), 'utf8');
    expect(home).toContain('<ShopSearch');
    expect(home).toContain('PhotoAuth.Provider');
    expect(home).toContain('<ShopTab');
    expect(home).not.toContain('TextInput');
    // Owner 09-12-2026: Log out is inside "Your login", never beside the search box
    expect(home).toContain('accessibilityLabel="Your login"');
    expect(home.indexOf('label="Log out"')).toBeGreaterThan(home.indexOf('function LoginSheet'));
    expect(home.indexOf('label="Log out"')).toBeLessThan(home.indexOf('export function BrandHome'));
    const page = readFileSync(join(__dirname, '../src/brand/BrandHomePage.tsx'), 'utf8');
    for (const part of [
      'BannerCarousel',
      'ShortcutRowView',
      'CategoryTiles',
      'QuadRow',
      'RailSheet',
      'OfferTile',
      'SkeletonHero',
      'ErrorState',
    ])
      expect(page).toContain(part);
  });

  it('the app opens BrandHome for a brand login, never the store Home', () => {
    const app = readFileSync(join(__dirname, '../src/App.tsx'), 'utf8');
    expect(app).toMatch(/if \(brand !== null\) return <BrandHome/);
    expect(app.indexOf('setBrandView(brand)')).toBeLessThan(app.indexOf('<BrandHome'));
    const home = readFileSync(join(__dirname, '../src/brand/BrandHome.tsx'), 'utf8');
    // no tab bar, cart, orders, documents, account pages or schemes in the brand app
    for (const word of ['tabsFor', 'Cart', 'Orders', 'Documents', 'Schemes', 'Wishlist', 'Letters'])
      expect(home).not.toContain(word);
  });

  it('the product page hides the store-only parts in a brand login', () => {
    const src = readFileSync(join(__dirname, '../src/shop/ProductScreen.tsx'), 'utf8');
    expect(src).toContain('{!brand && <WishButton');
    expect(src).toContain('{!brand && <ShareProductButton');
    expect(src).toContain('{!brand && <RecentlyViewed');
    expect(src).toMatch(/!brand && \{ onScheme: nav\.scheme, onReport/);
  });
});
