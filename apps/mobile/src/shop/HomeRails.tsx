import { ScrollView, useWindowDimensions } from 'react-native';
import { ProductsResponse, productsPath, railCardWidth } from '@mygronext/shared';
import { useAccountQuery } from '../account/useAccountQuery';
import { SectionHeader, Sheet } from '../account/ui';
import { SkeletonCardRail } from '../ui/Skeleton';
import { BrandRail, HomeCatTiles, RailLead, type BrandCount } from './HomeTiles';
import { homeRails, type HomeRail, type ShopRoute } from './model';
import { useCatalogueHome } from './ShopScreens';
import { ProductRail } from './ui';

/** One Home rail as a white sheet with a "See all" header (study 1.10). */
function Rail({
  rail,
  open,
  width,
}: {
  rail: HomeRail;
  open: (r: ShopRoute) => void;
  width: number;
}) {
  const leadId = rail.id === 'bundles' ? 'bundles' : rail.id === 'new-launches' ? 'new' : null;
  return (
    <Sheet label={rail.title}>
      <SectionHeader title={rail.title} link="See all" onLink={() => open(rail.more)} accent />
      {rail.kind === 'tiles' && (
        <HomeCatTiles
          groups={rail.groups}
          width={width - 32}
          onOpen={(g) => open({ name: 'products', query: { category: g.category, group: g.slug } })}
        />
      )}
      {rail.kind === 'products' && (
        <ProductRail
          items={rail.items}
          onOpen={(id) => open({ name: 'product', id })}
          lead={
            leadId === null
              ? undefined
              : (w) => (
                  <RailLead
                    key="lead"
                    id={leadId}
                    title={rail.title}
                    width={Math.min(112, Math.round(w * 0.8))}
                    onOpen={() => open(rail.more)}
                  />
                )
          }
        />
      )}
    </Sheet>
  );
}

/** Ruling 428: "Shop by brand", most products first, as dark tiles; opens the brand's store. */
export function BrandSheet({
  brands,
  open,
}: {
  brands: readonly BrandCount[];
  open: (r: ShopRoute) => void;
}) {
  if (brands.length === 0) return null;
  return (
    <Sheet label="Shop by brand">
      <SectionHeader
        title="Shop by brand"
        link="See all"
        onLink={() => open({ name: 'shop' })}
        accent
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <BrandRail brands={brands} onOpen={(slug) => open({ name: 'brand', slug })} />
      </ScrollView>
    </Sheet>
  );
}

/** The brands of the whole list, most products first (at most 12). */
export const topBrands = (brands: readonly BrandCount[]): BrandCount[] =>
  [...brands]
    .filter((b) => b.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 12);

/**
 * Home's commerce part, hook-free (Rulings 127, 137, 344, 428): the rails in order, "Shop by
 * brand" after the categories; nothing when empty. Brand offers are not on Home (owner 23-11).
 */
export function HomeRailsView({
  rails,
  open,
  width = 390,
  brands = [],
}: {
  rails: readonly HomeRail[];
  open: (r: ShopRoute) => void;
  width?: number;
  brands?: readonly BrandCount[];
}) {
  const at = rails.findIndex((r) => r.id === 'shop-by-category') + 1;
  const out = rails.map((r) => <Rail key={r.id} rail={r} open={open} width={width} />);
  out.splice(at, 0, <BrandSheet key="brands" brands={topBrands(brands)} open={open} />);
  return <>{out}</>;
}

/** The Home rails' first-load shape, hook-free. */
export function HomeRailsLoading({ cardWidth }: { cardWidth: number }) {
  return <SkeletonCardRail cardWidth={cardWidth} rails={2} />;
}

/**
 * Ruling 406: on a first load (no copy held) two rail-shaped skeletons; nothing when the read
 * failed or the catalogue is not set up (an empty rail never shows a placeholder).
 */
export function CatalogueRails({ open }: { open: (r: ShopRoute) => void }) {
  const q = useCatalogueHome();
  const all = useAccountQuery(productsPath({}), ProductsResponse);
  const width = useWindowDimensions().width;
  const cardWidth = railCardWidth(width);
  if (q.state === 'loading') return <HomeRailsLoading cardWidth={cardWidth} />;
  if (q.state !== 'ok' || !q.data) return null;
  const brands = all.state === 'ok' && all.data ? all.data.facets.brands : [];
  return <HomeRailsView rails={homeRails(q.data)} open={open} width={width} brands={brands} />;
}
