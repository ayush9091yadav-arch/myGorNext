import { ScrollView, StyleSheet } from 'react-native';
import { SectionHeader, Sheet } from '../account/ui';
import { homeRails, type HomeRail, type ShopRoute } from './model';
import { useCatalogueHome } from './ShopScreens';
import { GroupTiles, OfferTile, ProductRail } from './ui';

/** One Home rail as a white sheet with a "See all" header (study 1.10). */
function Rail({ rail, open }: { rail: HomeRail; open: (r: ShopRoute) => void }) {
  return (
    <Sheet label={rail.title}>
      <SectionHeader title={rail.title} link="See all" onLink={() => open(rail.more)} />
      {rail.kind === 'offers' && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.rail}
        >
          {rail.offers.map((o) => (
            <OfferTile key={o.id} o={o} width={260} onOpen={(id) => open({ name: 'offer', id })} />
          ))}
        </ScrollView>
      )}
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

/** Home's commerce part, hook-free (Rulings 127, 137): the rails in order; nothing when empty. */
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

/** Nothing at all until the catalogue has data (an empty rail never shows a placeholder). */
export function CatalogueRails({ open }: { open: (r: ShopRoute) => void }) {
  const q = useCatalogueHome();
  if (q.state !== 'ok' || !q.data) return null;
  return <HomeRailsView rails={homeRails(q.data)} open={open} />;
}

const s = StyleSheet.create({
  rail: { gap: 10, paddingRight: 16 },
});
