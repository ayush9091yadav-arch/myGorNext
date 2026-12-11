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
vi.mock('../src/account/HomeScreen', () => ({ HomeScreen: 'HomeScreen' }));
vi.mock('../src/account/TabBar', () => ({ TabBar: 'TabBar' }));
vi.mock('../src/nav/StackView', () => ({ TabFade: 'TabFade' }));
vi.mock('../src/brand/BrandFeeds', () => ({ BrandFeeds: 'BrandFeeds' }));
vi.mock('../src/brand/BrandYou', () => ({ BrandYou: 'BrandYou' }));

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

  it('the brand app is the store app: its Home, Shop, search and tab bar; no screen layout of its own for them', () => {
    const home = readFileSync(join(__dirname, '../src/brand/BrandHome.tsx'), 'utf8');
    // Owner 09-12-2026: "same as store Home": the store's own Home component, not a copy
    expect(home).toContain("import { HomeScreen } from '../account/HomeScreen'");
    expect(home).toContain('<HomeScreen');
    expect(home).toContain('<ShopSearch');
    expect(home).toContain('PhotoAuth.Provider');
    expect(home).toContain('<ShopTab');
    expect(home).toContain('<TabBar');
    expect(home).not.toContain('TextInput');
    expect(bh.BRAND_TABS).toEqual(['home', 'shop', 'account']);
    // no bell and no Log out beside the search box: Log out is at the foot of You
    expect(home).not.toMatch(/BellButton|Log out"/);
    const you = readFileSync(join(__dirname, '../src/brand/BrandYou.tsx'), 'utf8');
    expect(you).toContain('LOGOUT_LINK');
    // the feeds draw nothing: they only hand brand-scoped data to the store screens
    const feeds = readFileSync(join(__dirname, '../src/brand/BrandFeeds.tsx'), 'utf8');
    expect(feeds).not.toMatch(/<(View|Text|ScrollView|Sheet)\b/);
    for (const path of ["'/catalogue/home'", 'HOME_HERO_PATH', 'SEARCHES_PATH', "'/team'"])
      expect(feeds).not.toContain(path);
  });

  it('the store Home leaves a store’s own parts out in a brand login', () => {
    const hero = readFileSync(join(__dirname, '../src/home/HomeHero.tsx'), 'utf8');
    expect(hero).toContain('const qh = brand ? qhBrand : qhStore;');
    // Home preview (11-12-2026): the hero is the slides only (no cards, no shortcut row)
    expect(hero).not.toMatch(/HeroCardsView|ShortcutRowView/);
    const page = readFileSync(join(__dirname, '../src/account/HomeScreen.tsx'), 'utf8');
    expect(page).toContain('{!brand && <TeamSheet');
    const shop = readFileSync(join(__dirname, '../src/shop/ShopScreens.tsx'), 'utf8');
    expect(shop).toContain('return isBrandView() ? b : q;');
  });

  it('a store-only Shop screen is never opened from a brand login', () => {
    expect(bh.brandRouteAllowed({ name: 'bought' })).toBe(false);
    expect(bh.brandRouteAllowed({ name: 'explain', offer: 'x' })).toBe(false);
    for (const r of [
      { name: 'shop' },
      { name: 'products', query: {} },
      { name: 'product', id: 'p' },
      { name: 'brand', slug: 'lumen' },
      { name: 'offers', filter: {} },
      { name: 'offer', id: 'o' },
    ] as const)
      expect(bh.brandRouteAllowed(r), r.name).toBe(true);
    const home = readFileSync(join(__dirname, '../src/brand/BrandHome.tsx'), 'utf8');
    expect(home).toContain('if (!brandRouteAllowed(r)) return;');
  });

  it('a login with no brand yet gets a plain empty state on Home and Shop, never a blank page', () => {
    const home = readFileSync(join(__dirname, '../src/brand/BrandHome.tsx'), 'utf8');
    expect(home).toContain('const none = view.brands.length === 0;');
    expect(home).toMatch(/\{none \? \(\s*<BrandEmpty \/>/);
    expect(home).toContain("{tab === 'shop' && none && <BrandEmpty />}");
    // nothing to search then
    expect(home).toContain("const searchOnTop = !none && (tab === 'home' || tab === 'shop');");
  });

  it('You lists the brands as rows that say where they go; no made-up product count', () => {
    const you = readFileSync(join(__dirname, '../src/brand/BrandYou.tsx'), 'utf8');
    expect(you).toContain('yourBrandRows(view.brands)');
    expect(you).toContain('accessibilityLabel={b.label}');
    expect(you).not.toContain('count: 1');
    expect(you).toContain('view.brands.length > 0 &&');
  });

  it('the Home banner is shorter in a brand login (no cards sit over its foot); a store\u2019s is as before', () => {
    const hero = readFileSync(join(__dirname, '../src/home/Hero.tsx'), 'utf8');
    expect(hero).toContain('export const BANNER_BARE_CUT = 96;');
    expect(hero).toContain('const height = bannerHeight(art, bare);');
    const hh = readFileSync(join(__dirname, '../src/home/HomeHero.tsx'), 'utf8');
    // home hero redesign (11-12): every Home shows the rounded slides; a brand has no cards
    expect(hh).toContain('<HeroSlides');
    expect(hh).not.toContain('SkeletonHeroCards');
  });

  it('the app opens BrandHome for a brand login, never the store shell', () => {
    const app = readFileSync(join(__dirname, '../src/App.tsx'), 'utf8');
    expect(app).toMatch(/if \(brand !== null\) return <BrandHome/);
    expect(app.indexOf('setBrandView(brand)')).toBeLessThan(app.indexOf('<BrandHome'));
    const home = readFileSync(join(__dirname, '../src/brand/BrandHome.tsx'), 'utf8');
    // no cart, orders, documents, schemes, Wish List or letters in the brand app
    for (const word of ['tabsFor', 'Cart', 'Orders', 'Documents', 'Schemes', 'Wishlist', 'Letters'])
      expect(home).not.toContain(word);
  });

  it('the product page hides the store-only parts in a brand login', () => {
    const src = readFileSync(join(__dirname, '../src/shop/ProductScreen.tsx'), 'utf8');
    // product page redesign (owner 11-12-2026): share and the heart sit in the top bar
    expect(src).toContain('onShare={p && !brand ? () => setSharing(true) : undefined}');
    expect(src).toContain('productId={p && !brand ? p.id : undefined}');
    expect(src).toContain('{!brand && <RecentlyViewed');
    expect(src).toMatch(/\{\.\.\.\(!brand && \{\s+onScheme: nav\.scheme,/);
    expect(src).toMatch(/\{p && !brand && \(\s+<Pressable[\s\S]{0,200}setReporting\(true\)/);
  });
});
