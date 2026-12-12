import { View } from 'react-native';
import { useContentWidth, useRightInset } from '../ui/useLayout';
import {
  HOME_HERO_PATH,
  HomeHero as HomeHeroResponse,
  type BannerTarget,
  type HomeBanner,
  type Me,
} from '@mygronext/shared';
import type { Dest } from '../account/model';
import { useAccountQuery } from '../account/useAccountQuery';
import { useBrandHero, useBrandView } from '../brand/brandView';
import type { ShopRoute } from '../shop/model';
import { recordUsage } from '../usage';
import { SkeletonHero } from '../ui/Skeleton';
import { BASE_H, HeroSlides, heroSlideWidth } from './HeroSlides';
import { QuickRow, quickLinks, type QuickKey } from './QuickRow';
import { mayOrder } from '../ordering/model';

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
 * The top of Home on the phone. Android review (owner 11-12-2026): a compact quick-link row
 * (Buy again, Orders, Total Receivable, Letters, New launches) and then the hero slides. Home
 * preview, third pass (owner 11-12-2026): the summary cards under the slides are gone; each of their places is still one tap away elsewhere:
 * Buy again, New launches, Bundles and Shop by brand are Home sections (and Shop), Orders,
 * Outstanding, Letters and Wish List are on You (Orders and Outstanding also in the Total
 * Receivable card at the foot of Home, new letters in Home's letters strip), Customer offers
 * in Shop. Never a "Buy for" price or a day goods will come.
 */
export function HomeHero({
  me,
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
  // Owner 09-12-2026: a brand login's banners come from its brands' own reads.
  const brand = useBrandView();
  const qhStore = useAccountQuery(brand ? null : HOME_HERO_PATH, HomeHeroResponse);
  const qhBrand = useBrandHero();
  const qh = brand ? qhBrand : qhStore;
  const openBanner = (b: HomeBanner) => {
    recordUsage('banner_click', b.id);
    if (b.target.type === 'letter') return letter?.(b.target.id);
    // Ruling 433: a newer slide's own place (a type's list, Buy again) before its target
    if (b.open?.type === 'group')
      return shop?.({ name: 'products', query: { group: b.open.slug } });
    if (b.open?.type === 'bought') return shop?.({ name: 'bought' });
    shop?.(bannerRoute(b.target));
  };
  const h = qh.state === 'ok' ? qh.data : undefined;
  const banners = shop ? (h?.banners ?? []) : [];
  const loadingHero = shop !== undefined && qh.state === 'loading';
  const full = useContentWidth() + useRightInset();
  // Android review (owner 11-12-2026): the compact quick links under the header; a brand login
  // has no store account, orders or letters of its own
  const links = quickLinks({
    catalogue: shop !== undefined,
    order: mayOrder(me),
    orders: orders !== undefined && !brand,
    receivable: !brand,
    letters: letter !== undefined && !brand,
  });
  const openQuick = (k: QuickKey) => {
    if (k === 'bought') shop?.({ name: 'bought' });
    else if (k === 'orders') orders?.();
    else if (k === 'receivable') go('outstanding');
    else if (k === 'letters') go('letters');
    else shop?.({ name: 'products', query: { new: '1' } });
  };

  return (
    <View style={{ paddingTop: 4 }}>
      <QuickRow links={links} onOpen={openQuick} />
      {loadingHero && (
        <View style={{ paddingHorizontal: 16, paddingVertical: 4 }}>
          <SkeletonHero width={heroSlideWidth(full)} height={BASE_H} />
        </View>
      )}
      {banners.length > 0 && (
        <HeroSlides
          banners={banners}
          content={full}
          onOpen={openBanner}
          onShown={(b) => recordUsage('banner_view', b.id)}
        />
      )}
    </View>
  );
}
