import { useEffect, useState } from 'react';
import { View } from 'react-native';
import {
  BANNER_CARD_OVERLAP,
  CatalogueHome,
  WishlistResponse,
  DocumentsResponse,
  HOME_HERO_PATH,
  HomeHero as HomeHeroResponse,
  OutstandingResponse,
  can,
  heroCards,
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
import { orderingApi } from '../ordering/api';
import type { ShopRoute } from '../shop/model';
import { recordUsage } from '../usage';
import { BannerCarousel, HeroCardsView, ShortcutRowView, type ShortcutTile } from './Hero';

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
  }
}

/** A photo for each shortcut from what Home has read (a product of that shelf); else null. */
export function shortcutPhotos(
  d: CatalogueHome['data'] | undefined,
  pick: string | null,
  wish: string | null,
): Partial<Record<Shortcut['key'], string | null>> {
  const first = (xs: readonly { photo: { id: string } | null }[] | undefined) =>
    xs?.find((x) => x.photo !== null)?.photo?.id ?? null;
  const groups = d?.categories.flatMap((c) => c.groups) ?? [];
  return {
    offers: pick,
    bundles: first(d?.bundles),
    new: first(d?.newLaunches),
    bought: first(d?.boughtBefore),
    wishlist: wish,
    brands: [...groups].sort((a, b) => b.count - a.count).find((g) => g.photo)?.photo?.id ?? null,
  };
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
}: {
  me: Me;
  today: string;
  go: (d: Dest) => void;
  shop?: (r: ShopRoute) => void;
  orders?: () => void;
}) {
  const role = me.role;
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - 30 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const mayCredit = can(role, 'credit.view');
  const mayDocs = can(role, 'documents.list');
  const qh = useAccountQuery(HOME_HERO_PATH, HomeHeroResponse);
  // The same reads (and cache entries) as the rails and the Wish List; read here directly so
  // Home does not load those screens' modules.
  const qc = useAccountQuery('/catalogue/home', CatalogueHome);
  const qi = useAccountQuery(
    mayDocs ? documentsPath('IN', { from, to: today }, null) : null,
    DocumentsResponse,
  );
  const qo = useAccountQuery(mayCredit ? '/account/outstanding' : null, OutstandingResponse);
  const qw = useAccountQuery('/wishlist', WishlistResponse);
  const [list, setList] = useState<OrderSummary[] | null>(null);
  const mayOrders = orders !== undefined;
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
  const cards = heroCards({
    offerPick: h?.offerPick ?? null,
    invoices: qi.state === 'ok' && qi.data ? qi.data.items : null,
    boughtBefore: d?.boughtBefore ?? null,
    outstanding: qo.state === 'ok' && qo.data ? qo.data : null,
    ordersWaiting:
      mayOrders && list
        ? list.filter((x) => x.state === 'received' || x.state === 'part_approved').length
        : null,
    wish:
      firstWish === undefined
        ? null
        : {
            count: wish?.length ?? 0,
            first: {
              id: firstWish.product.id,
              name: firstWish.product.name,
              photo: firstWish.product.photo,
            },
          },
  });
  const photos = shortcutPhotos(
    d,
    h?.offerPick?.photo?.id ?? h?.banners.find((b) => b.photo)?.photo?.id ?? null,
    firstWish?.product.photo?.id ?? null,
  );
  const tiles: ShortcutTile[] = shortcutsFor({
    catalogue: shop !== undefined && can(role, 'catalogue.view'),
    orders: mayOrders,
    outstanding: mayCredit,
    letters: can(role, 'letters.view'),
  }).map((s) => ({ ...s, photo: photos[s.key] ?? null }));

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
      case 'offers':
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
    shop?.(bannerRoute(b.target));
  };
  const banners = shop ? (h?.banners ?? []) : [];

  return (
    <View>
      <ShortcutRowView tiles={tiles} onOpen={openShortcut} />
      {banners.length > 0 && (
        <BannerCarousel
          banners={banners}
          onOpen={openBanner}
          onShown={(b) => recordUsage('banner_view', b.id)}
        />
      )}
      <View style={banners.length > 0 ? { marginTop: -BANNER_CARD_OVERLAP } : undefined}>
        <HeroCardsView cards={cards} onOpen={openCard} />
      </View>
    </View>
  );
}
