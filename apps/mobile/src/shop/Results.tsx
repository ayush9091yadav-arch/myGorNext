import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  CATEGORY_NAMES,
  CatalogueHome,
  ProductResponse,
  ProductsResponse,
  benefitCards,
  fewAnchor,
  offerSummary,
  brandTiles,
  groupTiles,
  popularGroups,
  productPath,
  productsPath,
  searchFixLine,
  similarOrder,
  underItems,
  underRails,
  withText,
  type LandingCount,
  type LandingRail,
  type ListQuery,
  type MenuTile,
  type Product,
  type ProductCard,
} from '@mygronext/shared';
import { SectionHeader, Sheet } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { QuickAdd } from '../ordering/ui';
import { fontFamily, r, t } from '../theme';
import { RailFetch, RailSheet, type Report } from './Landing';
import type { ShopNav } from './model';
import { CardPrice, Photo, TileGrid, priceView } from './ui';

/*
 * Ruling 386 (owner 23-11-2026: one search result "looks a lot empty"), the app's version of
 * the web's ResultRows: a few results (1 to 4) as wide rows, the rails under them and a search
 * with no results that offers real lists. The row's group, part number, warranty and offers
 * come from the product's own read (the product screen's read and in-memory copy). No stock
 * (decision 104), no MRP or discount (111), no figure worked from an offer (347).
 */

/** One wide result, hook-free: `full` is the product's own read once it is in. */
export function ResultRowView({
  p,
  full,
  onOpen,
  addable = false,
}: {
  p: ProductCard;
  full?: Product;
  onOpen: (id: string) => void;
  /** While ordering is on: a one-unit add under a row with a price. */
  addable?: boolean;
}) {
  const summary = full
    ? offerSummary(benefitCards(full.offers, full.price?.amountInclGst ?? null))
    : null;
  const facts: [string, string][] = [
    ...(p.model ? [['Model', p.model] as [string, string]] : []),
    ...(full?.partNo && full.partNo !== p.model
      ? [['Part no.', full.partNo] as [string, string]]
      : []),
    // a placeholder ("#", "-") in the item master is not a warranty
    ...(full?.warranty && /[a-z0-9]/i.test(full.warranty)
      ? [['Warranty', full.warranty] as [string, string]]
      : []),
  ];
  const where = [p.brand, ...(full ? [full.group.name, CATEGORY_NAMES[full.category]] : [])];
  return (
    <View style={x.row}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={p.name}
        onPress={() => onOpen(p.id)}
        style={x.press}
      >
        <View style={x.art}>
          <Photo id={p.photo?.id} />
          {(p.isNew || p.bundle) && (
            <View style={x.tags}>
              {p.isNew && <Text style={x.tagNew}>New</Text>}
              {p.bundle && <Text style={x.tagBundle}>Bundle</Text>}
            </View>
          )}
        </View>
        <View style={x.info}>
          <Text style={x.name}>{p.name}</Text>
          <Text style={x.where} numberOfLines={1}>
            {where.join(' · ')}
          </Text>
          {facts.map(([k, v]) => (
            <Text key={k} style={x.fact}>
              <Text style={x.factK}>{k} </Text>
              {v}
            </Text>
          ))}
          {p.bundle && <Text style={x.with}>{withText(p.bundle)}</Text>}
          <CardPrice p={p} />
        </View>
      </Pressable>
      {summary ? (
        <View style={x.offers}>
          <Text style={x.offersText}>
            <Text style={x.offersK}>Customer offers </Text>
            {summary}
          </Text>
        </View>
      ) : (
        !full &&
        p.offerCount > 0 && (
          <View style={x.offers}>
            <Text style={x.offersK}>
              {p.offerCount === 1 ? 'Brand offer' : `${p.offerCount} brand offers`}
            </Text>
          </View>
        )
      )}
      {addable && priceView(p)?.kind === 'price' && <QuickAdd productId={p.id} name={p.name} />}
    </View>
  );
}

/** A product's own read for its row: reports what came back; renders nothing. */
export function DetailFetch({
  id,
  report,
}: {
  id: string;
  report: (id: string, p: Product) => void;
}) {
  const q = useAccountQuery(productPath(id), ProductResponse);
  const d = q.state === 'ok' ? q.data : undefined;
  useEffect(() => {
    if (d) report(id, d);
  }, [d, id, report]);
  return null;
}

/** The product reads of a few results, as a map the hook-free list view takes. */
export function useDetails(): [
  Readonly<Record<string, Product>>,
  (id: string, p: Product) => void,
] {
  const [got, setGot] = useState<Readonly<Record<string, Product>>>({});
  const report = useCallback((id: string, p: Product) => {
    setGot((m) => (m[id] === p ? m : { ...m, [id]: p }));
  }, []);
  return [got, report];
}

/**
 * The rails under a short list (shared `underRails`): Ruling 373's "More in <category>" for a
 * short category list, else Similar products, More from <brand> and Customer offers in
 * <group> for a few results. The listed cards are left out, each rail opens on products not
 * shown above, and a rail with fewer than 2 of its own is dropped.
 */
export function UnderRails({
  query,
  total,
  hasMore,
  items,
  facets,
  nav,
}: {
  query: ListQuery;
  total: number;
  hasMore: boolean;
  items: readonly ProductCard[];
  facets: { groups: readonly LandingCount[]; brands: readonly LandingCount[] };
  nav: Pick<ShopNav, 'open'>;
}) {
  const rails = underRails(
    query,
    total,
    hasMore,
    query.category ? CATEGORY_NAMES[query.category] : '',
    fewAnchor(facets),
  );
  const [seen, setSeen] = useState<Readonly<Record<string, readonly ProductCard[]>>>({});
  const report = useCallback<Report>((id, got) => {
    setSeen((s) => (s[id] === got ? s : { ...s, [id]: got }));
  }, []);
  if (rails.length === 0) return null;
  const like = items[0];
  const shown = underItems(
    items,
    rails.map((rl) => {
      const got = seen[rl.id] ?? [];
      return { id: rl.id, items: rl.id === 'similar' && like ? similarOrder(got, like) : got };
    }),
  );
  return (
    <>
      {rails.map((rl) => (
        <RailFetch key={`f-${rl.id}`} rail={rl} report={report} />
      ))}
      {rails.map((rl) => (
        <RailSheet key={rl.id} rail={rl} items={shown[rl.id] ?? []} nav={nav} />
      ))}
    </>
  );
}

const NEW_RAIL: LandingRail = {
  id: 'new',
  title: 'New arrivals',
  query: { new: '1' },
  source: 'first',
};

/** A sheet of ready-made lists as tiles three to a row (Ruling 394). */
function Shortcuts({
  title,
  tiles,
  nav,
}: {
  title: string;
  tiles: readonly MenuTile[];
  nav: Pick<ShopNav, 'open'>;
}) {
  if (tiles.length === 0) return null;
  return (
    <Sheet label={title}>
      <SectionHeader title={title} />
      <TileGrid
        label={title}
        tiles={tiles}
        onOpen={(x) => {
          if ('list' in x.open) nav.open({ name: 'products', query: x.open.list });
        }}
      />
    </Sheet>
  );
}

/** A search with no results, hook-free: what to try, then real lists to open. */
export function NoResultsView({
  term,
  home,
  brands,
  cards = [],
  nav,
}: {
  term: string;
  home?: CatalogueHome['data'];
  brands: readonly LandingCount[];
  /** The newest products read (brand tile photos). */
  cards?: readonly ProductCard[];
  nav: Pick<ShopNav, 'open'>;
}) {
  const fresh = home ? home.newLaunches.slice(0, 12) : [];
  // Ruling 394: the popular types with their Home photos, nine (three rows of three).
  const types = home ? groupTiles(home, popularGroups(home.categories, 9)) : [];
  return (
    <>
      <Sheet label="No results">
        <Text style={x.noTitle} accessibilityRole="header">
          No products match “{term}”
        </Text>
        <Text style={x.noTips}>
          Check the spelling, try fewer words, or search by a model or part number.
        </Text>
      </Sheet>
      <Shortcuts title="Popular types" tiles={types} nav={nav} />
      <Shortcuts title="Shop by brand" tiles={brandTiles(brands, cards, {}, 9)} nav={nav} />
      {fresh.length >= 2 && <RailSheet rail={NEW_RAIL} items={fresh} nav={nav} />}
    </>
  );
}

/** The reads for a search with no results: the Home read and the list of all products. */
export function NoResults({ term, nav }: { term: string; nav: Pick<ShopNav, 'open'> }) {
  const home = useAccountQuery('/catalogue/home', CatalogueHome);
  const all = useAccountQuery(productsPath({}), ProductsResponse);
  return (
    <NoResultsView
      term={term}
      home={home.state === 'ok' ? home.data : undefined}
      brands={all.state === 'ok' && all.data ? all.data.facets.brands : []}
      cards={all.state === 'ok' && all.data ? all.data.items : []}
      nav={nav}
    />
  );
}

/**
 * Ruling 395, as the web: "Showing results for <b>refrigerator</b>" over a search the API
 * widened or corrected, and "Search instead for <typed>" (the same list with exact=1).
 */
export function SearchFix({
  query,
  fix,
  onQuery,
}: {
  query: ListQuery;
  fix: ProductsResponse['data']['searchFix'];
  onQuery: (q: ListQuery) => void;
}) {
  const line = searchFixLine(query, fix);
  if (!line) return null;
  return (
    <View style={x.fix} accessibilityLiveRegion="polite">
      <Text style={x.fixText}>
        Showing results for <Text style={x.fixShowing}>{line.showing}</Text>
      </Text>
      <Pressable
        accessibilityRole="link"
        onPress={() => onQuery(line.insteadQuery)}
        hitSlop={8}
        style={x.fixInstead}
      >
        <Text style={x.fixInsteadText}>Search instead for {line.instead}</Text>
      </Pressable>
    </View>
  );
}

const x = StyleSheet.create({
  fix: { marginTop: 4 },
  fixText: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.ink700 },
  fixShowing: { fontFamily: fontFamily.bold, color: t.ink900 },
  fixInstead: { minHeight: 32, justifyContent: 'center' },
  fixInsteadText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.amber800 },
  row: {
    gap: 10,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  press: { flexDirection: 'row', gap: 12 },
  art: { width: 112 },
  tags: { position: 'absolute', top: 6, left: 6, flexDirection: 'row', gap: 4 },
  tagNew: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: r.badge,
    overflow: 'hidden',
    backgroundColor: t.gold400,
    fontFamily: fontFamily.semibold,
    fontSize: 11,
    color: t.ink900,
  },
  tagBundle: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: r.badge,
    overflow: 'hidden',
    backgroundColor: t.ink900,
    fontFamily: fontFamily.semibold,
    fontSize: 11,
    color: t.surface,
  },
  info: { flex: 1, minWidth: 0, gap: 3 },
  name: {
    fontFamily: fontFamily.semibold,
    fontSize: 15,
    lineHeight: 20,
    color: t.ink900,
  },
  where: { fontFamily: fontFamily.medium, fontSize: 12, lineHeight: 16, color: t.ink700 },
  fact: { fontFamily: fontFamily.medium, fontSize: 12, lineHeight: 16, color: t.ink900 },
  factK: { fontFamily: fontFamily.regular, color: t.ink600 },
  with: { fontFamily: fontFamily.medium, fontSize: 12, lineHeight: 16, color: t.ink700 },
  offers: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: r.tile,
    backgroundColor: t.amber100,
  },
  offersText: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink900 },
  offersK: { fontFamily: fontFamily.bold, fontSize: 13, lineHeight: 18, color: t.ink900 },
  noTitle: { fontFamily: fontFamily.bold, fontSize: 17, lineHeight: 22, color: t.ink900 },
  noTips: {
    marginTop: 4,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 20,
    color: t.ink700,
  },
});
