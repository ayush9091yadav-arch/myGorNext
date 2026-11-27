import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type ScrollViewInstance,
} from 'react-native';
import {
  BRAND_STORE_LETTERS,
  BRAND_STORE_TITLE,
  BRAND_STORE_TILES_MAX,
  BrandStoreResponse,
  LOGO_FACTS,
  LettersResponse,
  NO_PRICE_ROLE,
  ProductsResponse,
  brandCountLineShort,
  brandSearchHint,
  brandSearchLabel,
  brandStorePath,
  brandStoreSections,
  brandKit,
  brandRails,
  brandSectionQuery,
  brandTabs,
  can,
  kitByKey,
  productsPath,
  productsText,
  storeCardBadges,
  heroPhotos,
  inkOn,
  railIds,
  storeLook,
  storeRanges,
  wordmark,
  type StoreLook,
  type StoreRange,
  type BrandKit,
  type BrandStore,
  type BrandStoreSection,
  type LetterCard,
  type ProductCard,
  type ProductSort,
  type Role,
} from '@mygronext/shared';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { ApiError, apiGet } from '../api/client';
import { SkeletonProductGrid } from '../ui/Skeleton';
import { LetterRow } from '../account/LettersScreen';
import { Chip, SectionHeader, Sheet } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { OrderingContext } from '../ordering/context';
import { Icon } from '../account/icons';
import { cardGap, fontFamily, t } from '../theme';
import { recordUsage, useUsageView } from '../usage';
import { SORT_CHIP, mayPrice, sortChips, type ShopNav } from './model';
import { m_ } from './ShopScreens';
import { LogoMark, logoSource } from './BrandLogo';
import {
  BackRow,
  CATEGORY_GLYPH,
  CatalogueNotice,
  OfferTile,
  Photo,
  PhotoOnWhite,
  ProductGrid,
  ProductRail,
  UpdatedLine,
} from './ui';

/** The store's kit: the showcase's, else the brand's own (an older API sends none). */
export function storeKit(d: Pick<BrandStore, 'brand' | 'showcase'>): BrandKit | null {
  return (d.showcase.kit === null ? null : kitByKey(d.showcase.kit)) ?? brandKit(d.brand.slug);
}

/** A brand's store, narrowed to one of its item groups when given (Ruling 418). */
export const brandStoreQueryPath = (slug: string, group?: string): string =>
  group === undefined
    ? brandStorePath(slug)
    : `${brandStorePath(slug)}?group=${encodeURIComponent(group)}`;

/** "All products": the brand's list in place, with the list's sort chips and "Show more". */
function AllProducts({
  slug,
  group,
  title,
  total,
  role,
  nav,
  mark,
}: {
  slug: string;
  group?: string;
  /** "All products", or the picked group's name (Ruling 421). */
  title: string;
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
    <Sheet label={title}>
      <SectionHeader
        title={`${title} (${total})`}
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
      <CatalogueNotice q={q} loading={<SkeletonProductGrid cards={6} />} />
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

/** Ruling 421: the brand's wordmark tile (no logo until a brand confirms one, decision 105). */
function Wordmark({ name }: { name: string }) {
  // a wide box, like Amazon's logo slot
  const w = wordmark(name, 96, 56);
  return (
    <View style={b.mark} importantForAccessibility="no-hide-descendants">
      {w.lines.map((l) => (
        <Text
          key={l}
          style={[b.markText, { fontSize: w.size, lineHeight: Math.round(w.size * 1.1) }]}
        >
          {l}
        </Text>
      ))}
    </View>
  );
}

/**
 * Ruling 441 (owner 25-11-2026, "ours is very bland"), as the hero of amazon.in/stores/HP: the
 * brand's colour block (the official logo in its white slot, the name, the real count line, a
 * yellow "Shop all", a quiet customer offer link), then a soft panel in the brand's colour with
 * up to three real catalogue photos of its range. No lifestyle picture or brand art (Ruling 440).
 */
function Hero({
  d,
  role,
  look,
  onAll,
  onOffers,
}: {
  d: BrandStore;
  role: Role;
  look: StoreLook;
  onAll: () => void;
  onOffers: () => void;
}) {
  const kit = storeKit(d);
  const name = kit?.name ?? d.brand.name;
  const facts = kit ? LOGO_FACTS[kit.key] : undefined;
  const uri = d.showcase.logo ?? (kit ? logoSource(kit.key) : null);
  const aspect =
    d.showcase.logo !== null ? (facts?.aspect ?? kit?.logo ?? 2) : (facts?.aspect ?? kit?.logo);
  const photos = heroPhotos(d);
  const total = d.groups.reduce((n, g) => n + g.count, 0) || d.total;
  const glyph = CATEGORY_GLYPH[d.categories[0] ?? 'OTHER'];
  const ink = { color: look.bandInk };
  return (
    <View>
      <View style={[b.band, { backgroundColor: look.band }]}>
        <View style={b.hero}>
          {uri !== null && aspect != null && kit !== null ? (
            <View style={b.logoSlot}>
              <LogoMark
                uri={uri}
                aspect={aspect}
                weight={kit.weight}
                box={{ w: 84, h: 42 }}
                name={kit.name}
                fill={0.8}
              />
            </View>
          ) : (
            <Wordmark name={name} />
          )}
          <View style={b.heroText}>
            <Text style={[b.name, ink]} accessibilityRole="header" numberOfLines={2}>
              {name}
            </Text>
            <Text style={[b.line, ink]} numberOfLines={1}>
              {brandCountLineShort(d)}
            </Text>
          </View>
        </View>
        {!mayPrice(role) && <Text style={[b.note, ink]}>{NO_PRICE_ROLE}</Text>}
        <View style={b.acts}>
          <Pressable accessibilityRole="button" onPress={onAll} style={b.allBtn}>
            <Text style={b.allText}>{`Shop all ${productsText(total)}`}</Text>
          </Pressable>
          {d.offers.length > 0 && (
            <Pressable accessibilityRole="button" onPress={onOffers} style={b.offerLink}>
              <Text style={[b.offerText, ink]}>
                {d.offers.length === 1 ? '1 customer offer' : `${d.offers.length} customer offers`}
              </Text>
            </Pressable>
          )}
        </View>
      </View>
      {photos.length > 0 && <Shelf ids={photos} look={look} glyph={glyph} />}
    </View>
  );
}

/** Ruling 441: real catalogue photos standing on a soft panel of the brand's colour. */
function Shelf({
  ids,
  look,
  glyph,
}: {
  ids: readonly string[];
  look: StoreLook;
  glyph?: (typeof CATEGORY_GLYPH)[keyof typeof CATEGORY_GLYPH];
}) {
  return (
    <View
      style={[b.shelf, { backgroundColor: look.soft }]}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      {ids.slice(0, 3).map((id, i) => (
        <Photo
          key={id}
          id={id}
          glyph={glyph}
          blend={look.soft}
          style={[b.shelfPhoto, ids.length === 3 && i === 1 && b.shelfMid]}
        />
      ))}
    </View>
  );
}

/**
 * Ruling 441: "Shop by category" as Amazon's category banners: a wide tile per group on a soft
 * panel of the brand's colours (taking turns), its name, the real count and "Shop now", its real
 * catalogue photo large (or the honest grey box with the category's outline icon). Over three
 * groups, two tiles a row.
 */
function CategoryTiles({
  d,
  look,
  onGroup,
}: {
  d: BrandStore;
  look: StoreLook;
  onGroup: (g: string) => void;
}) {
  const glyph = CATEGORY_GLYPH[d.categories[0] ?? 'OTHER'];
  const tiles = d.groups.slice(0, BRAND_STORE_TILES_MAX);
  const wide = tiles.length <= 3;
  return (
    <Sheet label={BRAND_STORE_TITLE.groups}>
      <SectionHeader title={BRAND_STORE_TITLE.groups} />
      <View style={b.tiles}>
        {tiles.map((g, i) => {
          const bg = i % 2 === 1 ? look.soft2 : look.soft;
          return (
            <Pressable
              key={g.slug}
              accessibilityRole="button"
              accessibilityLabel={`${g.name}, ${productsText(g.count)}`}
              onPress={() => onGroup(g.slug)}
              style={[b.tile, wide ? b.tileWide : b.tileHalf, { backgroundColor: bg }]}
            >
              <View style={wide ? b.tileTextWide : b.tileText}>
                <Text style={[b.tileName, wide && b.tileNameWide]} numberOfLines={2}>
                  {g.name}
                </Text>
                <Text style={b.tileN}>{productsText(g.count)}</Text>
                <Text style={b.tileGo}>Shop now ›</Text>
              </View>
              <Photo
                id={g.photo?.id}
                glyph={glyph}
                blend={bg}
                style={wide ? b.tilePhotoWide : b.tilePhoto}
              />
            </Pressable>
          );
        })}
      </View>
    </Sheet>
  );
}

/**
 * Ruling 441: "Shop by range": a colour block per sub-brand line, Gaming or big category (the
 * line's own colour or the brand's), the real models and spec range, a yellow "Shop <range>",
 * then its products as the usual cards, or its real photos on a soft panel. Never brand art.
 */
function Ranges({
  ranges,
  look,
  onProduct,
  onRange,
}: {
  ranges: readonly StoreRange[];
  look: StoreLook;
  onProduct: (id: string) => void;
  onRange: (r: StoreRange) => void;
}) {
  return (
    <Sheet label={BRAND_STORE_TITLE.showcase}>
      <SectionHeader title={BRAND_STORE_TITLE.showcase} />
      <View style={b.ranges}>
        {ranges.map((r) => {
          const ink = { color: inkOn(r.color) };
          return (
            <View key={r.key} style={b.range}>
              <View style={[b.rangeBand, { backgroundColor: r.color }]}>
                <Text style={[b.rangeName, ink]} accessibilityRole="header">
                  {r.title}
                </Text>
                {r.tagline !== null && <Text style={[b.rangeLine, ink]}>{r.tagline}</Text>}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => onRange(r)}
                  style={[b.allBtn, b.rangeBtn]}
                >
                  <Text style={b.allText}>{`Shop ${r.title}`}</Text>
                </Pressable>
              </View>
              {r.products.length > 0 ? (
                <View style={b.rangeItems}>
                  <ProductRail
                    items={r.products}
                    onOpen={onProduct}
                    badges={(p) => storeCardBadges(p, 'showcase')}
                  />
                </View>
              ) : (
                <Shelf ids={r.photos} look={look} />
              )}
            </View>
          );
        })}
      </View>
    </Sheet>
  );
}

/** About how wide the tab row draws (14 px a side, about 8 px a letter at 14 px). */
export const tabsWidth = (labels: readonly string[]): number =>
  labels.reduce((n, l) => n + 28 + l.length * 8, 0);

/** The store search's state, kept by the screen (the view stays hook-free). */
export interface StoreSearch {
  open: boolean;
  words: string;
  setOpen: (open: boolean) => void;
  setWords: (words: string) => void;
}

/**
 * Ruling 421: the store bar, pinned under the screen's top: the tabs (All, the groups, Customer
 * offers; review P1 points 34-35: the store's one slim category row, and the offers' only
 * place), scrolling sideways, and the brand's search (an icon that opens the field over the tabs).
 */
function Bar({
  d,
  group,
  offers,
  onGroup,
  onOffers,
  search,
  onSearch,
  width = 390,
  look,
}: {
  /** The screen's width: the tabs' cue shows when they run past it. */
  width?: number;
  /**
   * Owner 27-11 ("all stores look generic"; as on the web): the tab row in the brand's colour,
   * its words and the open tab's line in the ink that reads on it. Absent: the white bar.
   */
  look?: StoreLook;
  d: BrandStore;
  group: string | undefined;
  /** The Customer offers tab is open. */
  offers: boolean;
  onGroup: (g: string | undefined) => void;
  onOffers: () => void;
  search: StoreSearch;
  onSearch: (q: string) => void;
}) {
  const label = brandSearchLabel(d.brand.name);
  const tabs = brandTabs(d);
  const bar = b.bar;
  // no tabs: the bar is the search field itself
  if (search.open || tabs.length === 0)
    return (
      <View style={bar}>
        <View style={b.searchRow}>
          <TextInput
            style={b.field}
            value={search.words}
            onChangeText={search.setWords}
            placeholder={brandSearchHint(d.brand.name)}
            placeholderTextColor={t.ink600}
            accessibilityLabel={label}
            autoFocus={tabs.length > 0}
            returnKeyType="search"
            maxLength={120}
            onSubmitEditing={() => onSearch(search.words)}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Search"
            onPress={() => onSearch(search.words)}
            style={b.go}
          >
            <Icon name="search" size={20} color={t.btnText} />
          </Pressable>
          {tabs.length > 0 && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close search"
              onPress={() => search.setOpen(false)}
              style={b.iconBtn}
            >
              <Icon name="close" size={20} color={t.ink900} />
            </Pressable>
          )}
        </View>
      </View>
    );
  // Fable 24-11: when the tabs run past the screen, a fade and a chevron at the row's edge say
  // the row scrolls (the last tab no longer looks cut by mistake)
  const more = tabsWidth(tabs.map((x) => x.label)) > width - 48;
  const ink = look ? { color: look.bandInk } : undefined;
  const fade = look ? look.band : t.cardBg;
  return (
    <View style={[bar, look && { backgroundColor: look.band }]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={b.tabs}
        accessibilityRole="tablist"
        accessibilityLabel={`${d.brand.name} store`}
        style={b.tabsScroll}
      >
        {tabs.map((x) => {
          const isOffers = x.key === 'offers';
          const g = 'group' in x ? x.group : undefined;
          const on = isOffers ? offers : !offers && group === g;
          return (
            <Pressable
              key={x.key}
              accessibilityRole="tab"
              accessibilityLabel={x.label}
              accessibilityState={{ selected: on }}
              onPress={() => (isOffers ? onOffers() : onGroup(g))}
              style={b.tab}
            >
              <Text style={[b.tabText, ink, on && b.tabTextOn]}>{x.label}</Text>
              {on && <View style={[b.tabLine, look && { backgroundColor: look.bandInk }]} />}
            </Pressable>
          );
        })}
      </ScrollView>
      {more && (
        <View style={b.more} pointerEvents="none" importantForAccessibility="no-hide-descendants">
          <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
            <Defs>
              <LinearGradient id="bs-tabs-fade" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor={fade} stopOpacity="0" />
                <Stop offset="0.55" stopColor={fade} stopOpacity="1" />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#bs-tabs-fade)" />
          </Svg>
          <Icon name="chevron" size={18} color={look ? look.bandInk : t.ink700} />
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => search.setOpen(true)}
        style={b.iconBtn}
      >
        <Icon name="search" size={22} color={look ? look.bandInk : t.ink900} />
      </Pressable>
    </View>
  );
}

/**
 * Ruling 418 as Amazon's brand stores (Rulings 421, 440; the `brand` Shop route): the white
 * header (logo, name, count), the store bar (pinned; tabs and search), "Shop by category" (a real
 * catalogue photo per group), the Bestsellers and New launches rows, the grid with its sort chips
 * and Filters, then the brand's latest letters. No brand art, stage or "About" range (Ruling
 * 440). The brand's customer offers are only on the "Customer offers" tab. Product photos sit on
 * white. Read through the query cache, so it opens offline from the saved copy (Ruling 396).
 * Never stock; no ratings.
 */
export function BrandStoreScreen({ slug, role, nav }: { slug: string; role: Role; nav: ShopNav }) {
  const [group, setGroup] = useState<string | undefined>(undefined);
  const [offers, setOffers] = useState(false);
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
  const { width } = useWindowDimensions();
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState('');
  const scroll = useRef<ScrollViewInstance>(null);
  const at = useRef({ y: 0, bar: 0 });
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
      offers={offers}
      onGroup={(g) => {
        setOffers(false);
        setGroup(g);
        // back to the top of the store's content when the bar is pinned (no jump otherwise)
        if (at.current.y > at.current.bar) scroll.current?.scrollTo({ y: at.current.bar });
      }}
      onOffers={() => {
        setOffers(true);
        if (at.current.y > at.current.bar) scroll.current?.scrollTo({ y: at.current.bar });
      }}
      letters={letters}
      mark={mark}
      asOf={q.asOf ?? last?.asOf}
      search={{ open, words, setOpen, setWords }}
      onBarAt={(y) => {
        at.current.bar = y;
      }}
      onScrollY={(y) => {
        at.current.y = y;
      }}
      scrollRef={scroll}
      width={width}
      all={(total) => (
        <AllProducts
          slug={slug}
          group={group}
          title={d.groups.find((g) => g.slug === group)?.name ?? BRAND_STORE_TITLE.all}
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
  offers = false,
  onGroup,
  onOffers,
  letters,
  mark,
  asOf,
  all,
  search,
  onBarAt,
  onScrollY,
  scrollRef,
  width,
}: {
  /** The screen's width (the tabs' fade shows when they run past it). */
  width?: number;
  d: BrandStore;
  role: Role;
  nav: ShopNav;
  group: string | undefined;
  /** Review P1 point 35: the Customer offers tab is open. */
  offers?: boolean;
  onGroup: (g: string | undefined) => void;
  onOffers?: () => void;
  /** The brand's current letters; null while unknown or for a role without `letters.view`. */
  letters: readonly LetterCard[] | null;
  mark: (s: BrandStoreSection) => void;
  asOf?: string;
  all: (total: number) => ReactNode;
  search: StoreSearch;
  onBarAt?: (y: number) => void;
  onScrollY?: (y: number) => void;
  scrollRef?: RefObject<ScrollViewInstance | null>;
}) {
  const slug = d.brand.slug;
  const sections = brandStoreSections(
    d,
    letters?.length ?? null,
    group,
    offers ? 'offers' : 'grid',
  );
  const has = (s: BrandStoreSection) => sections.includes(s);
  const product = (s: BrandStoreSection) => (id: string) => {
    mark(s);
    nav.open({ name: 'product', id });
  };
  const pick = (g: string | undefined) => {
    mark('groups');
    onGroup(g);
  };
  const total = d.groups.reduce((n, g) => n + g.count, 0);
  const onSearch = (words: string) => {
    const q = words.trim();
    if (q) nav.open({ name: 'products', query: { q, brand: slug } });
  };
  const rails = brandRails(d);
  const look = storeLook(storeKit(d));
  const ranges = has('showcase') ? storeRanges(d, group, railIds(d)) : [];
  const rail = (s: 'bestsellers' | 'new', items: readonly ProductCard[]) => (
    <Sheet key={s} label={BRAND_STORE_TITLE[s]}>
      <SectionHeader
        title={BRAND_STORE_TITLE[s]}
        link="See all"
        onLink={() => {
          mark(s);
          const query = brandSectionQuery(slug, s);
          if (query) nav.open({ name: 'products', query });
        }}
      />
      {/* owner 27-11: the brand's soft colour behind its rows, white cards on it (as the web) */}
      <View style={[b.railPanel, { backgroundColor: look.soft }]}>
        <ProductRail items={items} onOpen={product(s)} badges={(p) => storeCardBadges(p, s)} />
      </View>
    </Sheet>
  );

  return (
    <PhotoOnWhite.Provider value>
      <ScrollView
        ref={scrollRef}
        style={m_.scroll}
        contentContainerStyle={m_.body}
        stickyHeaderIndices={[2]}
        scrollEventThrottle={64}
        onScroll={(e) => onScrollY?.(e.nativeEvent.contentOffset.y)}
      >
        <BackRow label={nav.backLabel} onPress={nav.back} />
        <Hero
          d={d}
          role={role}
          look={look}
          onAll={() => {
            mark('all');
            nav.open({ name: 'products', query: { brand: slug } });
          }}
          onOffers={() => {
            mark('offers');
            onOffers?.();
          }}
        />
        <View onLayout={(e) => onBarAt?.(e.nativeEvent.layout.y)}>
          <Bar
            d={d}
            group={group}
            offers={offers}
            onGroup={pick}
            onOffers={() => {
              mark('offers');
              onOffers?.();
            }}
            search={search}
            onSearch={onSearch}
            width={width}
            look={look}
          />
        </View>
        {has('offers') && (
          <Sheet label={BRAND_STORE_TITLE.offers}>
            <SectionHeader
              title={BRAND_STORE_TITLE.offers}
              link={d.offers.length > 3 ? 'See all' : undefined}
              onLink={() => {
                mark('offers');
                nav.open({ name: 'offers', filter: { brand: slug } });
              }}
            />
            <View style={b.offerList}>
              {d.offers.map((o) => (
                <OfferTile
                  key={o.id}
                  o={o}
                  inStore
                  onOpen={(id) => {
                    mark('offers');
                    nav.open({ name: 'offer', id });
                  }}
                />
              ))}
            </View>
          </Sheet>
        )}
        {has('groups') && <CategoryTiles d={d} look={look} onGroup={pick} />}
        {has('bestsellers') && rail('bestsellers', rails.bestsellers)}
        {ranges.length > 0 && (
          <Ranges
            ranges={ranges}
            look={look}
            onProduct={product('showcase')}
            onRange={(r) => {
              mark('showcase');
              nav.open({ name: 'products', query: r.query });
            }}
          />
        )}
        {has('new') && rail('new', rails.newLaunches)}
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
    </PhotoOnWhite.Provider>
  );
}

const b = StyleSheet.create({
  // Ruling 441: the hero's colour block and its shelf of real photos
  band: { paddingVertical: 18, paddingHorizontal: 16, gap: 12 },
  hero: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  acts: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16 },
  allBtn: {
    minHeight: 44,
    paddingHorizontal: 20,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.btnPrimary,
  },
  allText: { fontFamily: fontFamily.bold, fontSize: 15, color: t.btnText },
  offerLink: { minHeight: 44, justifyContent: 'center' },
  offerText: {
    fontFamily: fontFamily.semibold,
    fontSize: 14,
    textDecorationLine: 'underline',
  },
  shelf: {
    height: 150,
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingBottom: 10,
  },
  shelfPhoto: { width: '33%', aspectRatio: 1, borderRadius: 0 },
  shelfMid: { width: '38%' },
  mark: {
    width: 96,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: t.btnSecondaryEdge,
    borderRadius: 12,
    backgroundColor: t.surface,
  },
  // Ruling 440: the official logo in Amazon's logo slot (white, 1 px edge)
  logoSlot: {
    width: 96,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
  },
  markText: { fontFamily: fontFamily.bold, color: t.btnText, letterSpacing: -0.5 },
  heroText: { flex: 1, gap: 2 },
  name: { fontFamily: fontFamily.bold, fontSize: 28, lineHeight: 32, color: t.btnText },
  line: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.ink600 },
  note: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 16, color: t.ink600 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 48,
    paddingLeft: 4,
    borderTopWidth: 1,
    borderTopColor: t.line200,
    borderBottomWidth: 1,
    borderBottomColor: t.btnSecondaryEdge,
    backgroundColor: t.cardBg,
  },
  tabsScroll: { flex: 1 },
  tabs: { alignItems: 'stretch' },
  tab: {
    minWidth: 44,
    height: 46,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabText: { fontFamily: fontFamily.medium, fontSize: 14, color: t.btnText },
  tabTextOn: { fontFamily: fontFamily.bold },
  tabOffers: { fontFamily: fontFamily.semibold, color: t.amber800 },
  tabLine: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 0,
    height: 3,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
    backgroundColor: t.btnBuy,
  },
  iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  railPanel: { marginHorizontal: -8, paddingVertical: 10, paddingHorizontal: 8, borderRadius: 10 },
  more: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 44,
    width: 44,
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingRight: 2,
  },
  searchRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 12 },
  field: {
    flex: 1,
    height: 40,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: t.ink500,
    borderRadius: 8,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    color: t.btnText,
  },
  go: {
    width: 44,
    height: 40,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.btnPrimary,
  },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10 },
  tile: { borderRadius: 12, overflow: 'hidden' },
  tileWide: {
    width: '100%',
    height: 148,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 18,
  },
  tileHalf: { width: '48.5%', height: 210, paddingTop: 14, paddingHorizontal: 12 },
  tileText: { gap: 2 },
  tileTextWide: { flex: 1, gap: 2 },
  tilePhoto: { width: '100%', flex: 1, aspectRatio: undefined, borderRadius: 0 },
  tilePhotoWide: { width: '54%', height: '100%', aspectRatio: undefined, borderRadius: 0 },
  tileName: { fontFamily: fontFamily.bold, fontSize: 18, lineHeight: 22, color: t.btnText },
  tileNameWide: { fontSize: 22, lineHeight: 26 },
  tileN: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  tileGo: {
    marginTop: 4,
    fontFamily: fontFamily.bold,
    fontSize: 13,
    lineHeight: 18,
    color: t.btnText,
  },
  ranges: { gap: 14 },
  range: { borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: t.line200 },
  rangeBand: { padding: 16, gap: 4, alignItems: 'flex-start' },
  rangeName: { fontFamily: fontFamily.bold, fontSize: 24, lineHeight: 28 },
  rangeLine: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20 },
  rangeBtn: { marginTop: 10 },
  rangeItems: { paddingVertical: 12 },
  offers: { gap: cardGap + 2 },
  offerList: { gap: cardGap + 2 },
  sorts: { gap: 8, paddingBottom: 10 },
});
