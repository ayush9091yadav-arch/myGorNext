import { ScrollView, StyleSheet } from 'react-native';
import { istToday } from '@mygronext/shared';
import { SectionHeader, Sheet } from '../account/ui';
import { homeRails, type HomeRail, type ShopRoute } from './model';
import { useCatalogueHome } from './ShopScreens';
import { GroupTiles, OfferBanner, ProductRail } from './ui';

/** One Home rail as a white sheet with a "See all" header (study 1.10). */
function Rail({
  rail,
  open,
  today,
}: {
  rail: HomeRail;
  open: (r: ShopRoute) => void;
  today: string;
}) {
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
            <OfferBanner
              key={o.id}
              o={o}
              today={today}
              onOpen={(id) => open({ name: 'offer', id })}
            />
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
  today = istToday(new Date()),
}: {
  rails: readonly HomeRail[];
  open: (r: ShopRoute) => void;
  /** IST today, for "Ends today" on an offer (Ruling 343). */
  today?: string;
}) {
  return (
    <>
      {rails.map((r) => (
        <Rail key={r.id} rail={r} open={open} today={today} />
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
