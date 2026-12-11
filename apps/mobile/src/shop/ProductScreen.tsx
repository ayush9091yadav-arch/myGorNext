import { foldNext } from '../ui/motion';
import { Turn } from '../ui/Turn';
import { EmptyState } from '../ui/EmptyState';
import { AskPrice } from './AskPrice';
import { useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import {
  Platform,
  Share,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { shareIcon } from '../ui/platform';
import { Pressable } from '../ui/Press';
import { EdgeScroll, useEdgePad } from '../ui/Bleed';
import {
  CATEGORY_NAMES,
  HomeRecentResponse,
  NO_PRICE_ROLE,
  RECENT_PATH,
  ProductResponse,
  ProductsResponse,
  SimilarResponse,
  aboutItem,
  addOnLabel,
  benefitBody,
  benefitCards,
  benefitTitle,
  customerOffers,
  brandSlugOf,
  formatDmy,
  gstLine,
  productPath,
  productRailItems,
  productRails,
  productSpecs,
  productsPath,
  seeAllOffers,
  specValue,
  type BenefitCard,
  type Product,
  type ProductCard,
  type Role,
  productStoreLabel,
  brandRule,
  modelText,
  productShare,
  type ShareableProduct,
} from '@mygronext/shared';
import { CategoryTeam } from '../account/Team';
import { OrderingContext } from '../ordering/context';
import { AddToCart, QuickAdd } from '../ordering/ui';
import { BoughtTogether } from '../ordering/BoughtTogether';
import { WishButton } from '../wishlist/WishlistScreen';
import { FlatSheetContext, SectionHeader, Sheet } from '../account/ui';
import { StackView } from '../nav/StackView';
import { ReportScreen } from '../account/ReportScreen';
import { ShareCardSheet } from './ShareCardSheet';
import { SheetPresence } from '../ui/Sheet';
import { AboutView, DeskLine, FamilyPicker, Highlights } from './ProductParts';
import { HpAbout, HpDocuments, HpGoesWith, HpSpecs } from './HpParts';
import { Icon } from '../account/icons';
import { useAccountQuery } from '../account/useAccountQuery';
import { ProductSchemes } from '../schemes/Hints';
import { isBrandView, useBrandView } from '../brand/brandView';
import { fontFamily, lift, t } from '../theme';
import { BrandLogo, hasLogo } from './BrandLogo';
import { PageBadges } from './Badges';
import { mayPrice, type ShopNav, type ShopRoute } from './model';
import { RailFetch, RailSheet } from './Landing';
import { m_ } from './ShopScreens';
import {
  BackRow,
  productGlyph,
  CatalogueNotice,
  ExplainLink,
  Note,
  Photo,
  PriceFig,
  ProductRail,
  UpdatedLine,
  priceView,
} from './ui';
import { useUsageView } from '../usage';
import { SkeletonProductPage } from '../ui/Skeleton';
import { useContentWidth, useCreaseRoom, useWindow } from '../ui/useLayout';
import { columnPad, galleryWidth, photoSide } from '../ui/layout';
import { SheetPadContext } from '../account/ui';
import { pressedFx } from '../ui/ds';

/** Photos: swipe with dots (one photo: no dots). */
function Gallery({ p }: { p: Product }) {
  const width = useContentWidth();
  const win = useWindow();
  // Ruling 467: on a wide window the gallery is the product page's left column
  // Ruling 511: below the wide layout the photo is held to 360 pt (centred) from a Fold's width
  const w = win.wide ? galleryWidth(win.width, win.height) : photoSide(width);
  const centred = !win.wide && w < width - 32;
  // Our own photos first, then HP's extra pictures (their https link is the id and the source).
  const hpPics = (p.hp?.pictures ?? []).map((x) => x.url);
  const ids = [
    ...(p.photos.length > 0 ? p.photos.map((x) => x.id) : p.photo ? [p.photo.id] : []),
    ...hpPics,
  ];
  const srcOf = (id: string) => (hpPics.includes(id) ? id : undefined);
  const [at, setAt] = useState(0);
  const glyph = productGlyph(p.name, p.category);
  if (ids.length <= 1)
    return (
      <View style={[{ width: w }, centred && p_.centred]}>
        <Photo
          id={ids[0]}
          src={ids[0] === undefined ? undefined : srcOf(ids[0])}
          size="full"
          glyph={glyph}
          label={p.name}
          similar={p.photos[0]?.similar}
        />
      </View>
    );
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) =>
    setAt(Math.round(e.nativeEvent.contentOffset.x / w));
  return (
    <View>
      <EdgeScroll
        horizontal
        pagingEnabled
        // the strip is one photo wide at every width: unsized, it grew to all its photos side by
        // side on a wide window and squeezed the facts column to a letter a line (v3 audit)
        style={centred ? [{ width: w }, p_.centred] : { width: w }}
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onScroll}
        accessibilityLabel="Photos"
      >
        {ids.map((id) => (
          <View key={id} style={{ width: w }}>
            <Photo
              id={id}
              src={srcOf(id)}
              size="full"
              glyph={glyph}
              label={p.name}
              similar={p.photos.find((x) => x.id === id)?.similar}
            />
          </View>
        ))}
      </EdgeScroll>
      <View style={p_.dots}>
        {ids.map((id, i) => (
          <View
            key={id}
            accessibilityLabel={`Photo ${i + 1} of ${ids.length}`}
            style={[p_.dot, i === at && p_.dotOn]}
          />
        ))}
      </View>
    </View>
  );
}

/** Decision 102: one GST-inclusive indicative figure, or why there is none. */
export function PriceBlock({ p, priced }: { p: Product; priced: boolean }) {
  const v = priceView(p);
  let body: ReactNode;
  if (v?.kind === 'price')
    body = (
      <>
        {p.bundle && <Text style={p_.label}>Bundle price</Text>}
        <View style={p_.figLine}>
          <PriceFig fig={v.fig} size={30} />
          <Text style={p_.gst}> incl. GST</Text>
        </View>
        {/* review P1 point 39: the taxable value and the rate the firm was last billed; with no
            known rate only "incl. GST" */}
        {p.gstPct && p.price?.amountInclGst ? (
          <Text style={p_.taxable}>{gstLine(p.price.amountInclGst, p.gstPct)}</Text>
        ) : null}
        {p.price?.from && <Text style={p_.from}>Price since {formatDmy(p.price.from)}</Text>}
      </>
    );
  else if (v?.kind === 'ask')
    // Ruling 433 (review point 30): the same next step as a card
    body = (
      <>
        <Text style={p_.ask}>Price on request</Text>
        <AskPrice name={p.name} />
      </>
    );
  else if (v?.kind === 'held') body = <Text style={p_.note}>{v.text}</Text>;
  else if (!priced) body = <Note>{NO_PRICE_ROLE}</Note>;
  else return null;
  return (
    <View style={p_.price} accessibilityLabel="Price">
      {body}
    </View>
  );
}

/** Decision 122: a bundled model is shown as the bundle; its one price is the block above. */
export function BundleBlock({ p }: { p: Product }) {
  if (!p.bundle) return null;
  return (
    <View style={p_.block}>
      <Text style={p_.blockTitle} accessibilityRole="header">
        Sold as a bundle
      </Text>
      <Text style={p_.item}>• This product</Text>
      {p.bundle.addOns.map((a, i) => (
        <Text key={i} style={p_.item}>
          • {addOnLabel(a)}
        </Text>
      ))}
    </View>
  );
}

/**
 * One benefit card (Ruling 344; owner 27-11 Amazon "Offers"): a small white card with a thin grey
 * edge, the kind in bold, the benefit and how in two lines, the banks, and a teal "See offer".
 */
function BenefitTile({ c, onOpen }: { c: BenefitCard; onOpen: (id: string) => void }) {
  const title = benefitTitle(c);
  const body = benefitBody(c);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={[title, body, c.bank].filter(Boolean).join('. ')}
      onPress={() => onOpen(c.offerId)}
      style={({ pressed }) => [p_.bc, pressed && pressedFx]}
    >
      <Text style={p_.bcTitle} numberOfLines={1}>
        {title}
      </Text>
      <Text style={p_.bcText} numberOfLines={2}>
        {body}
      </Text>
      {c.bank !== null && (
        <Text style={p_.bcBank} numberOfLines={1}>
          {c.bank}
        </Text>
      )}
      <View style={p_.bcMore}>
        <Text style={p_.bcMoreText}>See offer</Text>
        <Icon name="chevron" size={12} color={t.link} />
      </View>
    </Pressable>
  );
}

/**
 * Ruling 344 (owner 23-11): "Offers" on the product page, a row of cards, one per benefit of
 * the live brand offers covering this product, then "See all offers". Consumer offers: no figure is
 * worked out from GroNext's price (Ruling 347); nothing when there are no offers.
 */
export function ProductOffers({
  p,
  role,
  onOpen,
  open = false,
  onToggle,
}: {
  p: Product;
  role: Role;
  onOpen: (r: ShopRoute) => void;
  /** Review P0 point 37: the row is closed until tapped (the screen holds the state). */
  open?: boolean;
  onToggle?: () => void;
}) {
  // review P0 point 37: one closed row under the specifications, never under the price (that
  // space is kept for GroNext's own scheme later).
  if (p.offers.length === 0) return null;
  // The price only picks the cashback slab this product reaches (Ruling 380).
  const cards = benefitCards(p.offers, mayPrice(role) ? (p.price?.amountInclGst ?? null) : null);
  const all = seeAllOffers(p.offers);
  const openOffer = (id: string) => onOpen({ name: 'offer', id });
  // A brand login has no customers of its own: the row is named as the Offers page is.
  const name = isBrandView() ? 'Customer offers' : 'Offers for your customer';
  const title = `${name} (${p.offers.length})`;
  return (
    <Sheet label={name}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={title}
        onPress={onToggle}
        style={({ pressed }) => [p_.custRow, pressed && pressedFx]}
      >
        <Text style={[p_.blockTitleIn, p_.custTitle]}>{title}</Text>
        <Turn open={open} closed="90deg" opened="-90deg">
          <Icon name="chevron" size={18} color={t.ink700} />
        </Turn>
      </Pressable>
      {open && (
        <View style={p_.custBody}>
          {cards.length > 0 ? (
            <EdgeScroll
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={p_.brow}
            >
              {cards.map((c) => (
                <BenefitTile key={c.key} c={c} onOpen={openOffer} />
              ))}
            </EdgeScroll>
          ) : (
            p.offers.map((o) => (
              <Text key={o.id} style={p_.item} onPress={() => openOffer(o.id)}>
                {o.brand.name}: {o.headline}
              </Text>
            ))
          )}
          <Pressable
            accessibilityRole="link"
            onPress={() =>
              onOpen(
                'offerId' in all
                  ? { name: 'offer', id: all.offerId }
                  : { name: 'offers', filter: all.brand ? { brand: all.brand } : {} },
              )
            }
            style={({ pressed }) => [p_.seeAll, pressed && pressedFx]}
          >
            <Text style={p_.seeAllText}>See all offers</Text>
            <Icon name="chevron" size={14} color={t.link} />
          </Pressable>
          {/* Ruling 416: never for partner-only offers (customerOffers). */}
          {customerOffers(p.offers).length > 0 && (
            <ExplainLink onPress={() => onOpen({ name: 'explain', product: p.id })} />
          )}
        </View>
      )}
    </Sheet>
  );
}

/** The product's facts, hook-free: brand, name, chips, price, bundle, offers, specifications. */
export function ProductView({
  p,
  role,
  onOpen,
  gallery,
  add,
  offersOpen = false,
  onToggleOffers,
  family,
  deskLine,
  aboutOpen = false,
  hpSpecsOpen = false,
  onToggleHpSpecs,
  onToggleAbout,
  together,
  onReport,
  onScheme,
}: {
  p: Product;
  role: Role;
  onOpen: (r: ShopRoute) => void;
  /** Schemes (owner 04-12-2026): a scheme line under the price opens its scheme; null opens the
   * schemes list ("+N more schemes", ruling 07-12-2026). */
  onScheme?: (code: string | null) => void;
  /** Review P0 point 37: whether the customer-offers row is open. */
  offersOpen?: boolean;
  onToggleOffers?: () => void;
  gallery?: ReactNode;
  /** Plan 13: the add block, shown under a price only (the screen passes it while ordering is on). */
  add?: ReactNode;
  /** Owner 27-11 (Amazon): "Other models in this family" (the screen's read), under the price. */
  family?: ReactNode;
  /** Owner 27-11: the buy box's "Call GroNext IT desk" line. */
  deskLine?: ReactNode;
  /** Owner 27-11: About this item folds after ABOUT_SHOWN points (the screen holds the state). */
  aboutOpen?: boolean;
  onToggleAbout?: () => void;
  /** HP's technical details fold after HP_SPEC_ROWS_SHOWN rows (the screen holds the state). */
  hpSpecsOpen?: boolean;
  onToggleHpSpecs?: () => void;
  /** Frequently bought together, before the Specifications (owner 27-11: specs below). */
  together?: ReactNode;
  /** Owner 27-11: "Report an issue with this product" (opens the report screen). */
  onReport?: () => void;
}) {
  // Ruling 387: placeholders ("#", "-", "NA", "0") are no value, so their rows are left out.
  const specs = productSpecs(p, CATEGORY_NAMES[p.category]);
  const model = modelText(p.model);
  const partNo = specValue(p.partNo);
  const about = aboutItem(p.name);
  const rule = brandRule(p.brandSlug);
  const wide = useWindow().wide;
  const facts = (
    <>
      {/* Ruling 418: Amazon's "Visit the HP store" under the gallery. */}
      {p.brandSlug ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={productStoreLabel(p.brand)}
          hitSlop={8}
          onPress={() => onOpen({ name: 'brand', slug: p.brandSlug ?? '', title: p.brand })}
          style={({ pressed }) => [
            p_.storeRow,
            rule !== null && { borderLeftWidth: 4, borderLeftColor: rule, paddingLeft: 10 },
            pressed && pressedFx,
          ]}
        >
          {/* Ruling 429: the brand's 4 px colour block and its logo on a white chip */}
          {hasLogo(p.brandSlug) && (
            <View style={p_.storeChip}>
              <BrandLogo slug={p.brandSlug} box={{ w: 52, h: 18 }} fill={0.9} />
            </View>
          )}
          <Text style={[p_.brand, p_.store, p_.storeText]}>{productStoreLabel(p.brand)}</Text>
        </Pressable>
      ) : (
        <Text style={p_.brand}>{p.brand}</Text>
      )}
      {/* review P1 point 40: brand, family and model; the whole name for screen readers and in
            the Specifications table; never cut */}
      {/* owner 28-11: the item's whole SAP name as the title */}
      <Text style={p_.name} accessibilityRole="header">
        {p.name}
      </Text>
      {/* Ruling 408: every badge that applies. */}
      <PageBadges p={p} />
      {(model || partNo) && (
        <View style={p_.chips}>
          {model && (
            <Text style={p_.chip}>
              <Text style={p_.chipKey}>Model </Text>
              {model}
            </Text>
          )}
          {partNo && (
            <Text style={p_.chip}>
              <Text style={p_.chipKey}>Part </Text>
              {partNo}
            </Text>
          )}
        </View>
      )}
      {/* Ruling 429: the price box as a floating white card */}
      <View style={p_.buyCard}>
        <PriceBlock p={p} priced={mayPrice(role)} />
        {add !== undefined && priceView(p)?.kind === 'price' && add}
        {/* M3 (UX review 09-12-2026): no "Add n more" nudge on a product that cannot be added
            (price on request, or no price shown) */}
        {onScheme && priceView(p)?.kind === 'price' && (
          <ProductSchemes id={p.id} role={role} onOpen={onScheme} />
        )}
        {deskLine}
      </View>
      {/* owner 27-11 (Amazon, phone order): the family's buttons, then Top highlights */}
      {family}
      <Highlights p={p} />
      <BundleBlock p={p} />
    </>
  );
  return (
    <>
      <Sheet label="Product">
        {/* Ruling 467: wide, photos left and the facts right. Ruling 471: the same three Views on a
            phone (plain columns), so a fold or unfold keeps the gallery's photo and the buy box */}
        <View style={wide ? p_.twoCol : undefined}>
          <View style={wide ? p_.colGallery : undefined}>{gallery}</View>
          <View style={wide ? p_.colFacts : undefined}>{facts}</View>
        </View>
      </Sheet>
      {about.length > 0 && (
        <Sheet label="About this item">
          <AboutView points={about} open={aboutOpen} onToggle={onToggleAbout} />
        </Sheet>
      )}
      <HpAbout hp={p.hp} />
      <ProductOffers
        p={p}
        role={role}
        onOpen={onOpen}
        open={offersOpen}
        onToggle={onToggleOffers}
      />
      {onReport && (
        <Pressable
          accessibilityRole="button"
          onPress={onReport}
          hitSlop={6}
          style={({ pressed }) => [p_.report, pressed && pressedFx]}
        >
          <Icon name="help" size={16} color={t.ink700} />
          <Text style={p_.reportText}>Report an issue with this product</Text>
        </Pressable>
      )}
      {together}
      {/* owner 27-11: the specifications in their own section, below the fold */}
      <Sheet label="Specifications">
        <Text style={p_.blockTitle} accessibilityRole="header">
          Specifications
        </Text>
        {specs.map(([k, v], i) => (
          <View key={k} style={[p_.spec, i % 2 === 0 && p_.specOdd]}>
            <Text style={p_.specKey}>{k}</Text>
            <Text style={p_.specVal}>{v}</Text>
          </View>
        ))}
      </Sheet>
      <HpSpecs hp={p.hp} open={hpSpecsOpen} onToggle={onToggleHpSpecs} />
      <HpDocuments hp={p.hp} />
      <HpGoesWith hp={p.hp} onOpen={(id) => onOpen({ name: 'product', id })} />
    </>
  );
}

/** Ruling 415: what a lower-confidence "Similar products" row says (no specs could be read). */
export const SIMILAR_BY_TYPE = 'Matched by product type, not by specs';
/** Owner 27-11: Amazon's "Products related to this item" (the API's spec match). */
export const RELATED_TITLE = 'Products related to this item';

/** Owner 27-11: "Your recently viewed items" under the product (never the product itself). */
export function RecentlyViewedView({
  p,
  items,
  nav,
}: {
  p: Product;
  items: readonly ProductCard[];
  nav: Pick<ShopNav, 'open'>;
}) {
  const shown = items.filter((c) => c.id !== p.id);
  if (shown.length < 2) return null;
  return (
    <Sheet label="Your recently viewed items">
      <SectionHeader title="Your recently viewed items" />
      <ProductRail items={shown} onOpen={(id) => nav.open({ name: 'product', id })} />
    </Sheet>
  );
}

function RecentlyViewed({ p, nav }: { p: Product; nav: ShopNav }) {
  const q = useAccountQuery(RECENT_PATH, HomeRecentResponse);
  const items = q.state === 'ok' ? (q.data?.recentlyViewed ?? []) : [];
  return <RecentlyViewedView p={p} items={items} nav={nav} />;
}

/**
 * Ruling 387, hook-free: the rails under a product, stacked: "Similar products", "More from
 * <brand>" (review P1 point 38: no "Customer offers in <group>"). Never the product itself; fewer than 2 cards = no rail.
 * Ruling 415: "Similar products" is the API's spec match (`like`, up to 8, each card with its
 * spec line); the item group's list read (`group`) gives the brand's slug.
 */
export function ProductRailsView({
  p,
  group,
  like,
  seen,
  nav,
}: {
  p: Product;
  group: ProductsResponse['data'];
  like: SimilarResponse['data'];
  seen: Readonly<Record<string, readonly ProductCard[]>>;
  nav: Pick<ShopNav, 'open'>;
}) {
  const rails = productRails(p, brandSlugOf(group.facets.brands, p.brand));
  const items = productRailItems<ProductCard & { why?: string | null }>(
    p,
    rails.map((r) => ({
      id: r.id,
      items: r.id === 'similar' ? like.items : (seen[r.id] ?? []),
    })),
  );
  return (
    <>
      {rails.map((r) => (
        <RailSheet
          key={r.id}
          rail={r.id === 'similar' ? { ...r, title: RELATED_TITLE } : r}
          items={items[r.id] ?? []}
          nav={nav}
          note={r.id === 'similar' && like.basis === 'group' ? SIMILAR_BY_TYPE : undefined}
        />
      ))}
    </>
  );
}

const NO_SIMILAR: SimilarResponse['data'] = { basis: 'specs', items: [] };

/** The rails' reads (the item group's list for the brand's slug, the similar match), then the view. */
function ProductRails({ p, nav }: { p: Product; nav: ShopNav }) {
  const brand = useBrandView();
  const q = useAccountQuery(productsPath({ group: p.group.slug }), ProductsResponse);
  const group = q.state === 'ok' ? q.data : undefined;
  const s = useAccountQuery(`/catalogue/products/${p.id}/similar`, SimilarResponse);
  const [seen, setSeen] = useState<Readonly<Record<string, readonly ProductCard[]>>>({});
  const report = useCallback((id: string, items: readonly ProductCard[]) => {
    setSeen((x) => (x[id] === items ? x : { ...x, [id]: items }));
  }, []);
  if (!group || s.state === 'loading') return null;
  // A failed similar read only leaves that row out.
  const like = (s.state === 'ok' ? s.data : undefined) ?? NO_SIMILAR;
  const rails = productRails(p, brandSlugOf(group.facets.brands, p.brand));
  return (
    <>
      {rails.map((r) =>
        r.id === 'similar' ? null : <RailFetch key={r.id} rail={r} report={report} />,
      )}
      <ProductRailsView p={p} group={group} like={like} seen={seen} nav={nav} />
      {!brand && <RecentlyViewed p={p} nav={nav} />}
    </>
  );
}

/** Ruling 415: the key specs read from the item name, as chips under the title. */
export function SpecChips({ chips }: { chips: readonly { label: string; value: string }[] }) {
  if (chips.length === 0) return null;
  return (
    <View style={p_.specChips} accessibilityLabel="Key specs">
      {chips.map((c) => (
        <Text key={c.label} style={p_.specChip}>
          <Text style={p_.specChipKey}>{c.label} </Text>
          {c.value}
        </Text>
      ))}
    </View>
  );
}

/** `product`: gallery, the product's facts, the rails, help (as the web's `#product/<id>`). */
/**
 * Ruling 450 (owner 26-11-2026): Share sends the product's DETAILS and its catalogue photo, never
 * a link and never a price, offer or stock (`productShare` in shared). On iOS one share sheet gets
 * the photo file (cached through pdf.ts) and the text together (WhatsApp sends the photo with the
 * text as its caption). React Native's Share takes no file on Android, so there the text goes
 * alone; the photo too would need a new native module (react-native-share), left out on purpose.
 */
export async function shareProduct(p: ShareableProduct): Promise<void> {
  const s = productShare(p);
  try {
    const uri = Platform.OS === 'ios' ? await photoUri(s.photoId, s.fileName) : null;
    await Share.share(
      uri === null
        ? { message: s.text, title: s.title }
        : { url: uri, message: s.text, title: s.title },
      Platform.OS === 'ios' ? { subject: s.title } : undefined,
    );
  } catch {
    // the sheet did not open: nothing was shared
  }
}

/**
 * The photo cached for the share sheet (pdf.ts, the one file that writes to the cache folder,
 * loaded on the tap so the shop screens do not pull in the file system); null on any failure.
 */
async function photoUri(id: string | null, name: string): Promise<string | null> {
  if (id === null) return null;
  try {
    const { cachePhoto } = await import('../account/pdf');
    return await cachePhoto(`/catalogue/photos/${encodeURIComponent(id)}?size=full`, name);
  } catch {
    return null;
  }
}

/**
 * Ruling 450: Share on the photo's top-right corner (Amazon's app), a white 44 pt disc with the
 * platform's own glyph (iOS's box-and-arrow, Android's three joined dots).
 */
export function ShareProductButton({
  p,
  onPress,
}: {
  p: ShareableProduct;
  /** The product page opens the customer card's sheet; elsewhere the text share is kept. */
  onPress?: () => void;
}) {
  const s = productShare(p);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Share ${s.title}`}
      accessibilityHint="Shares the product details and photo, no price"
      onPress={onPress ?? (() => void shareProduct(p))}
      hitSlop={4}
      style={({ pressed }) => [p_.share, pressed && pressedFx]}
    >
      <Icon name={shareIcon()} size={22} color={t.ink900} />
    </Pressable>
  );
}

export function ProductScreen({
  id,
  role,
  nav,
  firmName = '',
  firmCity = null,
  firmPhone = '',
}: {
  id: string;
  role: Role;
  nav: ShopNav;
  firmName?: string;
  firmCity?: string | null;
  firmPhone?: string;
}) {
  const q = useAccountQuery(productPath(id), ProductResponse);
  // Owner 08-12-2026: a brand login has no Wish List, share card, schemes, issues or team.
  const brand = useBrandView();
  const p = q.state === 'ok' ? q.data : undefined;
  // Ruling 398: the screen shown is the view (a fetch ahead never is).
  useUsageView('product_view', id);
  const ordering = useContext(OrderingContext);
  // Ruling 424: where the buy block ends (in the scroll content), and whether it is scrolled past
  const top = useRef(0);
  const inSheet = useRef(0);
  const [past, setPast] = useState(false);
  const [offersOpen, setOffersOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [hpSpecsOpen, setHpSpecsOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const v = p ? priceView(p) : null;
  const model = p ? modelText(p.model) : null;
  const pageWin = useWindow();
  // Ruling 511: a Fold's column is centred at COMFORT_MAX; the white sheets still reach the edges
  const colPad = columnPad(pageWin.width, pageWin.height);
  const photoBox =
    !pageWin.wide && pageWin.width >= 520
      ? { width: photoSide(pageWin.width), alignSelf: 'center' as const }
      : undefined;
  const page = (
    <View style={p_.screen}>
      <FlatSheetContext.Provider value>
        <SheetPadContext.Provider value={colPad}>
          <EdgeScroll
            style={m_.scroll}
            contentContainerStyle={m_.body}
            scrollEventThrottle={64}
            onScroll={(e) => {
              const y = e.nativeEvent.contentOffset.y;
              const next = inSheet.current > 0 && y > top.current + inSheet.current;
              if (next !== past) setPast(next);
            }}
          >
            {/* Ruling 450: Back reads "Back to Home" (never a second Home button); Share is on the photo */}
            <BackRow label={nav.backLabel} onPress={nav.back} spelled />
            {/* review P1 point 41: the standard empty state, not a bare line */}
            {q.state === 'not_found' ? (
              <EmptyState kind="productGone" onGo={() => nav.open({ name: 'shop' })} />
            ) : (
              <CatalogueNotice q={q} loading={<SkeletonProductPage />} />
            )}
            {p && (
              <View onLayout={(e) => (top.current = e.nativeEvent.layout.y)}>
                <ProductView
                  p={p}
                  role={role}
                  onOpen={nav.open}
                  offersOpen={offersOpen}
                  onToggleOffers={() => {
                    foldNext();
                    setOffersOpen((x) => !x);
                  }}
                  aboutOpen={aboutOpen}
                  onToggleAbout={() => {
                    foldNext();
                    setAboutOpen((x) => !x);
                  }}
                  hpSpecsOpen={hpSpecsOpen}
                  onToggleHpSpecs={() => {
                    foldNext();
                    setHpSpecsOpen((x) => !x);
                  }}
                  family={
                    <FamilyPicker p={p} onOpen={(pid) => nav.open({ name: 'product', id: pid })} />
                  }
                  deskLine={<DeskLine />}
                  {...(!brand && { onScheme: nav.scheme, onReport: () => setReporting(true) })}
                  together={
                    <BoughtTogether
                      key={p.id}
                      p={p}
                      role={role}
                      onOpen={(pid) => nav.open({ name: 'product', id: pid })}
                    />
                  }
                  gallery={
                    <View style={photoBox}>
                      <Gallery p={p} />
                      <View style={p_.shareOn}>
                        {!brand && <ShareProductButton p={p} onPress={() => setSharing(true)} />}
                      </View>
                    </View>
                  }
                  add={
                    <View
                      onLayout={(e) =>
                        (inSheet.current = e.nativeEvent.layout.y + e.nativeEvent.layout.height)
                      }
                    >
                      {ordering && <AddToCart productId={p.id} />}
                      {/* Ruling 400: every role may keep a Wish List. */}
                      {!brand && <WishButton productId={p.id} />}
                    </View>
                  }
                />
              </View>
            )}
            {p && <ProductRails p={p} nav={nav} />}
            {p && !brand && (
              <View style={m_.pad}>
                <CategoryTeam category={p.category} lead="Need details?" />
              </View>
            )}
            <UpdatedLine asOf={q.asOf} what="Catalogue" />
            {/* room for the bar */}
            {ordering && v?.kind === 'price' && <View style={p_.barRoom} />}
          </EdgeScroll>
        </SheetPadContext.Provider>
      </FlatSheetContext.Provider>
      {p && ordering && past && v?.kind === 'price' && <StickyBuy p={p} fig={v.fig} />}
      <SheetPresence show={!!p && sharing}>
        {p && sharing && (
          <ShareCardSheet
            product={p}
            firmName={firmName}
            firmCity={firmCity}
            firmPhone={firmPhone}
            onClose={() => setSharing(false)}
          />
        )}
      </SheetPresence>
    </View>
  );
  // Owner 27-11: "Report an issue with this product" opens the report screen over the product
  // (as a document's, Ruling 449), its text started with the product.
  return (
    <StackView
      onBack={() => setReporting(false)}
      layers={[
        { key: 'product', node: page },
        ...(reporting && p
          ? [
              {
                key: 'report',
                node: (
                  <ReportScreen
                    onBack={() => setReporting(false)}
                    initialText={`Product: ${p.name}${model ? ` (model ${model})` : ''}\n`}
                    backLabel="Product"
                  />
                ),
              },
            ]
          : []),
      ]}
    />
  );
}

/**
 * Ruling 424: once the buy block has scrolled up out of sight, a slim bar keeps the price and
 * "Add to cart" (one unit) in reach. Only with a figure, while ordering is on; never for price on
 * request or a withheld price. A plain absolutely placed View (no new dependency).
 */
export function StickyBuy({ p, fig }: { p: Product; fig: string }) {
  const wide = useWindow().wide;
  // Ruling 471: on a wide window the price and button sit together at the right edge, so the button
  // is never on the open foldable's centre line. The same elements in the same places on a phone.
  const room = useCreaseRoom(16);
  const edgePad = useEdgePad();
  return (
    <View
      style={[p_.bar, wide && p_.barWide, edgePad(p_.bar)]}
      accessibilityLabel="Add to cart bar"
    >
      <View style={[p_.barFig, wide && { maxWidth: Math.max(0, room - 168 - 12) }]}>
        <PriceFig fig={fig} size={18} />
        <Text style={p_.barGst}> incl. GST</Text>
      </View>
      <View style={p_.barAdd}>
        <QuickAdd productId={p.id} name={p.name} big />
      </View>
    </View>
  );
}

const p_ = StyleSheet.create({
  taxable: {
    marginTop: 2,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 20,
    color: t.ink700,
    fontVariant: ['tabular-nums'],
  },
  // Ruling 450: Share on the photo's top-right corner, a white disc over the photo
  shareOn: { position: 'absolute', top: 8, right: 8, zIndex: 2 },
  share: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#fff',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(15,17,17,0.12)',
    ...lift,
  },
  // Ruling 415: key spec chips under the title.
  specChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  specChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: t.tile,
    fontFamily: fontFamily.semibold,
    fontSize: 13,
    lineHeight: 20,
    color: t.ink900,
  },
  specChipKey: { fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6, paddingTop: 10 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: t.line300 },
  dotOn: { backgroundColor: t.ink900 },
  // Ruling 418: the store link reads as a link (amber ink, sentence case).
  store: { letterSpacing: 0, textTransform: 'none', fontSize: 14, color: t.link },
  storeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14 },
  storeText: { marginTop: 0, flexShrink: 1 },
  storeChip: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: t.line200,
    backgroundColor: t.cardBg,
  },
  buyCard: {
    marginTop: 14,
    paddingHorizontal: 14,
    paddingBottom: 14,
    borderRadius: 8,
    backgroundColor: t.cardBg,
    ...lift,
  },
  brand: {
    marginTop: 14,
    fontFamily: fontFamily.semibold,
    fontSize: 12,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: t.ink700,
  },
  name: {
    marginTop: 4,
    fontFamily: fontFamily.bold,
    fontSize: 20,
    lineHeight: 26,
    color: t.ink900,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  chip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: 4,
    fontFamily: fontFamily.medium,
    fontSize: 12,
    color: t.ink900,
  },
  chipKey: { color: t.ink600 },

  price: { marginTop: 14, gap: 2 },
  label: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.ink700 },
  fig: {
    fontFamily: fontFamily.bold,
    fontSize: 28,
    lineHeight: 34,
    color: t.ink900,
    fontVariant: ['tabular-nums'],
  },
  gst: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  figLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end' },
  screen: { flex: 1 },
  centred: { alignSelf: 'center' },
  // Ruling 467: the wide product page's two columns (the gallery column sizes itself)
  twoCol: { flexDirection: 'row', alignItems: 'flex-start', gap: 24 },
  colGallery: { flexShrink: 0 },
  colFacts: { flex: 1, minWidth: 0 },
  barRoom: { height: 64 },
  // Ruling 424: the sticky Add to cart bar (phone), above the tab bar
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: t.line300,
    backgroundColor: t.surface,
  },
  barWide: { justifyContent: 'flex-end' },
  barFig: { flexShrink: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end' },
  barGst: { fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 }, // review P1 point 11
  barAdd: { width: 168 },
  barAddFull: { flex: 1 },
  note: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  from: { fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
  ask: { fontFamily: fontFamily.semibold, fontSize: 18, color: t.ink700 },
  block: {
    marginTop: 16,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: t.line200,
    gap: 4,
  },
  blockTitle: { marginBottom: 6, fontFamily: fontFamily.bold, fontSize: 18, color: t.ink900 },
  bhead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  custRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 },
  custTitle: { flex: 1, fontSize: 16 },
  custBody: { gap: 4, paddingTop: 6 },
  blockTitleIn: { fontFamily: fontFamily.bold, fontSize: 18, color: t.ink900 },
  brow: { gap: 10, paddingRight: 16, paddingVertical: 2 },
  bc: {
    width: 220,
    paddingVertical: 10,
    paddingHorizontal: 12,
    gap: 4,
    borderWidth: 1,
    borderColor: t.btnSecondaryEdge,
    borderRadius: 8,
    backgroundColor: t.surface,
  },
  bcTitle: { fontFamily: fontFamily.bold, fontSize: 14, lineHeight: 20, color: t.ink900 },
  bcText: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink900 },
  bcBank: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  bcMore: { flexDirection: 'row', alignItems: 'center', gap: 2, marginTop: 'auto', paddingTop: 2 },
  bcMoreText: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.link },
  seeAll: { flexDirection: 'row', alignItems: 'center', gap: 2, marginTop: 10, minHeight: 32 },
  seeAllText: { fontFamily: fontFamily.regular, fontSize: 14, color: t.link },
  item: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 22, color: t.ink900 },
  point: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 3 },
  pointDot: {
    width: 5,
    height: 5,
    marginTop: 8,
    borderRadius: 3,
    backgroundColor: t.amber500,
  },
  pointText: {
    flex: 1,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 21,
    color: t.ink900,
  },
  report: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 16,
  },
  reportText: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink700 },
  specOdd: { backgroundColor: t.tile },
  spec: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 8,
    minHeight: 40,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  // Ruling 424: label 40% wide, semibold grey; value 14px; rows at least 40 tall
  specKey: { width: '40%', fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink600 },
  specVal: { flex: 1, fontFamily: fontFamily.regular, fontSize: 14, color: t.ink900 },
});
