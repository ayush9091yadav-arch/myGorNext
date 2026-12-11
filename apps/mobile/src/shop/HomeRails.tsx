import { useMayBuy } from '../ordering/context';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  ProductsResponse,
  allBrands,
  brandTiles,
  productsPath,
  railCardWidth,
  tileName,
  type ProductCard,
} from '@mygronext/shared';
import { useAccountQuery } from '../account/useAccountQuery';
import { SectionHeader, Sheet } from '../account/ui';
import { SkeletonCardRail } from '../ui/Skeleton';
import { ErrorState } from '../ui/EmptyState';
import { homeRails, type Group, type HomeRail, type ShopRoute } from './model';
import { useCatalogueHome } from './ShopScreens';
import { fontFamily, homeHero, t } from '../theme';
import { CardPrice, CATEGORY_GLYPH, Photo, ProductRail, TileGrid, productGlyph } from './ui';
import { CardBadges } from './Badges';
import { PressScale } from '../ui/PressScale';
import { MOTION } from '../ui/motion';
import { MEDIUM_FROM, railVisible } from '../ui/layout';
import { useContentWidth, useStatusColumn } from '../ui/useLayout';
import { pressedFx } from '../ui/ds';

/** A brand with its product count (the list's brand facet). */
export interface BrandCount {
  slug: string;
  name: string;
  count: number;
}

/**
 * Ruling 433 (review point 77), Shop by category on the phone: two tiles a row (each a 4:3 photo
 * area on white, the label 14 pt under it), the first six types, then "See all categories". A
 * type without a good photo shows its category's icon.
 */
export function CategoryTiles({
  width,
  groups,
  onOpen,
  onAll,
}: {
  width: number;
  groups: readonly Group[];
  onOpen: (g: Group) => void;
  onAll: () => void;
}) {
  // Ruling 475: four tiles a row on a wide window (even, for the fold); two on a phone as before
  // Ruling 496: three on the folded Duo (466 pt: two were 215 pt tiles); a phone keeps two
  const column = useStatusColumn();
  // Ruling 511: three from 520 pt of content (a Fold's 590), four from 600, two on a phone
  const cols = width >= MEDIUM_FROM ? 4 : column > 0 || width >= 520 ? 3 : 2;
  const w = Math.floor((width - 16 * (cols - 1)) / cols);
  return (
    <View>
      <View style={st.tiles}>
        {groups.map((g) => (
          <Pressable
            key={`${g.category}-${g.slug}`}
            accessibilityRole="link"
            accessibilityLabel={tileName(g.name)}
            onPress={() => onOpen(g)}
            style={({ pressed }) => [{ width: w }, pressed && pressedFx]}
          >
            <Photo
              id={g.photo?.id}
              glyph={CATEGORY_GLYPH[g.category]}
              style={
                g.photo
                  ? [st.tilePhoto, { width: w, height: Math.round((w * 3) / 4) }]
                  : // Home preview (11-12-2026): no photo: a short soft-grey tile, not a big
                    // empty bordered box around a thin icon (it read as a template)
                    [st.tileGlyph, { width: w, height: Math.round(w / 2) }]
              }
            />
            <Text style={st.tileLabel} numberOfLines={1}>
              {tileName(g.name)}
            </Text>
          </Pressable>
        ))}
      </View>
      <Pressable
        accessibilityRole="link"
        onPress={onAll}
        style={({ pressed }) => [st.all, pressed && pressedFx]}
        hitSlop={8}
      >
        <Text style={st.allText}>See all categories</Text>
      </Pressable>
    </View>
  );
}

/**
 * Home hero redesign (owner 11-12-2026): Buy again (and Bundles) sit in a soft tinted box, so the
 * colour on Home marks the store's own section; the others stay white cards (third pass: fewer
 * tints, less template).
 */
const RAIL_TINT: Partial<Record<HomeRail['id'], string>> = {
  'buy-again': homeHero.tints.amber,
  bundles: homeHero.tints.lilac,
};

/**
 * One Home rail as a white sheet with a "See all" header (study 1.10). Review P1 points 14, 16:
 * the category tiles are Shop's own "Shop by type" tiles (the photo in a light square, the label
 * under it; no dark stage, glow or tint) and a product rail has no lead tile.
 */
function Rail({
  rail,
  open,
  width,
}: {
  rail: HomeRail;
  open: (r: ShopRoute) => void;
  width: number;
}) {
  return (
    <Sheet label={rail.title} tint={RAIL_TINT[rail.id]}>
      <SectionHeader
        title={rail.title}
        link="Show all"
        onLink={() => open(rail.more)}
        accent
        arrow
      />
      {rail.kind === 'tiles' && (
        <CategoryTiles
          width={width - 32}
          groups={rail.groups}
          onOpen={(g) => open({ name: 'products', query: { category: g.category, group: g.slug } })}
          onAll={() => open(rail.more)}
        />
      )}
      {rail.kind === 'products' && rail.id === 'new-launches' && (
        <LaunchRail items={rail.items} onOpen={(id) => open({ name: 'product', id })} />
      )}
      {rail.kind === 'products' && rail.id !== 'new-launches' && (
        <ProductRail items={rail.items} onOpen={(id) => open({ name: 'product', id })} />
      )}
    </Sheet>
  );
}

/** A tall New launch card: the width and the photo's height. */
export const LAUNCH_W = 196;
export const LAUNCH_PHOTO_H = 248;

/**
 * Home hero redesign (owner 11-12-2026, a marketplace's "New & upcoming launches"): New launches
 * as tall cards, a big photo (the full size picture: a thumb is soft this large) on white with a
 * round corner, the name, the model and the card's own price line under it. Tapping opens the
 * product, as before.
 */
export function LaunchRail({
  items,
  onOpen,
}: {
  items: readonly ProductCard[];
  onOpen: (id: string) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={st.launchRow}
      decelerationRate="fast"
      snapToInterval={LAUNCH_W + 12}
    >
      {items.map((p) => (
        <PressScale
          key={p.id}
          scale={MOTION.cardScale}
          accessibilityRole="link"
          accessibilityLabel={p.name}
          onPress={() => onOpen(p.id)}
          style={st.launch}
        >
          <View>
            <Photo
              id={p.photo?.id}
              size="full"
              glyph={productGlyph(p.name, p.category)}
              style={st.launchPhoto}
            />
            <CardBadges p={p} />
          </View>
          <Text style={st.launchName} numberOfLines={2}>
            {p.name}
          </Text>
          {p.model ? (
            <Text style={st.launchModel} numberOfLines={1}>
              {p.model}
            </Text>
          ) : null}
          <CardPrice p={p} />
        </PressScale>
      ))}
    </ScrollView>
  );
}

/**
 * Ruling 428: "Shop by brand", every brand A to Z, no cap; opens the brand's store. Review P1
 * point 15: Shop's own brand tiles (the brand's logo on white, its name in the square when it has
 * no logo, the name under it), one size.
 */
export function BrandSheet({
  brands,
  open,
  width = 390,
}: {
  brands: readonly BrandCount[];
  open: (r: ShopRoute) => void;
  width?: number;
}) {
  const list = allBrands(brands);
  if (list.length === 0) return null;
  return (
    <Sheet label="Shop by brand">
      {/* owner 10-12-2026: no "See all": the tiles below are every brand */}
      <SectionHeader title="Shop by brand" accent />
      <TileGrid
        label="Brands"
        width={width - 32}
        // Fable 24-11: four to a row on a phone (a shorter Home; every brand, one size)
        columns={width >= 600 ? 6 : 4}
        tiles={brandTiles(list, [], {}, list.length)}
        onOpen={(x) => {
          if ('brand' in x.open) open({ name: 'brand', slug: x.open.brand });
        }}
      />
    </Sheet>
  );
}

/** Owner 24-11: every brand the dealer can buy, A to Z, no cap (an "all brands" place favours none). */
export const topBrands = (brands: readonly BrandCount[]): BrandCount[] => allBrands(brands);

/**
 * Home's commerce rails, hook-free (Rulings 127, 137, 344; review P1 points 7, 8): Buy again,
 * Shop by category, Bundles, New launches; nothing when empty. "Shop by brand" is lower on Home
 * (`CatalogueBrands`). Brand offers are not on Home (owner 23-11).
 */
export function HomeRailsView({
  rails,
  open,
  width = 390,
}: {
  rails: readonly HomeRail[];
  open: (r: ShopRoute) => void;
  width?: number;
}) {
  return (
    <>
      {rails.map((r) => (
        <Rail key={r.id} rail={r} open={open} width={width} />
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
  const mayBuy = useMayBuy();
  const q = useCatalogueHome();
  const width = useContentWidth();
  const cardWidth = railCardWidth(width, railVisible(width));
  if (q.state === 'loading') return <HomeRailsLoading cardWidth={cardWidth} />;
  // Review P1 point 64: a failed catalogue keeps a box of its own on Home and says so there,
  // apart from the account card.
  if (q.state === 'error')
    return (
      <Sheet label="Shop">
        <SectionHeader title="Shop" />
        <ErrorState what="The catalogue" code={q.code} onRetry={q.retry} />
      </Sheet>
    );
  if (q.state !== 'ok' || !q.data) return null;
  return <HomeRailsView rails={homeRails(q.data, mayBuy)} open={open} width={width} />;
}

/**
 * Review P1 point 7: Home's "Shop by brand", after the recent rows; only once the catalogue has
 * answered (as the rails above).
 */
export function CatalogueBrands({ open }: { open: (r: ShopRoute) => void }) {
  const q = useCatalogueHome();
  const all = useAccountQuery(productsPath({}), ProductsResponse);
  const width = useContentWidth();
  if (q.state !== 'ok' || !q.data) return null;
  const brands = all.state === 'ok' && all.data ? all.data.facets.brands : [];
  return <BrandSheet brands={brands} open={open} width={width} />;
}

const st = StyleSheet.create({
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  tilePhoto: {
    aspectRatio: undefined,
    backgroundColor: t.cardBg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: t.line200,
  },
  tileGlyph: {
    aspectRatio: undefined,
    borderRadius: 12,
    backgroundColor: homeHero.searchField,
  },
  tileLabel: {
    marginTop: 6,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 18,
    color: t.btnText,
  },
  all: { alignSelf: 'flex-start', marginTop: 12, minHeight: 44, justifyContent: 'center' },
  allText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  launchRow: { gap: 12, paddingRight: 16 },
  launch: { width: LAUNCH_W, gap: 4 },
  launchPhoto: {
    width: LAUNCH_W,
    height: LAUNCH_PHOTO_H,
    borderRadius: 18,
    backgroundColor: t.cardBg,
    marginBottom: 6,
  },
  launchName: { fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 20, color: t.btnText },
  launchModel: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
});

/**
 * Owner 27-11 ("looks empty"; the Amazon app's "You" page, as on the web): under You, the Buy
 * again rail from the catalogue's home data. Nothing while it loads, fails or is empty.
 */
export function YouBuyAgain({ open }: { open: (r: ShopRoute) => void }) {
  const q = useCatalogueHome();
  const width = useContentWidth();
  if (q.state !== 'ok' || !q.data) return null;
  const mayBuy = useMayBuy();
  const rails = homeRails(q.data, mayBuy).filter((r) => r.id === 'buy-again');
  return <HomeRailsView rails={rails} open={open} width={width} />;
}
