import { useShowAll } from './useShowAll';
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
  Image,
  Platform,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type ScrollViewInstance,
} from 'react-native';
import { Pressable } from '../ui/Press';
import { SheetModal, SheetOutside, SheetPanel, SheetPresence, SheetScrim } from '../ui/Sheet';
import { EdgeScroll, Band, useBleed } from '../ui/Bleed';
import {
  BRAND_STORE_LETTERS,
  BRAND_STORE_TITLE,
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
  cardTitle,
  kitByKey,
  modelText,
  tint,
  productsPath,
  productsText,
  storeCardBadges,
  heroPhotos,
  storeLook,
  storeBanners,
  storeHeroSlide,
  storeHeroText,
  storeMosaic,
  storeSchemes as gronextLetters,
  letterMeta,
  SCHEME_TAG,
  wordmark,
  type MosaicTile,
  type ArtImage,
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
import { FocalArt, LogoMark, logoSource } from './BrandLogo';
import {
  BackRow,
  CATEGORY_GLYPH,
  CatalogueNotice,
  ClampedName,
  OfferTile,
  Photo,
  PhotoOnWhite,
  PriceFig,
  ProductGrid,
  ProductRail,
  UpdatedLine,
  priceView,
} from './ui';
import { az, bannerTone } from '../amazon';
import { artTopics, artUrl, useDemoArt, type DemoArtManifest } from './demoArt';
import { useContentWidth, useRightInset, useStatusCorner, useWindow } from '../ui/useLayout';
import { gridCellPct, gridColumns, heroImageHeight } from '../ui/layout';
import { SHEET_MAX, sheetAsideMax } from '../ui/layout';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { pressedFx } from '../ui/ds';

/** The store's kit: the showcase's, else the brand's own (an older API sends none). */
export function storeKit(d: Pick<BrandStore, 'brand' | 'showcase'>): BrandKit | null {
  return (d.showcase.kit === null ? null : kitByKey(d.showcase.kit)) ?? brandKit(d.brand.slug);
}

/** A brand's store, narrowed to one of its item groups when given (Ruling 418). */
export const brandStoreQueryPath = (slug: string, group?: string): string =>
  group === undefined
    ? brandStorePath(slug)
    : `${brandStorePath(slug)}?group=${encodeURIComponent(group)}`;

/** "All products": the brand's list in place, with the list's sort chips and "Show all". */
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

  const showMore = async (): Promise<boolean> => {
    if (!next || busy) return false;
    setBusy(true);
    setError('');
    try {
      const res = await apiGet(productsPath(query, next), ProductsResponse);
      setMore((m) => ({
        items: [...(m?.items ?? []), ...res.data.items],
        next: res.data.nextCursor,
      }));
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'bad_cursor') {
        setMore(null);
        q.retry();
        return false;
      }
      setError('More products could not be loaded. Try again.');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const showAll = useShowAll({
    next,
    remaining: (data?.total ?? 0) - items.length,
    busy,
    load: showMore,
    resetKey: productsPath(query),
  });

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
      <EdgeScroll horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={b.sorts}>
        {sorts.map((x) => (
          <Chip key={x} label={SORT_CHIP[x]} on={x === sort} onPress={() => setSort(x)} />
        ))}
      </EdgeScroll>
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
      {next && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ busy, disabled: busy }}
          disabled={busy}
          onPress={showAll.start}
          style={({ pressed }) => [m_.more, pressed && pressedFx]}
        >
          <Text style={m_.moreText}>{busy ? 'Loading…' : 'Show all'}</Text>
        </Pressable>
      )}
      {error !== '' && <Text style={[m_.count, m_.bad]}>{error}</Text>}
      {showAll.sentinel && (
        <View ref={showAll.sentinelRef} collapsable={false} style={{ height: 1 }} />
      )}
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
 * Owner 27-11-2026 (photo of Amazon's HP store): the white "Welcome to HP" header: the brand's
 * logo in a round white slot, the words large and bold, a slanted bar of the brand's colour at
 * the right edge; the real count line under the words. A viewer still sees the no-price line.
 */
function Welcome({ d, role, look }: { d: BrandStore; role: Role; look: StoreLook }) {
  const kit = storeKit(d);
  const name = kit?.name ?? d.brand.name;
  const facts = kit ? LOGO_FACTS[kit.key] : undefined;
  const uri = d.showcase.logo ?? (kit ? logoSource(kit.key) : null);
  const aspect =
    d.showcase.logo !== null ? (facts?.aspect ?? kit?.logo ?? 2) : (facts?.aspect ?? kit?.logo);
  return (
    <Band style={b.welcome}>
      <View style={[b.slant, { backgroundColor: look.band }]} importantForAccessibility="no" />
      <View style={b.welcomeRow}>
        {uri !== null && aspect != null && kit !== null ? (
          <View style={b.logoCircle}>
            <LogoMark
              uri={uri}
              aspect={aspect}
              weight={kit.weight}
              box={{ w: 46, h: 30 }}
              name={kit.name}
              fill={0.9}
            />
          </View>
        ) : (
          <Wordmark name={name} />
        )}
        <View style={b.heroText}>
          <Text style={b.name} accessibilityRole="header" numberOfLines={2}>
            {`Welcome to ${name}`}
          </Text>
          <Text style={b.line} numberOfLines={1}>
            {brandCountLineShort(d)}
          </Text>
        </View>
      </View>
      {!mayPrice(role) && <Text style={b.note}>{NO_PRICE_ROLE}</Text>}
    </Band>
  );
}

/**
 * The store's hero (owner 27-11; v3 "like amazon"): a lifestyle picture when the demo art has one
 * for the brand, else the brand's bundled art slide (Ruling 423), else its real product photos on
 * its soft colour. Big words at its foot (Amazon's "Collaborate without limits": the slide's own
 * headline and real count line) and a dark "See products" pill at its bottom left.
 */
function StoreHero({
  d,
  look,
  art,
  width,
  onAll,
}: {
  d: BrandStore;
  look: StoreLook;
  art: { uri: string; focus?: 'left' | 'right' | 'center' } | null;
  width: number;
  onAll: () => void;
}) {
  const photos = heroPhotos(d);
  const glyph = CATEGORY_GLYPH[d.categories[0] ?? 'OTHER'];
  const win = useWindow();
  // Ruling 467: on a wide window the hero is held to 40% of the window's height
  const h = heroImageHeight(win.width, Math.round(width * 0.62), win.height);
  const total = d.groups.reduce((n, g) => n + g.count, 0) || d.total;
  const slide = art === null ? storeHeroSlide(d) : null;
  const text = storeHeroText(d);
  if (art === null && slide === null && photos.length === 0)
    return (
      <Band style={b.heroPlain}>
        <SeeProducts total={total} onPress={onAll} />
      </Band>
    );
  const pictured = art !== null || slide?.image != null;
  // Ruling 478: the picture runs under the right safe area; its words stay inside it
  const inset = useRightInset();
  return (
    <Band style={[b.heroBox, { height: h }]}>
      <ArtOr art={art}>
        {slide?.image ? (
          <FocalArt img={slide.image} aspect={width / h} style={StyleSheet.absoluteFill} />
        ) : (
          <Shelf ids={photos} look={look} glyph={glyph} height={h} />
        )}
      </ArtOr>
      {pictured && <View style={b.heroShade} importantForAccessibility="no" />}
      <View style={[b.heroWords, !pictured && b.heroWordsShelf, { right: 14 + inset }]}>
        <Text
          style={[b.heroHead, !pictured && b.heroInk]}
          numberOfLines={2}
          adjustsFontSizeToFit
          minimumFontScale={0.6}
        >
          {text.headline}
        </Text>
        <Text style={[b.heroSub, !pictured && b.heroInk]} numberOfLines={2}>
          {text.sub}
        </Text>
      </View>
      <View style={b.seeWrap}>
        <SeeProducts total={total} onPress={onAll} />
      </View>
    </Band>
  );
}

/** The slide the hero shows (none when the demo's own picture is used). */
const heroSlideId = (d: BrandStore, art: { uri: string } | null): string | null =>
  art !== null ? null : (storeHeroSlide(d)?.id ?? null);

/**
 * v3: the GroNext scheme spot under the hero (owner: GroNext own scheme letters, never a brand
 * consumer offer, take the prominent places): the newest current one and its dates.
 */
export function SchemeSpot({
  items,
  onOpen,
}: {
  items: readonly LetterCard[];
  onOpen: (id: string) => void;
}) {
  const bleed = useBleed();
  const top = items[0];
  if (!top) return null;
  const m = letterMeta(top);
  const tag = SCHEME_TAG;
  const line = [m.valid, items.length > 1 ? `+${items.length - 1} more` : null]
    .filter(Boolean)
    .join(' · ');
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${tag}: ${top.title}. Read the letter`}
      onPress={() => onOpen(top.id)}
      style={({ pressed }) => [bleed(b.scheme), pressed && pressedFx]}
    >
      <View style={b.schemeIc}>
        <Icon name="percent" size={24} color="#0F1111" />
      </View>
      <View style={b.schemeText}>
        <Text style={b.schemeLabel}>{tag}</Text>
        <Text style={b.schemeTitle} numberOfLines={2}>
          {top.title}
        </Text>
        {line !== '' && <Text style={b.schemeLabel}>{line}</Text>}
        <Text style={b.schemeGo}>Read the letter ›</Text>
      </View>
    </Pressable>
  );
}

/**
 * v3: "Shop by category" as Amazon's store tiles (HyperX "Microphones"…): two a row, the brand
 * small, the group's name large over a hairline, then its picture (the demo's lifestyle picture
 * for it, else its real catalogue photo on the brand's soft colour) and its real count.
 */
export function CategoryTiles({
  d,
  name,
  look,
  picture,
  onGroup,
}: {
  d: BrandStore;
  name: string;
  look: StoreLook;
  picture: (topics: readonly string[]) => { uri: string } | null;
  onGroup: (g: string) => void;
}) {
  const glyph = CATEGORY_GLYPH[d.categories[0] ?? 'OTHER'];
  const win = useWindow();
  // Ruling 467: 3 or 4 tiles a row on a wide window, so a tile stays about a phone tile's size
  const ctWide = win.wide
    ? { width: `${gridCellPct(gridColumns(win.width)) - 2}%` as const }
    : null;
  const title = (g: BrandStore['groups'][number]) =>
    d.showcase.sections.find(
      (x) => x.kind === 'category' && x.groups.length === 1 && x.groups[0] === g.slug,
    )?.title ?? g.name;
  return (
    <Sheet label={BRAND_STORE_TITLE.groups}>
      <SectionHeader title={BRAND_STORE_TITLE.groups} />
      <View style={b.ctTiles}>
        {d.groups.slice(0, 12).map((g, i) => (
          <Pressable
            key={g.slug}
            accessibilityRole="button"
            accessibilityLabel={`${title(g)}, ${productsText(g.count)}`}
            onPress={() => onGroup(g.slug)}
            style={({ pressed }) => [
              b.ctTile,
              ctWide,
              { backgroundColor: i % 2 === 1 ? look.soft2 : look.soft },
              pressed && pressedFx,
            ]}
          >
            <View style={b.ctTileHead}>
              <Text style={b.ctTileBrand} numberOfLines={1}>
                {name}
              </Text>
              <Text
                style={b.ctTileName}
                numberOfLines={2}
                adjustsFontSizeToFit
                minimumFontScale={0.7}
              >
                {title(g)}
              </Text>
            </View>
            <View style={b.ctTileArt}>
              <ArtOr art={picture(artTopics(g.name))}>
                <Photo id={g.photo?.id} glyph={glyph} blend={look.soft} style={b.ctTilePhoto} />
              </ArtOr>
            </View>
            <View style={b.ctTileFoot}>
              <Text style={b.ctTileN}>{productsText(g.count)}</Text>
              <Text style={b.ctTileGoText}>Shop now ›</Text>
            </View>
          </Pressable>
        ))}
      </View>
    </Sheet>
  );
}

/**
 * v3: Amazon's picture mosaic from the brand's bundled art slides: the first as a feature (the
 * picture, then its big words and a black "Shop Now" on white), the rest as pictures with their
 * words on them. Each opens its own list.
 */
export function MosaicTiles({
  tiles,
  width,
  look,
  onOpen,
  part,
}: {
  tiles: readonly MosaicTile[];
  width: number;
  look: StoreLook;
  onOpen: (t: MosaicTile) => void;
  /** The feature (first) or the other pictures. */
  part: 'feature' | 'rest';
}) {
  const list = part === 'feature' ? tiles.slice(0, 1) : tiles.slice(1);
  const win = useWindow();
  return (
    <>
      {list.map((t) => {
        const feature = part === 'feature';
        const h = heroImageHeight(
          win.width,
          Math.round(width * (feature ? 0.62 : 0.56)),
          win.height,
        );
        return (
          <Pressable
            key={t.key}
            accessibilityRole="link"
            accessibilityLabel={`${t.headline}${t.sub ? `, ${t.sub}` : ''}. Shop now`}
            onPress={() => onOpen(t)}
            style={({ pressed }) => [b.mosaic, pressed && pressedFx]}
          >
            <View style={{ height: h }}>
              <FocalArt
                img={t.image as ArtImage}
                aspect={width / h}
                style={StyleSheet.absoluteFill}
              />
              {feature ? (
                <View style={[b.mosaicSlash, { backgroundColor: look.band }]} />
              ) : (
                <>
                  <View style={b.heroShade} />
                  <View style={b.mosaicWords}>
                    <Text style={b.mosaicHead} numberOfLines={2}>
                      {t.headline}
                    </Text>
                    {t.sub && <Text style={b.heroSub}>{t.sub}</Text>}
                  </View>
                </>
              )}
            </View>
            {feature && (
              <View style={b.featureText}>
                <Text style={b.featureHead} numberOfLines={2}>
                  {t.headline}
                </Text>
                {t.sub && <Text style={b.catSub}>{t.sub}</Text>}
                <View style={[b.shopNow, b.featureGo]}>
                  <Text style={b.shopNowText}>Shop Now</Text>
                </View>
              </View>
            )}
          </Pressable>
        );
      })}
    </>
  );
}

/**
 * A demo picture filling its box, or `children` (the real photos) when there is none or it fails
 * to load: never a broken image.
 */
export function ArtOr({ art, children }: { art: { uri: string } | null; children: ReactNode }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (art === null || failed === art.uri) return <>{children}</>;
  return (
    <Image
      source={{ uri: art.uri }}
      style={StyleSheet.absoluteFill}
      resizeMode="cover"
      onError={() => setFailed(art.uri)}
      accessible={false}
    />
  );
}

function SeeProducts({ total, onPress }: { total: number; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`See products, ${productsText(total)}`}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [b.see, pressed && pressedFx]}
    >
      <Text style={b.seeText}>See products</Text>
    </Pressable>
  );
}

/**
 * One banner of the store (owner 27-11, Amazon's "Laptops" and "Gaming"; shared storeBanners for
 * every brand): the picture on top (the demo art for the brand and topic, else a real catalogue
 * photo on the brand's soft colour), a block of the range's colour lightened for black words with
 * its name huge, its real count line and a black "Shop Now"; then up to three of its products as
 * rows, words left and photo right.
 */
export function CategoryBanner({
  r,
  look,
  art,
  glyph,
  onShop,
  onProduct,
}: {
  r: StoreRange;
  look: StoreLook;
  art: { uri: string } | null;
  glyph?: (typeof CATEGORY_GLYPH)[keyof typeof CATEGORY_GLYPH];
  onShop: () => void;
  onProduct: (id: string) => void;
}) {
  const tone = bannerTone(r.color);
  const sub = r.tagline ?? productsText(r.total);
  const photo = r.photos[0] ?? r.products.find((p) => p.photo !== null)?.photo?.id;
  return (
    <View style={b.cat} accessibilityLabel={r.title}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${r.title}, ${sub}. Shop now`}
        onPress={onShop}
      >
        <View style={[b.catArt, { backgroundColor: look.soft }]}>
          <ArtOr art={art}>
            <Photo id={photo} glyph={glyph} blend={look.soft} style={b.catPhoto} />
          </ArtOr>
        </View>
        <View style={[b.catBlock, { backgroundColor: tone }]}>
          <Text
            style={[b.catWord, catWordSize(r.title)]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.5}
          >
            {r.title}
          </Text>
        </View>
        <View style={[b.catFoot, { backgroundColor: tint(tone, 0.25) }]}>
          <Text style={b.catSub}>{sub}</Text>
          <View style={b.shopNow}>
            <Text style={b.shopNowText}>Shop Now</Text>
          </View>
        </View>
      </Pressable>
      {r.products.slice(0, 2).map((p) => (
        <StoreRow key={p.id} p={p} onOpen={onProduct} />
      ))}
    </View>
  );
}

/** The huge word's size: 56 pt, smaller for a long name so it stays whole on one line. */
export function catWordSize(title: string): { fontSize: number; lineHeight: number } {
  const size = Math.max(28, Math.min(56, Math.floor(600 / Math.max(title.length, 1))));
  return { fontSize: size, lineHeight: Math.round(size * 1.18) };
}

/** A banner's art topics: the range's own name, its singular, and Gaming for a gaming range. */
export function bannerTopics(r: Pick<StoreRange, 'title' | 'kind'>): string[] {
  const own = artTopics(r.title);
  const one = own.map((x) => x.replace(/s$/, '')).filter((x) => !own.includes(x));
  const all = [...own, ...one, ...(r.kind === 'gaming' ? ['gaming'] : [])];
  return all.filter((x, i) => all.indexOf(x) === i);
}

/** A product row in a store (Amazon's): bold name, the spec line and the price left, photo right. */
export function StoreRow({ p, onOpen }: { p: ProductCard; onOpen: (id: string) => void }) {
  const v = priceView(p);
  const spec = p.specLine || modelText(p.model) || null;
  const wide = useWindow().wide;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={p.name}
      onPress={() => onOpen(p.id)}
      style={({ pressed }) => [b.srow, pressed && pressedFx]}
    >
      <View style={b.srowText}>
        <ClampedName style={b.srowName} lines={2} label={p.name}>
          {cardTitle(p.name, modelText(p.model))}
        </ClampedName>
        {spec && (
          <Text style={b.srowSpec} numberOfLines={3}>
            {spec}
          </Text>
        )}
        {v?.kind === 'price' && <PriceFig fig={v.fig} size={26} />}
        {v?.kind === 'ask' && <Text style={b.srowSpec}>Price on request</Text>}
      </View>
      <Photo
        id={p.photo?.id}
        similar={p.photo?.similar}
        style={[b.srowPhoto, wide && b.srowPhotoWide]}
      />
    </Pressable>
  );
}

/** Ruling 441: real catalogue photos standing on a soft panel of the brand's colour. */
function Shelf({
  ids,
  look,
  glyph,
  height,
}: {
  ids: readonly string[];
  look: StoreLook;
  glyph?: (typeof CATEGORY_GLYPH)[keyof typeof CATEGORY_GLYPH];
  height?: number;
}) {
  const wide = useWindow().wide;
  return (
    <View
      style={[b.shelf, { backgroundColor: look.soft }, height !== undefined && { height }]}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      {ids.slice(0, 3).map((id, i) => (
        <Photo
          key={id}
          id={id}
          glyph={glyph}
          blend={look.soft}
          style={[
            b.shelfPhoto,
            wide && b.shelfPhotoWide,
            ids.length === 3 && i === 1 && b.shelfMid,
          ]}
        />
      ))}
    </View>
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

/** The store's share text: its name and its real categories with counts; no link, no price. */
export function storeShareText(d: Pick<BrandStore, 'brand' | 'groups'>): string {
  const lines = d.groups.map((g) => `${g.name}: ${productsText(g.count)}`);
  return [`${d.brand.name} at GroNext`, ...lines].join('\n');
}

async function shareStore(d: BrandStore): Promise<void> {
  try {
    await Share.share({ title: `${d.brand.name} at GroNext`, message: storeShareText(d) });
  } catch {
    // the sheet did not open: nothing was shared
  }
}

/**
 * Owner 27-11-2026 (Amazon's store bar), pinned under the top: ☰ opens the store's sections (All,
 * its categories, Customer offers), the search icon searches this brand, the picked section's
 * name, and Share at the right (no "Follow": there is none).
 */
function Bar({
  d,
  group,
  offers,
  onGroup,
  onOffers,
  search,
  onSearch,
  menu,
  setMenu,
}: {
  d: BrandStore;
  group: string | undefined;
  /** The Customer offers section is open. */
  offers: boolean;
  onGroup: (g: string | undefined) => void;
  onOffers: () => void;
  search: StoreSearch;
  onSearch: (q: string) => void;
  /** The sections sheet is open. */
  menu: boolean;
  setMenu: (open: boolean) => void;
}) {
  // Ruling 471: the sections sheet keeps clear of the side safe areas
  const insets = useSafeAreaInsets();
  // Ruling 486: on a wide window the sheet sits in the right half, clear of the fold
  // Ruling 500: on the Duo a bottom sheet runs to the screen edge (the clock is at the top)
  const sheetRight = useStatusCorner() > 0 ? 0 : insets.right;
  const aside = sheetAsideMax(useWindowDimensions().width, sheetRight);
  const label = brandSearchLabel(d.brand.name);
  const tabs = brandTabs(d);
  if (search.open)
    return (
      <Band style={b.bar}>
        <View style={b.searchRow}>
          <TextInput
            style={b.field}
            value={search.words}
            onChangeText={search.setWords}
            placeholder={brandSearchHint(d.brand.name)}
            placeholderTextColor={t.ink600}
            accessibilityLabel={label}
            autoFocus
            returnKeyType="search"
            maxLength={120}
            onSubmitEditing={() => onSearch(search.words)}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Search"
            onPress={() => onSearch(search.words)}
            style={({ pressed }) => [b.go, pressed && pressedFx]}
          >
            <Icon name="search" size={20} color={t.btnText} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close search"
            onPress={() => search.setOpen(false)}
            style={({ pressed }) => [b.iconBtn, pressed && pressedFx]}
          >
            <Icon name="close" size={20} color={t.ink900} />
          </Pressable>
        </View>
      </Band>
    );
  const on = offers
    ? tabs.find((x) => x.key === 'offers')
    : tabs.find((x) => 'group' in x && x.group === group && group !== undefined);
  return (
    <Band style={b.bar}>
      {tabs.length > 0 && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${d.brand.name} store sections`}
          accessibilityState={{ expanded: menu }}
          onPress={() => setMenu(true)}
          style={({ pressed }) => [b.iconBtn, pressed && pressedFx]}
        >
          <Icon name="menu" size={22} color={t.btnText} />
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => search.setOpen(true)}
        style={({ pressed }) => [b.iconBtn, pressed && pressedFx]}
      >
        <Icon name="search" size={22} color={t.btnText} />
      </Pressable>
      <View style={b.barMid}>
        {/* owner 27-11 ("hp page in mobile is very bland"): the store's tabs in the pinned bar,
            sideways, as the laptop's */}
        {on === undefined && tabs.length > 1 && (
          <EdgeScroll
            horizontal
            showsHorizontalScrollIndicator={false}
            accessibilityRole="tablist"
            accessibilityLabel={`${d.brand.name} store`}
          >
            {tabs.map((x) => {
              const g = 'group' in x ? x.group : undefined;
              const isOffers = x.key === 'offers';
              const sel = isOffers ? offers : !offers && g === undefined;
              return (
                <Pressable
                  key={x.key}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: sel }}
                  onPress={() => (isOffers ? onOffers() : onGroup(g))}
                  style={({ pressed }) => [b.tab, pressed && pressedFx]}
                >
                  <Text style={[b.tabText, b.tabUpper, sel && b.tabTextOn]}>{x.label}</Text>
                  {sel && <View style={[b.tabLine, { backgroundColor: az.link }]} />}
                </Pressable>
              );
            })}
          </EdgeScroll>
        )}
        {on !== undefined && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${on.label}, show the whole store`}
            onPress={() => onGroup(undefined)}
            style={({ pressed }) => [b.onChip, pressed && pressedFx]}
          >
            <Text style={b.onChipText} numberOfLines={1}>
              {on.label}
            </Text>
            <Icon name="close" size={14} color={t.btnText} />
          </Pressable>
        )}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Share the ${d.brand.name} store`}
        onPress={() => void shareStore(d)}
        style={({ pressed }) => [b.iconBtn, pressed && pressedFx]}
      >
        <Icon name={Platform.OS === 'android' ? 'share-android' : 'share'} size={22} />
      </Pressable>
      <SheetPresence show={menu}>
        {menu && (
          <SheetModal onRequestClose={() => setMenu(false)}>
            <SheetScrim style={[b.scrim, { paddingLeft: insets.left, paddingRight: sheetRight }]}>
              <SheetOutside style={b.outside} onClose={() => setMenu(false)} />
              <SheetPanel
                style={[b.sheet, aside !== undefined && { alignSelf: 'flex-end', maxWidth: aside }]}
                onClose={() => setMenu(false)}
              >
                <View accessibilityRole="menu">
                  <Text style={b.sheetTitle} accessibilityRole="header">
                    {`${d.brand.name} store`}
                  </Text>
                  {tabs.map((x) => {
                    const isOffers = x.key === 'offers';
                    const g = 'group' in x ? x.group : undefined;
                    const sel = isOffers ? offers : !offers && group === g;
                    return (
                      <Pressable
                        key={x.key}
                        accessibilityRole="menuitem"
                        accessibilityLabel={x.label}
                        accessibilityState={{ selected: sel }}
                        onPress={() => {
                          setMenu(false);
                          if (isOffers) onOffers();
                          else onGroup(g);
                        }}
                        style={({ pressed }) => [b.sheetRow, pressed && pressedFx]}
                      >
                        <Text style={[b.sheetText, sel && b.sheetTextOn]}>{x.label}</Text>
                        {sel && <Icon name="check" size={18} color={az.link} />}
                      </Pressable>
                    );
                  })}
                </View>
              </SheetPanel>
            </SheetScrim>
          </SheetModal>
        )}
      </SheetPresence>
    </Band>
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
  const width = useContentWidth();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [words, setWords] = useState('');
  const art = useDemoArt();
  const scroll = useRef<ScrollViewInstance>(null);
  const at = useRef({ y: 0, bar: 0 });
  const mayLetters = can(role, 'letters.view') && nav.openLetters !== undefined;
  const lq = useAccountQuery(mayLetters && d ? '/letters' : null, LettersResponse);
  const letters =
    lq.state === 'ok' && lq.data && d
      ? lq.data.letters.filter((l) => l.brandCode === d.brand.code && !l.older)
      : null;
  const spotLetters =
    lq.state === 'ok' && lq.data && d ? gronextLetters(lq.data.letters, d.brand.code) : [];

  if (!d)
    return (
      <EdgeScroll style={m_.scroll} contentContainerStyle={m_.body}>
        <BackRow label={nav.backLabel} onPress={nav.back} />
        <CatalogueNotice q={q} notFound="This brand is not in the catalogue." />
      </EdgeScroll>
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
      spotLetters={spotLetters}
      mark={mark}
      asOf={q.asOf ?? last?.asOf}
      search={{ open, words, setOpen, setWords }}
      menu={menu}
      setMenu={setMenu}
      art={art}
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

/**
 * Ruling 485: the store's offer tiles: one column on a phone (as before); two to a row on a wide
 * window (an even count, nothing on the fold), so a tile is not 870 pt across.
 */
export function OfferGrid({ children }: { children: ReactNode[] }) {
  const wide = useWindow().wide;
  if (!wide) return <View style={b.offerList}>{children}</View>;
  return (
    <View style={b.offerGrid}>
      {children.map((c, i) => (
        <View key={i} style={b.offerCell}>
          {c}
        </View>
      ))}
    </View>
  );
}

/** A role and a navigator that can open a letter (the scheme spot shows only then). */
const mayLetters = (role: Role, nav: ShopNav): boolean =>
  can(role, 'letters.view') && nav.openLetter !== undefined;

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
  width = 390,
  menu = false,
  setMenu = () => undefined,
  art = { base: null, m: null },
  spotLetters = [],
}: {
  /** v3: GroNext's current scheme letters for the store (the spot under the hero). */
  spotLetters?: readonly LetterCard[];
  /** The screen's width (the hero's height follows it). */
  width?: number;
  /** The sections sheet (☰) is open. */
  menu?: boolean;
  setMenu?: (open: boolean) => void;
  /** Owner 27-11: the local demo's brand pictures (none in a store build). */
  art?: { base: string | null; m: DemoArtManifest | null };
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
  // owner 27-11 ("for other brand???"): every brand's ranges as banners, whatever its size
  const banners = offers ? [] : storeBanners(d, group);
  const picture = (topics: readonly string[]) => artUrl(art.base, art.m, slug, topics);
  const glyph = CATEGORY_GLYPH[d.categories[0] ?? 'OTHER'];
  const heroArt = picture(['hero']);
  const mosaic = group === undefined && !offers ? storeMosaic(d, heroSlideId(d, heroArt)) : [];
  const openMosaic = (t: MosaicTile) => {
    mark('showcase');
    nav.open({ name: 'products', query: t.query });
  };
  const kitName = storeKit(d)?.name ?? d.brand.name;
  // owner 27-11: the whole store (no section picked) opens with the hero and 2-up bestsellers
  const root = group === undefined && !offers;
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
        <ProductRail
          items={items}
          onOpen={product(s)}
          badges={(p) => storeCardBadges(p, s)}
          bleed={false}
        />
      </View>
    </Sheet>
  );

  return (
    <PhotoOnWhite.Provider value>
      <EdgeScroll
        ref={scrollRef}
        style={m_.scroll}
        contentContainerStyle={m_.body}
        stickyHeaderIndices={[2]}
        scrollEventThrottle={64}
        onScroll={(e) => onScrollY?.(e.nativeEvent.contentOffset.y)}
      >
        <BackRow label={nav.backLabel} onPress={nav.back} />
        <Welcome d={d} role={role} look={look} />
        {/* the bar sits right under the header (and the hero under it), as Amazon's */}
        <View style={b.joined} onLayout={(e) => onBarAt?.(e.nativeEvent.layout.y)}>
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
            menu={menu}
            setMenu={setMenu}
          />
        </View>
        {root && (
          <StoreHero
            d={d}
            look={look}
            art={heroArt}
            width={width}
            onAll={() => {
              mark('all');
              nav.open({ name: 'products', query: { brand: slug } });
            }}
          />
        )}
        {!offers && spotLetters.length > 0 && mayLetters(role, nav) && (
          <SchemeSpot
            items={spotLetters}
            onOpen={(id) => {
              mark('letters');
              nav.openLetter?.(id);
            }}
          />
        )}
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
            <OfferGrid>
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
            </OfferGrid>
          </Sheet>
        )}
        {/* owner 27-11 (phone as rich as the laptop): Bestsellers scroll sideways, as Amazon's */}
        {has('bestsellers') && rail('bestsellers', rails.bestsellers)}
        {/* owner 27-11 ("hp page in mobile is very bland"): the photo tiles high up, 2-up */}
        {has('groups') && (
          <CategoryTiles d={d} name={kitName} look={look} picture={picture} onGroup={pick} />
        )}
        {banners.map((r) => (
          <CategoryBanner
            key={r.key}
            r={r}
            look={look}
            glyph={glyph}
            art={picture(bannerTopics(r))}
            onShop={() => {
              mark('showcase');
              nav.open({ name: 'products', query: r.query });
            }}
            onProduct={product('showcase')}
          />
        ))}
        {mosaic.length > 0 && (
          <MosaicTiles
            tiles={mosaic}
            width={width}
            look={look}
            onOpen={openMosaic}
            part="feature"
          />
        )}
        {mosaic.length > 1 && (
          <MosaicTiles tiles={mosaic} width={width} look={look} onOpen={openMosaic} part="rest" />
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
      </EdgeScroll>
    </PhotoOnWhite.Provider>
  );
}

const b = StyleSheet.create({
  // owner 27-11 (Amazon's HP store): the white Welcome header with the brand's slanted bar
  welcome: {
    marginTop: -cardGap,
    overflow: 'hidden',
    paddingVertical: 14,
    paddingLeft: 14,
    paddingRight: 56,
    backgroundColor: t.cardBg,
    borderBottomWidth: 1,
    borderBottomColor: t.line300,
  },
  welcomeRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  slant: {
    position: 'absolute',
    top: -10,
    bottom: -10,
    right: -18,
    width: 52,
    transform: [{ skewX: '-18deg' }],
  },
  logoCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 1,
    borderColor: az.hair,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  joined: { marginTop: -cardGap },
  heroBox: { marginTop: -cardGap, overflow: 'hidden', backgroundColor: az.photo },
  heroPlain: { padding: 12, backgroundColor: t.cardBg },
  heroShade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '55%',
    backgroundColor: 'rgba(0,0,0,0.28)',
  },
  heroWords: { position: 'absolute', right: 14, left: 14, bottom: 58, alignItems: 'flex-end' },
  heroWordsShelf: { top: 12, bottom: undefined, alignItems: 'flex-start' },
  heroHead: {
    fontFamily: fontFamily.regular,
    fontSize: 40,
    lineHeight: 44,
    letterSpacing: -1,
    color: '#FFFFFF',
    textAlign: 'right',
    textShadowColor: 'rgba(0,0,0,0.45)',
    textShadowRadius: 10,
  },
  heroSub: {
    fontFamily: fontFamily.medium,
    fontSize: 14,
    lineHeight: 19,
    color: '#FFFFFF',
    textShadowColor: 'rgba(0,0,0,0.45)',
    textShadowRadius: 8,
  },
  // v3 audit: dark words on the plain band carry no shadow at all (the shadow colour had stayed
  // and drew a grey halo on the web)
  heroInk: {
    color: '#0F1111',
    textAlign: 'left',
    textShadowRadius: 0,
    textShadowColor: 'transparent',
    textShadowOffset: { width: 0, height: 0 },
  },
  // owner 27-11: a calm white promo card (Amazon's), never a dark band
  scheme: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 14,
    backgroundColor: t.cardBg,
  },
  schemeIc: {
    width: 48,
    height: 48,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F0F2F2',
  },
  schemeText: { flex: 1, minWidth: 0, gap: 2 },
  schemeLabel: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: '#565959' },
  schemeTitle: { fontFamily: fontFamily.bold, fontSize: 16, lineHeight: 21, color: '#0F1111' },
  schemeGo: {
    marginTop: 4,
    fontFamily: fontFamily.medium,
    fontSize: 14,
    lineHeight: 19,
    color: az.link,
  },
  ctTiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingHorizontal: 12 },
  ctTile: { width: '48%', flexGrow: 1 },
  ctTileHead: {
    marginHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(15,17,17,0.35)',
  },
  ctTileBrand: { fontFamily: fontFamily.regular, fontSize: 12, color: '#0F1111' },
  ctTileName: {
    fontFamily: fontFamily.regular,
    fontSize: 20,
    lineHeight: 23,
    letterSpacing: -0.5,
    color: '#0F1111',
  },
  ctTileArt: {
    height: 116,
    marginTop: 8,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctTilePhoto: { width: '80%', height: '90%', aspectRatio: undefined, borderRadius: 0 },
  ctTileFoot: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  ctTileN: { fontFamily: fontFamily.regular, fontSize: 12, color: '#0F1111' },
  ctTileGoText: { fontFamily: fontFamily.bold, fontSize: 12, color: '#0F1111' },
  mosaic: { backgroundColor: t.cardBg, overflow: 'hidden' },
  mosaicSlash: {
    position: 'absolute',
    left: -18,
    bottom: -10,
    width: 34,
    height: '40%',
    transform: [{ skewX: '-16deg' }],
  },
  mosaicWords: { position: 'absolute', left: 14, right: 14, bottom: 14 },
  mosaicHead: {
    fontFamily: fontFamily.regular,
    fontSize: 32,
    lineHeight: 36,
    letterSpacing: -0.8,
    color: '#FFFFFF',
    textShadowColor: 'rgba(0,0,0,0.45)',
    textShadowRadius: 10,
  },
  featureText: { gap: 6, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 16 },
  featureHead: {
    fontFamily: fontFamily.regular,
    fontSize: 34,
    lineHeight: 39,
    letterSpacing: -1,
    color: '#0F1111',
  },
  featureGo: { alignSelf: 'flex-start', marginTop: 6 },
  seeWrap: { position: 'absolute', left: 12, bottom: 12 },
  see: {
    minHeight: 36,
    paddingHorizontal: 16,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.55)',
    backgroundColor: az.pill,
    justifyContent: 'center',
  },
  seeText: { fontFamily: fontFamily.regular, fontSize: 15, color: '#FFFFFF' },
  cat: { backgroundColor: t.cardBg, paddingBottom: 4 },
  catArt: { height: 200, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  catPhoto: { width: '70%', height: '90%', aspectRatio: undefined, borderRadius: 0 },
  catBlock: { paddingHorizontal: 14, paddingTop: 6, paddingBottom: 2 },
  catWord: {
    fontFamily: fontFamily.bold,
    fontSize: 56,
    lineHeight: 66,
    color: '#0F1111',
    letterSpacing: -1.5,
  },
  catFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  catSub: {
    flex: 1,
    fontFamily: fontFamily.regular,
    fontSize: 16,
    lineHeight: 21,
    color: '#0F1111',
  },
  shopNow: {
    minHeight: 36,
    paddingHorizontal: 16,
    justifyContent: 'center',
    backgroundColor: '#0F1111',
  },
  shopNowText: { fontFamily: fontFamily.medium, fontSize: 14, color: '#FFFFFF' },
  srow: {
    flexDirection: 'row',
    gap: 12,
    marginHorizontal: 12,
    marginTop: 10,
    padding: 14,
    backgroundColor: '#FAFAFA',
  },
  srowText: { flex: 1, minWidth: 0, gap: 6 },
  srowName: { fontFamily: fontFamily.bold, fontSize: 18, lineHeight: 23, color: '#0F1111' },
  srowSpec: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 21, color: t.ink700 },
  srowPhotoWide: { maxWidth: 180 },
  srowPhoto: { width: '40%', aspectRatio: 1, alignSelf: 'center', backgroundColor: 'transparent' },
  barMid: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  onChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '100%',
    minHeight: 32,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: az.link,
    backgroundColor: '#E6F3F5',
  },
  onChipText: { flexShrink: 1, fontFamily: fontFamily.medium, fontSize: 14, color: t.btnText },
  scrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,17,17,0.45)' },
  outside: { flex: 1 },
  sheet: {
    paddingTop: 12,
    paddingBottom: 28,
    width: '100%',
    maxWidth: SHEET_MAX,
    alignSelf: 'center',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    backgroundColor: t.cardBg,
  },
  sheetTitle: {
    paddingHorizontal: 16,
    paddingBottom: 8,
    fontFamily: fontFamily.bold,
    fontSize: 18,
    color: t.btnText,
  },
  sheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 48,
    paddingHorizontal: 16,
    borderTopWidth: 1,
    borderTopColor: t.line200,
  },
  sheetText: { fontFamily: fontFamily.regular, fontSize: 16, color: t.btnText },
  sheetTextOn: { fontFamily: fontFamily.bold, color: az.link },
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
  shelfPhotoWide: { maxWidth: 220 },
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
  name: { fontFamily: fontFamily.bold, fontSize: 26, lineHeight: 31, color: t.btnText },
  line: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.ink600 },
  note: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 16, color: t.ink600 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 48,
    paddingHorizontal: 4,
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
  tabTextOn: { fontFamily: fontFamily.bold, color: az.link },
  tabUpper: { fontSize: 13, letterSpacing: 0.5, textTransform: 'uppercase' },
  tabOffers: { fontFamily: fontFamily.semibold, color: t.link },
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
  // Ruling 511: the panel's edges are on the page gutter like the heading above it (was 8 pt out)
  railPanel: { paddingVertical: 10, paddingHorizontal: 8, borderRadius: 10 },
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
  offerGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: cardGap + 2 },
  offerCell: { flexGrow: 0, flexShrink: 1, flexBasis: '48.5%' },
  sorts: { gap: 8, paddingBottom: 10 },
});
