import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  BANNER_ASPECT,
  BANNER_CARD_OVERLAP,
  BrandStoreResponse,
  OffersResponse,
  ProductsResponse,
  offersPath,
  productsPath,
  railCardWidth,
  shortcutsFor,
  type BrandStore,
  type LandingRail,
  type OfferCard,
} from '@mygronext/shared';
import { HelpCard, SectionHeader, Sheet } from '../account/ui';
import { Icon } from '../account/icons';
import { useAccountQuery, type AccountQueryState } from '../account/useAccountQuery';
import { BannerCarousel, ShortcutRowView, s as hero, type ShortcutTile } from '../home/Hero';
import { brandStoreQueryPath, OfferGrid } from '../shop/BrandStoreScreen';
import { CategoryTiles } from '../shop/HomeRails';
import { QuadRow, RailSheet } from '../shop/Landing';
import type { ShopRoute } from '../shop/model';
import { CatalogueNotice, OfferTile, UpdatedLine } from '../shop/ui';
import { ErrorState } from '../ui/EmptyState';
import { railVisible } from '../ui/layout';
import {
  SkeletonBlock,
  SkeletonCardRail,
  SkeletonFade,
  SkeletonHero,
  SkeletonPulse,
} from '../ui/Skeleton';
import { useContentWidth, useHeroWidth, useWindow } from '../ui/useLayout';
import { cardGap, fontFamily, lift, r, t, TARGET } from '../theme';
import {
  brandPriceBands,
  brandQuads,
  brandSearchPanel,
  brandSlides,
  categoryRails,
  countOf,
  groupsOf,
  lastValidTo,
  offerHighlights,
  loginNote,
  rangeCards,
  rangeTitle,
  scopeBrands,
  scoped,
  type BrandScope,
  type RangeCard,
} from './brandHomeModel';
import { setBrandSearchPanel, type BrandView } from './brandView';

/** One brand's store read as Home holds it: its data, or why there is none. */
type StoreRead = { state: AccountQueryState; data?: BrandStore; code?: string; retry: () => void };

/** Reports one brand's store read (its banner photo, groups, offers, new launches) up to Home. */
function BrandRead({
  slug,
  report,
}: {
  slug: string;
  report: (slug: string, r: StoreRead) => void;
}) {
  const q = useAccountQuery(brandStoreQueryPath(slug), BrandStoreResponse);
  const { state, data, code, retry } = q;
  useEffect(() => {
    report(slug, { state, data: state === 'ok' ? data : undefined, code, retry });
  }, [slug, report, state, data, code, retry]);
  return null;
}

/**
 * The range summary over the banner's foot: one white card (the store Home cards' box, title and
 * 28 pt figure) with the scope's real counts side by side, each opening its list. All three show
 * at once on a phone; a count still loading is a grey bar of the figure's size, so nothing moves.
 */
function RangeSummary({
  title,
  cards,
  onOpen,
}: {
  title: string;
  cards: readonly RangeCard[];
  onOpen: (r: ShopRoute) => void;
}) {
  return (
    <View style={s.range} accessibilityLabel={title}>
      <Text style={hero.cardTitle} numberOfLines={2} accessibilityRole="header">
        {title}
      </Text>
      <View style={s.rangeRow}>
        {cards.map((c, i) => {
          const route = c.route;
          const body = (
            <>
              {c.big === null ? (
                <SkeletonPulse label={`Loading ${c.title}`}>
                  <SkeletonBlock width={44} height={26} radius={4} style={s.figBar} />
                </SkeletonPulse>
              ) : (
                <Text style={[hero.big, s.fig, route === null && s.figQuiet]} numberOfLines={1}>
                  {c.big}
                </Text>
              )}
              <Text style={[s.rangeLabel, route !== null && s.rangeLink]} numberOfLines={1}>
                {c.title}
              </Text>
              <Text style={s.rangeNote} numberOfLines={1}>
                {c.big === null ? '\u00A0' : c.note}
              </Text>
            </>
          );
          const box = [s.rangeCell, i > 0 && s.rangeRule];
          const label = c.big === null ? c.title : `${c.title}: ${c.big}. ${c.note}`;
          return route === null ? (
            <View key={c.key} style={box} accessible accessibilityLabel={label}>
              {body}
            </View>
          ) : (
            <Pressable
              key={c.key}
              accessibilityRole="link"
              accessibilityLabel={label}
              onPress={() => onOpen(route)}
              style={({ pressed }) => [...box, pressed && s.pressed]}
            >
              {body}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** A category rail with its own read: the rail's skeleton while it loads, nothing when empty. */
function BrandRail({
  rail,
  open,
  cardWidth,
}: {
  rail: LandingRail;
  open: (r: ShopRoute) => void;
  cardWidth: number;
}) {
  const q = useAccountQuery(productsPath(rail.query), ProductsResponse);
  if (q.state === 'loading') return <SkeletonCardRail cardWidth={cardWidth} />;
  if (q.state !== 'ok' || !q.data) return null;
  return <RailSheet rail={rail} items={q.data.items} nav={{ open }} />;
}

/** The 2 x 2 cards' first-load shape: the same boxes, grey inside. */
function QuadsLoading({ width, count }: { width: number; count: number }) {
  const wide = useWindow().wide;
  const cols = wide ? count : 2;
  const card = Math.floor((width - 24 - 8 * (cols - 1)) / cols);
  return (
    <SkeletonPulse label="Loading products">
      <View style={s.quads}>
        {Array.from({ length: cols }, (_, i) => (
          <View key={i} style={[s.quad, { width: card }]}>
            <SkeletonFade>
              <SkeletonBlock height={18} width="64%" />
              <SkeletonBlock
                height={Math.min(card - 20, 260)}
                radius={4}
                tone="soft"
                style={s.quadArt}
              />
              <SkeletonBlock height={14} width="30%" />
            </SkeletonFade>
          </View>
        ))}
      </View>
    </SkeletonPulse>
  );
}

/**
 * Owner 09-12-2026: the brand login's Home, the one screen of the brand app that is its own. It
 * answers one question first, "what of my brand is live on myGroNext": the banner slider (offer,
 * new launches, store), then the range's real counts on the cards over its foot. Under them the
 * 2 x 2 cards, Shop by category, Customer offers, Shop by price and one rail per category, and
 * at the foot what this login is. With 2 or more brands the switch above the page (`scope`)
 * limits every part to one brand. All of it is made of the store Home's parts and read from the
 * brand-scoped catalogue routes, so the server keeps it to the login's brands; nothing here
 * hides data.
 */
export function BrandHomePage({
  view,
  scope,
  open,
  bottom,
}: {
  view: BrandView;
  /** The brand picked on the switch (its slug), or null for all of the login's brands. */
  scope: BrandScope;
  open: (r: ShopRoute) => void;
  bottom: number;
}) {
  const width = useContentWidth();
  const heroW = useHeroWidth();
  const wide = useWindow().wide;
  const [reads, setReads] = useState<Readonly<Record<string, StoreRead>>>({});
  const report = useCallback((slug: string, x: StoreRead) => {
    setReads((had) => {
      const was = had[slug];
      return was && was.state === x.state && was.data === x.data ? had : { ...had, [slug]: x };
    });
  }, []);

  const brands = scopeBrands(view.brands, scope);
  const base = useAccountQuery(productsPath(scoped({}, scope)), ProductsResponse);
  const freshQ = useAccountQuery(productsPath(scoped({ new: '1' }, scope)), ProductsResponse);
  const bestQ = useAccountQuery(productsPath(scoped({ best: '1' }, scope)), ProductsResponse);
  const offeredQ = useAccountQuery(productsPath(scoped({ has: 'offer' }, scope)), ProductsResponse);
  const offersQ = useAccountQuery(
    offersPath(scope === null ? {} : { brand: scope }),
    OffersResponse,
  );

  const mine = brands.map((b) => reads[b.slug]);
  const stores = mine.map((x) => x?.data).filter((d): d is BrandStore => d !== undefined);
  const storesLoading = mine.some((x) => x === undefined || x.state === 'loading');
  const failed = mine.find((x) => x !== undefined && x.state === 'error');
  // The search screen's panel for this login: its brands and categories (no history is kept).
  const all = view.brands.map((b) => reads[b.slug]?.data).filter((d) => d !== undefined);
  useEffect(() => {
    setBrandSearchPanel(brandSearchPanel(view.brands, all));
    // `all` is rebuilt each render; its length says when another store read came in
  }, [view.brands, all.length]);

  const ok = <T,>(q: { state: AccountQueryState; data?: T }) =>
    q.state === 'ok' ? q.data : undefined;
  const baseD = ok(base);
  const offers: readonly OfferCard[] | null =
    ok(offersQ)?.offers ?? (offersQ.state === 'loading' ? null : []);
  const liveByBrand = useMemo(() => {
    const out: Record<string, number> = {};
    for (const b of ok(offersQ)?.brands ?? []) out[b.slug] = b.count;
    return out;
    // `ok` reads the query's own fields
  }, [offersQ.state, offersQ.data]);

  const slides = brandSlides(stores, liveByBrand);
  const settled = (q: { state: AccountQueryState }) => q.state !== 'loading';
  const cards = rangeCards({
    scope,
    products: countOf(base.state, baseD?.total),
    categories: baseD ? baseD.facets.groups.filter((g) => g.count > 0).length : 0,
    offers: countOf(offersQ.state, ok(offersQ)?.offers.length),
    offersTo: offers === null ? null : lastValidTo(offers),
    fresh: countOf(freshQ.state, ok(freshQ)?.total),
  });
  const groups = groupsOf(stores, wide ? 8 : 6);
  const quadsReady = settled(freshQ) && settled(bestQ) && settled(offeredQ);
  const quadsAll = brandQuads({
    scope,
    fresh: ok(freshQ)?.items ?? [],
    best: ok(bestQ)?.items ?? [],
    offered: ok(offeredQ)?.items ?? [],
  });
  // a phone shows two to a row: an even count, so no card sits beside an empty half
  const quads = wide || quadsAll.length < 3 ? quadsAll : quadsAll.slice(0, 2);
  const seen = [
    ...(baseD?.items ?? []),
    ...(ok(freshQ)?.items ?? []),
    ...(ok(bestQ)?.items ?? []),
    ...(ok(offeredQ)?.items ?? []),
  ];
  const bands = brandPriceBands(seen, scope, view.prices);
  const rails = categoryRails(groupsOf(stores, 12), scope);
  const cardWidth = railCardWidth(width, railVisible(width));
  const shownOffers = offerHighlights(offers ?? [], wide ? 4 : 2);
  const tiles: ShortcutTile[] = shortcutsFor({
    catalogue: true,
    orders: false,
    outstanding: false,
    letters: false,
  })
    .filter((x) => x.key === 'new' || x.key === 'offers')
    .map((x) => ({ ...x, photo: null }));
  const note = loginNote(view.brands, view.prices);
  // the catalogue itself did not answer (failed, or not set up yet), and no store read did
  const down = stores.length === 0 && !storesLoading && settled(base) && base.state !== 'ok';
  // it answered, and nothing of these brands is listed
  const empty = stores.length === 0 && !storesLoading && base.state === 'ok' && baseD?.total === 0;
  const nothing = down || empty;
  const heroH = Math.round(heroW / BANNER_ASPECT);

  return (
    <ScrollView
      style={s.fill}
      contentContainerStyle={[s.body, { paddingBottom: bottom }]}
      keyboardShouldPersistTaps="handled"
    >
      {view.brands.map((b) => (
        <BrandRead key={b.slug} slug={b.slug} report={report} />
      ))}
      <View>
        <ShortcutRowView
          tiles={tiles}
          onOpen={(k) => {
            if (k === 'offers')
              open({ name: 'offers', filter: scope === null ? {} : { brand: scope } });
            else if (k === 'new') open({ name: 'products', query: scoped({ new: '1' }, scope) });
          }}
          brands={brands.map(({ slug, name }) => ({ slug, name }))}
          onBrand={(b) => open({ name: 'brand', slug: b.slug, title: b.name })}
        />
        {storesLoading && slides.length === 0 ? (
          <SkeletonHero width={width} height={heroH} />
        ) : (
          slides.length > 0 && (
            <BannerCarousel
              // a new scope starts the slider at its first slide
              key={scope ?? 'all'}
              banners={slides.map((x) => x.banner)}
              onOpen={(b) => {
                const hit = slides.find((x) => x.banner.id === b.id);
                if (hit) open(hit.route);
              }}
            />
          )
        )}
        {!nothing && (
          <View
            style={
              slides.length > 0 || storesLoading
                ? { marginTop: -BANNER_CARD_OVERLAP * (heroW / 390) }
                : s.cardsAlone
            }
          >
            <RangeSummary title={rangeTitle(brands)} cards={cards} onOpen={open} />
          </View>
        )}
      </View>

      {empty && (
        <Sheet label="Nothing listed">
          <SectionHeader title="No products are listed right now" />
          <Text style={s.text}>
            GroNext shows a brand&apos;s products here once they are in its catalogue. Call GroNext
            if you expected to see your range.
          </Text>
          <HelpCard />
        </Sheet>
      )}
      {down && (
        <Sheet label="The catalogue">
          {base.state === 'error' || failed === undefined ? (
            <CatalogueNotice q={base} />
          ) : (
            <ErrorState
              what="The catalogue"
              code={failed.code}
              onRetry={() => mine.forEach((x) => x?.state === 'error' && x.retry())}
            />
          )}
        </Sheet>
      )}

      {!nothing &&
        (quadsReady ? (
          <QuadRow quads={quads} nav={{ open }} />
        ) : (
          <QuadsLoading width={width} count={wide ? 3 : 2} />
        ))}

      {storesLoading && groups.length === 0 ? (
        <SkeletonCardRail cardWidth={cardWidth} />
      ) : (
        groups.length > 0 && (
          <Sheet label="Shop by category">
            <SectionHeader
              title="Shop by category"
              link="See all"
              onLink={() => open({ name: 'products', query: scoped({}, scope) })}
            />
            <CategoryTiles
              width={width - 32}
              groups={groups}
              onOpen={(g) => open({ name: 'products', query: scoped({ group: g.slug }, scope) })}
              onAll={() => open({ name: 'products', query: scoped({}, scope) })}
            />
          </Sheet>
        )
      )}

      {shownOffers.length > 0 && (
        <Sheet label="Customer offers">
          <SectionHeader
            title="Customer offers"
            link={(offers?.length ?? 0) > shownOffers.length ? 'See all' : undefined}
            onLink={() => open({ name: 'offers', filter: scope === null ? {} : { brand: scope } })}
          />
          <OfferGrid>
            {shownOffers.map((o) => (
              <OfferTile
                key={o.id}
                o={o}
                inStore={brands.length === 1}
                onOpen={(id) => open({ name: 'offer', id })}
              />
            ))}
          </OfferGrid>
        </Sheet>
      )}

      {bands.length > 0 && (
        <Sheet label="Shop by price">
          <SectionHeader title="Shop by price" />
          <Text style={s.gst}>Prices include GST</Text>
          <View style={s.bands}>
            {bands.map((b) => (
              <Pressable
                key={b.label}
                accessibilityRole="link"
                accessibilityLabel={b.label}
                onPress={() => open({ name: 'products', query: b.query })}
                style={({ pressed }) => [s.band, pressed && s.pressed]}
              >
                <Text style={s.bandText}>{b.label}</Text>
                <Icon name="chevron" size={14} color={t.ink700} />
              </Pressable>
            ))}
          </View>
        </Sheet>
      )}

      {rails.map((x) => (
        <BrandRail key={x.id} rail={x} open={open} cardWidth={cardWidth} />
      ))}

      <Sheet label="About this login">
        <SectionHeader title="About this login" />
        {note.map((line) => (
          <Text key={line} style={s.text}>
            {line}
          </Text>
        ))}
        <HelpCard />
      </Sheet>
      <UpdatedLine asOf={base.asOf} what="Catalogue" />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1, backgroundColor: t.pageBg },
  body: { gap: cardGap },
  cardsAlone: { paddingTop: 12 },
  // the store Home card's box (Hero `card`), one card across the page
  range: {
    marginHorizontal: 12,
    marginBottom: 4,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 6,
    borderRadius: r.card,
    backgroundColor: t.cardBg,
    ...lift,
  },
  rangeRow: { flexDirection: 'row' },
  rangeCell: { flex: 1, minWidth: 0, minHeight: TARGET, paddingVertical: 6, paddingRight: 8 },
  rangeRule: {
    paddingLeft: 12,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: t.line300,
  },
  rangeLabel: { fontFamily: fontFamily.semibold, fontSize: 14, lineHeight: 18, color: t.ink900 },
  rangeLink: { color: t.link },
  rangeNote: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 16, color: t.ink600 },
  figBar: { marginVertical: 4 },
  pressed: { opacity: 0.72 },
  // a zero or a figure still loading: the store's quiet grey, never a status colour
  figQuiet: { color: t.ink600 },
  // counts that change keep their digits' width
  fig: { fontVariant: ['tabular-nums'] },
  text: {
    marginBottom: 10,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 21,
    color: t.ink700,
  },
  // Landing's "Shop by price" (its styles are private to that file): the same values
  gst: {
    marginTop: -6,
    marginBottom: 8,
    fontFamily: fontFamily.regular,
    fontSize: 12,
    lineHeight: 16,
    color: t.ink600,
  },
  bands: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  band: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minHeight: TARGET,
    paddingLeft: 14,
    paddingRight: 10,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.pill,
    backgroundColor: t.surface,
  },
  bandText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  // Landing's 2 x 2 card box (QuadRow), for its loading shape
  quads: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 12 },
  quad: { padding: 10, borderRadius: r.card, backgroundColor: t.surface },
  quadArt: { marginVertical: 10 },
});
