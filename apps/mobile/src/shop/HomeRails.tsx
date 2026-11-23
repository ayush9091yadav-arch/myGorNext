import { useWindowDimensions } from 'react-native';
import { railCardWidth } from '@mygronext/shared';
import { SectionHeader, Sheet } from '../account/ui';
import { SkeletonCardRail } from '../ui/Skeleton';
import { homeRails, type HomeRail, type ShopRoute } from './model';
import { useCatalogueHome } from './ShopScreens';
import { GroupTiles, ProductRail } from './ui';

/** One Home rail as a white sheet with a "See all" header (study 1.10). */
function Rail({ rail, open }: { rail: HomeRail; open: (r: ShopRoute) => void }) {
  return (
    <Sheet label={rail.title}>
      <SectionHeader title={rail.title} link="See all" onLink={() => open(rail.more)} />
      {rail.kind === 'tiles' && (
        <GroupTiles
          groups={rail.groups}
          onOpen={(g) => open({ name: 'products', query: { category: g.category, group: g.slug } })}
        />
      )}
      {rail.kind === 'products' && (
        <ProductRail items={rail.items} onOpen={(id) => open({ name: 'product', id })} />
      )}
    </Sheet>
  );
}

/**
 * Home's commerce part, hook-free (Rulings 127, 137, 344): the rails in order; nothing when
 * empty. Brand offers are not on Home (owner 23-11): they are on each product page.
 */
export function HomeRailsView({
  rails,
  open,
}: {
  rails: readonly HomeRail[];
  open: (r: ShopRoute) => void;
}) {
  return (
    <>
      {rails.map((r) => (
        <Rail key={r.id} rail={r} open={open} />
      ))}
    </>
  );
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
  const cardWidth = railCardWidth(useWindowDimensions().width);
  if (q.state === 'loading') return <HomeRailsLoading cardWidth={cardWidth} />;
  if (q.state !== 'ok' || !q.data) return null;
  return <HomeRailsView rails={homeRails(q.data)} open={open} />;
}
