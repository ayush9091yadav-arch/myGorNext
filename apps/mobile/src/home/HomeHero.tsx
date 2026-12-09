import { useMayBuy } from '../ordering/context';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useContentWidth, useHeroWidth, useRightInset } from '../ui/useLayout';
import {
  BANNER_ASPECT,
  BANNER_CARD_OVERLAP,
  CatalogueHome,
  WishlistResponse,
  DocumentsResponse,
  HOME_HERO_PATH,
  HomeHero as HomeHeroResponse,
  OutstandingResponse,
  ProductsResponse,
  can,
  productsPath,
  heroCards,
  openSplit,
  shortcutsFor,
  type BannerTarget,
  type HeroCard,
  type HomeBanner,
  type Me,
  type OrderSummary,
  type Shortcut,
} from '@mygronext/shared';
import { documentsPath, type Dest } from '../account/model';
import { useAccountQuery } from '../account/useAccountQuery';
import { useBrandHero, useBrandView } from '../brand/brandView';
import { orderingApi } from '../ordering/api';
import type { ShopRoute } from '../shop/model';
import { recordUsage } from '../usage';
import { SkeletonHero, SkeletonHeroCards } from '../ui/Skeleton';
import {
  BannerCarousel,
  HeroCardsView,
  ShortcutRowView,
  bannerHeight,
  type ShortcutTile,
} from './Hero';

/** Where a banner opens on the phone (a Shop screen). */
export function bannerRoute(t: BannerTarget): ShopRoute {
  switch (t.type) {
    case 'offer':
      return { name: 'offer', id: t.id };
    case 'offers':
      return { name: 'offers', filter: t.brand ? { brand: t.brand } : {} };
    case 'brand':
      return { name: 'products', query: { brand: t.slug } };
    case 'category':
      return { name: 'products', query: { category: t.code } };
    case 'product':
      return { name: 'product', id: t.id };
    case 'bundles':
      return { name: 'products', query: { has: 'bundle' } };
    case 'new':
      return { name: 'products', query: { new: '1' } };
    case 'letter':
      // opened by the Home screen's letter opener (openBanner); the Shop has no letter screen
      return { name: 'shop' };
  }
}

/**
 * Ruling 433 (review point 80; amends Ruling 424): every shortcut is an icon, Buy again and Wish
 * List too, so the row is one family. The firm's own products show in the slider, the cards and
 * the rails, where they are large enough to read.
 */
export function shortcutPhotos(): Partial<Record<Shortcut['key'], string | null>> {
  return { bought: null, wishlist: null };
}

/**
 * The rich Home's top on the phone (Ruling 419): shortcuts, the banner carousel and the cards
 * over its foot, with their reads (each through the shared cache, Ruling 396). Each part shows
 * only with data; never a "Buy for" price, a day goods will come, or which approval is pending.
 */
export function HomeHero({
  me,
  today,
  go,
  shop,
  orders,
  letter,
}: {
  me: Me;
  today: string;
  go: (d: Dest) => void;
  shop?: (r: ShopRoute) => void;
  orders?: () => void;
  /** Open one letter (a managed banner's target); absent for a role without Letters. */
  letter?: (id: string) => void;
}) {
  const role = me.role;
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - 30 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const mayCredit = can(role, 'credit.view');
  const mayDocs = can(role, 'documents.list');
  // Owner 09-12-2026: a brand login's Home is this Home. Its banners come from its brands' own
  // reads (the store's banner read is never asked), and a store's own shortcuts and cards (Buy
  // again, Wish List, orders, deliveries, dues) are left out.
  const brand = useBrandView();
  const qhStore = useAccountQuery(HOME_HERO_PATH, HomeHeroResponse);
  const qhBrand = useBrandHero();
  const qh = brand ? qhBrand : qhStore;
  // The same reads (and cache entries) as the rails and the Wish List; read here directly so
  // Home does not load those screens' modules.
  const qc = useAccountQuery('/catalogue/home', CatalogueHome);
  const qi = useAccountQuery(
    mayDocs ? documentsPath('IN', { from, to: today }, null) : null,
    DocumentsResponse,
  );
  const qo = useAccountQuery(mayCredit ? '/account/outstanding' : null, OutstandingResponse);
  const qw = useAccountQuery('/wishlist', WishlistResponse);
  // Owner 27-11 (Amazon's logo circles): the brands the catalogue has, as Shop by brand reads them
  const qb = useAccountQuery(shop ? productsPath({}) : null, ProductsResponse);
  const brands =
    qb.state === 'ok' && qb.data
      ? qb.data.facets.brands.filter((x) => x.count > 0).map(({ slug, name }) => ({ slug, name }))
      : [];
  const [list, setList] = useState<OrderSummary[] | null>(null);
  const mayOrders = orders !== undefined;
  // M5 (UX review 09-12-2026): "Buy again" only for a person who may order (ordering on)
  const mayBuy = useMayBuy();
  useEffect(() => {
    if (!mayOrders) return;
    let live = true;
    orderingApi.orders().then(
      (x) => live && setList(x),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [mayOrders]);

  const h = qh.state === 'ok' ? qh.data : undefined;
  const d = qc.state === 'ok' ? qc.data : undefined;
  const wish = qw.state === 'ok' ? qw.data?.items : undefined;
  const firstWish = wish?.[0];
  const waiting =
    mayOrders && list
      ? list.filter((x) => x.state === 'received' || x.state === 'part_approved')
      : null;
  const newestWaiting = waiting?.reduce<OrderSummary | undefined>(
    (a, x) => (a === undefined || x.createdAt > a.createdAt ? x : a),
    undefined,
  );
  const cards = brand
    ? []
    : heroCards({
        mayOrder: mayBuy,
        invoices: qi.state === 'ok' && qi.data ? qi.data.items : null,
        showEmpty: true,
        boughtBefore: d?.boughtBefore ?? null,
        // review P0 point 51: Outstanding's own rule (gross by group, credits on their own line)
        outstanding:
          qo.state === 'ok' && qo.data
            ? (({ overdue, week }) => ({ overdue, dueIn7: week }))(openSplit(qo.data.items, today))
            : null,
        ordersWaiting: waiting === null ? null : waiting.length,
        ordersPhotos: newestWaiting?.photos ?? [],
        wish:
          firstWish === undefined
            ? wish === undefined
              ? null
              : { count: 0, first: { id: null, name: '', photo: null } }
            : {
                count: wish?.length ?? 0,
                first: {
                  id: firstWish.product.id,
                  name: firstWish.product.name,
                  photo: firstWish.product.photo,
                },
              },
      });
  const photos = shortcutPhotos();
  const tiles: ShortcutTile[] = shortcutsFor({
    catalogue: shop !== undefined && can(role, 'catalogue.view'),
    orders: mayOrders,
    outstanding: mayCredit,
    letters: can(role, 'letters.view'),
    bundles: me.features.bundles === true,
    order: mayBuy,
  })
    .filter(
      (s) => !brand || (s.key !== 'bought' && s.key !== 'wishlist' && s.key !== 'outstanding'),
    )
    .map((s) => ({ ...s, photo: photos[s.key] ?? null }));

  const openShortcut = (k: Shortcut['key']) => {
    switch (k) {
      case 'offers':
        return shop?.({ name: 'offers', filter: {} });
      case 'bundles':
        return shop?.({ name: 'products', query: { has: 'bundle' } });
      case 'new':
        return shop?.({ name: 'products', query: { new: '1' } });
      case 'bought':
        return shop?.({ name: 'bought' });
      case 'brands':
        return shop?.({ name: 'shop' });
      case 'orders':
        return orders?.();
      case 'wishlist':
      case 'outstanding':
      case 'letters':
        return go(k);
    }
  };
  const openCard = (c: HeroCard) => {
    switch (c.key) {
      case 'empty':
        if (c.of === 'orders') return orders?.();
        if (c.of === 'deliveries') return go('documents');
        if (c.of === 'buyAgain') return shop?.({ name: 'bought' });
        return go(c.of === 'due' ? 'outstanding' : 'wishlist');
      case 'buyAgain':
        return shop?.({ name: 'product', id: c.product.id });
      case 'deliveries':
        return go('documents');
      case 'due':
        return go('outstanding');
      case 'orders':
        return orders?.();
      case 'wish':
        return go('wishlist');
    }
  };
  const openBanner = (b: HomeBanner) => {
    recordUsage('banner_click', b.id);
    if (b.target.type === 'letter') return letter?.(b.target.id);
    // Ruling 433: a newer slide's own place (a type's list, Buy again) before its target
    if (b.open?.type === 'group')
      return shop?.({ name: 'products', query: { group: b.open.slug } });
    if (b.open?.type === 'bought') return shop?.({ name: 'bought' });
    shop?.(bannerRoute(b.target));
  };
  const banners = shop ? (h?.banners ?? []) : [];
  // Ruling 433 (review point 13): while the banners load, a grey box the banner's own size
  // (BANNER_ASPECT, shared with the web's --hero-ratio-phone), the cards over its foot.
  const loadingHero = shop !== undefined && qh.state === 'loading';
  const width = useHeroWidth();
  const full = useContentWidth() + useRightInset();

  return (
    <View>
      <ShortcutRowView
        tiles={tiles}
        onOpen={openShortcut}
        brands={brands}
        onBrand={shop ? (b) => shop({ name: 'brand', slug: b.slug, title: b.name }) : undefined}
      />
      {loadingHero && !brand && (
        <SkeletonHero width={full} height={Math.round(width / BANNER_ASPECT)} />
      )}
      {/* a brand login's banner has no cards over its foot and is that much shorter */}
      {loadingHero && brand && <SkeletonHero width={full} height={bannerHeight(width, true)} />}
      {banners.length > 0 && (
        <BannerCarousel
          bare={brand}
          banners={banners}
          onOpen={openBanner}
          onShown={(b) => recordUsage('banner_view', b.id)}
        />
      )}
      <View
        style={
          // a brand login has no cards over the banner's foot: nothing overlaps it
          !brand && (banners.length > 0 || loadingHero)
            ? // Ruling 433 (point 69): the overlap scales with the box (84 at 390)
              { marginTop: -BANNER_CARD_OVERLAP * (width / 390) }
            : undefined
        }
      >
        {loadingHero && !brand && <SkeletonHeroCards />}
        <HeroCardsView cards={cards} onOpen={openCard} />
      </View>
    </View>
  );
}
