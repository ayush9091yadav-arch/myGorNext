import { useCallback, useEffect, useState } from 'react';
import { AskPrice, onRequest } from './AskPrice';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import {
  cardBadges,
  CATEGORY_NAMES,
  CatalogueHome,
  ProductResponse,
  ProductsResponse,
  benefitCards,
  fewAnchor,
  offerSummary,
  popularBrands,
  popularTypes,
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
  type Product,
  type ProductCard,
  modelText,
} from '@mygronext/shared';
import { Sheet } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { QuickAdd } from '../ordering/ui';
import { fontFamily, t } from '../theme';
import { RailFetch, RailSheet, type Report } from './Landing';
import type { ShopNav } from './model';
import { CardBadges, badgeWords } from './Badges';
import { CardPrice, Photo, priceView } from './ui';
import { pressedFx } from '../ui/ds';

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
    ...(modelText(p.model) ? [['Model', modelText(p.model)!] as [string, string]] : []),
    ...(full?.partNo && full.partNo !== p.model && full.partNo !== modelText(p.model)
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
        accessibilityLabel={`${p.name}${badgeWords(cardBadges(p))}`}
        onPress={() => onOpen(p.id)}
        style={({ pressed }) => [x.press, pressed && pressedFx]}
      >
        <View style={x.art}>
          <Photo id={p.photo?.id} similar={p.photo?.similar} />
          <CardBadges p={p} />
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
              {p.offerCount === 1 ? 'Customer offer' : `${p.offerCount} customer offers`}
            </Text>
          </View>
        )
      )}
      {addable && priceView(p)?.kind === 'price' && <QuickAdd productId={p.id} name={p.name} />}
      {onRequest(p) && <AskPrice name={p.name} />}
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

/**
 * A search with no results, hook-free. Search redesign (owner 11-12-2026): "No results for “X”",
 * what to try, then the popular categories and the brands as plain chips (lists that exist), and
 * the new arrivals as Home's tiles.
 */
export function NoResultsView({
  term,
  home,
  brands,
  nav,
}: {
  term: string;
  home?: CatalogueHome['data'];
  brands: readonly LandingCount[];
  /** The newest products read (kept for the reads' shape). */
  cards?: readonly ProductCard[];
  nav: Pick<ShopNav, 'open'>;
}) {
  const fresh = home ? home.newLaunches.slice(0, 12) : [];
  const types = home ? popularTypes(home.categories, 8) : [];
  const chip = (key: string, label: string, onPress: () => void) => (
    <Pressable
      key={key}
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [n_.chip, pressed && pressedFx]}
    >
      <Text style={n_.chipText} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
  return (
    <>
      <Sheet label="No results">
        <Text style={n_.title} accessibilityRole="header">
          No results for “{term}”
        </Text>
        <Text style={n_.body}>
          Check the spelling, try fewer words, or search by a model or part number.
        </Text>
        {types.length > 0 && (
          <>
            <Text style={n_.head}>Popular categories</Text>
            <View style={n_.chips}>
              {types.map((g) =>
                chip(g.slug, g.name, () =>
                  nav.open({ name: 'products', query: { group: g.slug } }),
                ),
              )}
            </View>
          </>
        )}
        {brands.length > 0 && (
          <>
            <Text style={n_.head}>Brands</Text>
            <View style={n_.chips}>
              {popularBrands(brands, 12).map((b) =>
                chip(b.slug, b.name, () =>
                  nav.open({ name: 'brand', slug: b.slug, title: b.name }),
                ),
              )}
            </View>
          </>
        )}
      </Sheet>
      {fresh.length >= 2 && <RailSheet rail={NEW_RAIL} items={fresh} nav={nav} home />}
    </>
  );
}

const n_ = StyleSheet.create({
  title: { fontFamily: fontFamily.semibold, fontSize: 18, lineHeight: 24, color: t.ink900 },
  body: {
    marginTop: 4,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 20,
    color: t.ink700,
  },
  head: {
    marginTop: 18,
    marginBottom: 8,
    fontFamily: fontFamily.semibold,
    fontSize: 14,
    color: t.ink900,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: t.line300,
    backgroundColor: t.surface,
  },
  chipText: { fontFamily: fontFamily.regular, fontSize: 14, color: t.ink900 },
});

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
        style={({ pressed }) => [x.fixInstead, pressed && pressedFx]}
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
  fixInsteadText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.link },
  row: {
    gap: 10,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  press: { flexDirection: 'row', gap: 12 },
  art: { width: 112 },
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
  /* owner 27-11: a plain line, no amber wash (as the web's search rows) */
  offers: {},
  offersText: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink900 },
  offersK: { fontFamily: fontFamily.bold, fontSize: 13, lineHeight: 18, color: t.ink900 },
});
