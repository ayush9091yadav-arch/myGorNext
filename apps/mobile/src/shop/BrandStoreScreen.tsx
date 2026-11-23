import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  BRAND_STORE_LETTERS,
  BRAND_STORE_TITLE,
  BrandStoreResponse,
  LettersResponse,
  NO_PRICE_ROLE,
  ProductsResponse,
  brandSectionQuery,
  brandStorePath,
  brandStoreSections,
  brandTagline,
  can,
  productsPath,
  type BrandStore,
  type BrandStoreSection,
  type LetterCard,
  type ProductCard,
  type ProductSort,
  type Role,
} from '@mygronext/shared';
import { ApiError, apiGet } from '../api/client';
import { LetterRow } from '../account/LettersScreen';
import { Chip, SectionHeader, Sheet } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { OrderingContext } from '../ordering/context';
import { cardGap, fontFamily, r, t } from '../theme';
import { recordUsage, useUsageView } from '../usage';
import { SORT_CHIP, mayPrice, sortChips, type ShopNav } from './model';
import { m_ } from './ShopScreens';
import {
  BackRow,
  CatalogueNotice,
  OfferTile,
  Photo,
  ProductGrid,
  ProductRail,
  UpdatedLine,
} from './ui';

/** A brand's store, narrowed to one of its item groups when given (Ruling 418). */
export const brandStoreQueryPath = (slug: string, group?: string): string =>
  group === undefined
    ? brandStorePath(slug)
    : `${brandStorePath(slug)}?group=${encodeURIComponent(group)}`;

/** "All products": the brand's list in place, with the list's sort chips and "Show more". */
function AllProducts({
  slug,
  group,
  total,
  role,
  nav,
  mark,
}: {
  slug: string;
  group?: string;
  total: number;
  role: Role;
  nav: ShopNav;
  mark: () => void;
}) {
  const ordering = useContext(OrderingContext);
  const [sort, setSort] = useState<ProductSort>('newest');
  const query = useMemo(
    () => ({ brand: slug, ...(group === undefined ? {} : { group }), sort }),
    [slug, group, sort],
  );
  const q = useAccountQuery(productsPath(query), ProductsResponse);
  const [more, setMore] = useState<{ items: ProductCard[]; next: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => setMore(null), [query]);
  const data = q.state === 'ok' ? q.data : undefined;
  const items = data ? [...data.items, ...(more?.items ?? [])] : [];
  const next = more ? more.next : (data?.nextCursor ?? null);
  const withheld = items.some((p) => p.priceWithheld !== undefined);
  const sorts = sortChips(role, query, withheld);

  const showMore = async () => {
    if (!next || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiGet(productsPath(query, next), ProductsResponse);
      setMore((m) => ({
        items: [...(m?.items ?? []), ...res.data.items],
        next: res.data.nextCursor,
      }));
    } catch (err) {
      if (err instanceof ApiError && err.code === 'bad_cursor') {
        setMore(null);
        q.retry();
        return;
      }
      setError('More products could not be loaded. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet label={BRAND_STORE_TITLE.all}>
      <SectionHeader
        title={`${BRAND_STORE_TITLE.all} (${total})`}
        link="Filters"
        onLink={() => {
          mark();
          nav.open({ name: 'products', query });
        }}
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={b.sorts}>
        {sorts.map((x) => (
          <Chip key={x} label={SORT_CHIP[x]} on={x === sort} onPress={() => setSort(x)} />
        ))}
      </ScrollView>
      <CatalogueNotice q={q} />
      {data && (
        <ProductGrid
          items={items}
          onOpen={(id) => {
            mark();
            nav.open({ name: 'product', id });
          }}
          addable={ordering !== null}
        />
      )}
      {data && (
        <Text style={m_.count}>
          Showing {items.length} of {data.total}
        </Text>
      )}
      {next && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ busy, disabled: busy }}
          disabled={busy}
          onPress={() => void showMore()}
          style={m_.more}
        >
          <Text style={m_.moreText}>{busy ? 'Loading…' : 'Show more'}</Text>
        </Pressable>
      )}
      {error !== '' && <Text style={[m_.count, m_.bad]}>{error}</Text>}
    </Sheet>
  );
}

/** The band: the brand's name as a wordmark on a soft amber wash, its top product photo. */
function Band({ d, role }: { d: BrandStore; role: Role }) {
  return (
    <View style={b.band}>
      <View style={b.edge} />
      <View style={b.bandText}>
        <Text style={b.kicker}>Brand store</Text>
        <Text style={b.name} accessibilityRole="header" numberOfLines={2} adjustsFontSizeToFit>
          {d.brand.name}
        </Text>
        <Text style={b.tag}>{brandTagline(d.categories)}</Text>
        {!mayPrice(role) && <Text style={b.note}>{NO_PRICE_ROLE}</Text>}
      </View>
      {d.banner.photo && (
        <View style={b.art} importantForAccessibility="no-hide-descendants">
          <Photo id={d.banner.photo.id} label="" />
        </View>
      )}
    </View>
  );
}

/**
 * Ruling 418: a brand's store (the `brand` Shop route): the band, the type chips (a chip narrows
 * the store), the brand's live offers (ending soonest first, never a price), Bestsellers, New
 * launches, Bundles, All products and its latest letters. Each section hides when empty. Read
 * through the query cache, so it opens offline from the saved copy (Ruling 396). Never stock.
 */
export function BrandStoreScreen({ slug, role, nav }: { slug: string; role: Role; nav: ShopNav }) {
  const [group, setGroup] = useState<string | undefined>(undefined);
  const q = useAccountQuery(brandStoreQueryPath(slug, group), BrandStoreResponse);
  const [last, setLast] = useState<{ d: BrandStore; asOf?: string } | null>(null);
  useEffect(() => {
    if (q.state === 'ok' && q.data) setLast({ d: q.data, asOf: q.asOf });
  }, [q.state, q.data, q.asOf]);
  const d = (q.state === 'ok' ? q.data : undefined) ?? last?.d;
  useUsageView('brand_view', d ? slug : null);
  const [marked] = useState(() => new Set<BrandStoreSection>());
  const mark = (s: BrandStoreSection) => {
    if (marked.has(s)) return;
    marked.add(s);
    recordUsage('brand_view', slug, s);
  };
  const mayLetters = can(role, 'letters.view') && nav.openLetters !== undefined;
  const lq = useAccountQuery(mayLetters && d ? '/letters' : null, LettersResponse);
  const letters =
    lq.state === 'ok' && lq.data && d
      ? lq.data.letters.filter((l) => l.brandCode === d.brand.code && !l.older)
      : null;

  if (!d)
    return (
      <ScrollView style={m_.scroll} contentContainerStyle={m_.body}>
        <BackRow label={nav.backLabel} onPress={nav.back} />
        <CatalogueNotice q={q} notFound="This brand is not in the catalogue." />
      </ScrollView>
    );

  return (
    <BrandStoreView
      d={d}
      role={role}
      nav={nav}
      group={group}
      onGroup={setGroup}
      letters={letters}
      mark={mark}
      asOf={q.asOf ?? last?.asOf}
      all={(total) => (
        <AllProducts
          slug={slug}
          group={group}
          total={total}
          role={role}
          nav={nav}
          mark={() => mark('all')}
        />
      )}
    />
  );
}

/** The store, hook-free (tests render it in node): every section, each hidden when empty. */
export function BrandStoreView({
  d,
  role,
  nav,
  group,
  onGroup,
  letters,
  mark,
  asOf,
  all,
}: {
  d: BrandStore;
  role: Role;
  nav: ShopNav;
  group: string | undefined;
  onGroup: (g: string | undefined) => void;
  /** The brand's current letters; null while unknown or for a role without `letters.view`. */
  letters: readonly LetterCard[] | null;
  mark: (s: BrandStoreSection) => void;
  asOf?: string;
  all: (total: number) => ReactNode;
}) {
  const slug = d.brand.slug;
  const setGroup = onGroup;
  const sections = brandStoreSections(d, letters?.length ?? null);
  const has = (s: BrandStoreSection) => sections.includes(s);
  const product = (s: BrandStoreSection) => (id: string) => {
    mark(s);
    nav.open({ name: 'product', id });
  };
  const seeAll = (s: BrandStoreSection) => () => {
    const query = brandSectionQuery(slug, s, group);
    if (query === null) return;
    mark(s);
    nav.open({ name: 'products', query });
  };
  const total = d.groups.reduce((n, g) => n + g.count, 0);

  return (
    <ScrollView style={m_.scroll} contentContainerStyle={m_.body}>
      <BackRow label={nav.backLabel} onPress={nav.back} />
      <View style={b.head}>
        <Band d={d} role={role} />
        {has('groups') && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={b.chips}
            accessibilityLabel={`Types from ${d.brand.name}`}
          >
            <Chip
              label="All"
              count={total}
              on={group === undefined}
              onPress={() => {
                mark('groups');
                setGroup(undefined);
              }}
            />
            {d.groups.map((g) => (
              <Chip
                key={g.slug}
                label={g.name}
                count={g.count}
                on={group === g.slug}
                onPress={() => {
                  mark('groups');
                  setGroup(group === g.slug ? undefined : g.slug);
                }}
              />
            ))}
          </ScrollView>
        )}
      </View>
      {has('offers') && (
        <Sheet label={BRAND_STORE_TITLE.offers}>
          <SectionHeader
            title={BRAND_STORE_TITLE.offers}
            link="See all"
            onLink={() => {
              mark('offers');
              nav.open({ name: 'offers', filter: { brand: slug } });
            }}
          />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={b.offers}
          >
            {d.offers.map((o) => (
              <OfferTile
                key={o.id}
                o={o}
                width={260}
                onOpen={(id) => {
                  mark('offers');
                  nav.open({ name: 'offer', id });
                }}
              />
            ))}
          </ScrollView>
        </Sheet>
      )}
      {(
        [
          ['bestsellers', d.bestsellers],
          ['new', d.newLaunches],
          ['bundles', d.bundles],
        ] as const
      ).map(([s, items]) =>
        has(s) ? (
          <Sheet key={s} label={BRAND_STORE_TITLE[s]}>
            <SectionHeader title={BRAND_STORE_TITLE[s]} link="See all" onLink={seeAll(s)} />
            <ProductRail items={items} onOpen={product(s)} />
          </Sheet>
        ) : null,
      )}
      {has('all') && all(group === undefined ? total : d.total)}
      {has('letters') && letters && (
        <Sheet label={BRAND_STORE_TITLE.letters}>
          <SectionHeader
            title={BRAND_STORE_TITLE.letters}
            link="See all"
            onLink={() => {
              mark('letters');
              nav.openLetters?.(d.brand.code);
            }}
          />
          {letters.slice(0, BRAND_STORE_LETTERS).map((l) => (
            <LetterRow
              key={l.id}
              letter={l}
              onOpen={(id) => {
                mark('letters');
                nav.openLetter?.(id);
              }}
            />
          ))}
        </Sheet>
      )}
      <UpdatedLine asOf={asOf} what="Catalogue" />
    </ScrollView>
  );
}

const b = StyleSheet.create({
  head: { backgroundColor: t.cardBg },
  band: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 18,
    paddingLeft: 22,
    paddingRight: 16,
    backgroundColor: t.amber100,
    overflow: 'hidden',
  },
  edge: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 6, backgroundColor: t.amber500 },
  bandText: { flex: 1, gap: 2 },
  kicker: { fontFamily: fontFamily.semibold, fontSize: 13, lineHeight: 18, color: t.amber800 },
  name: {
    fontFamily: fontFamily.bold,
    fontSize: 38,
    lineHeight: 42,
    letterSpacing: -1.2,
    color: t.ink900,
  },
  tag: {
    marginTop: 4,
    fontFamily: fontFamily.regular,
    fontSize: 13,
    lineHeight: 18,
    color: t.ink700,
  },
  note: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 16, color: t.ink600 },
  art: {
    width: 104,
    height: 104,
    borderRadius: r.card,
    overflow: 'hidden',
    backgroundColor: t.photoBg,
  },
  chips: { gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
  offers: { gap: cardGap + 2 },
  sorts: { gap: 8, paddingBottom: 10 },
});
