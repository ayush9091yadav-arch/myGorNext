import { foldNext } from '../ui/motion';
import { EmptyState } from '../ui/EmptyState';
import { useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { Platform, Share, StyleSheet, Text, View } from 'react-native';
import { shareIcon } from '../ui/platform';
import { Pressable } from '../ui/Press';
import { EdgeScroll } from '../ui/Bleed';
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
  railBrandSlug,
  railGroupPath,
  formatDmy,
  lastBoughtText,
  gstLine,
  productPath,
  productsPath,
  productRailItems,
  productRails,
  productSpecs,
  seeAllOffers,
  specValue,
  type BenefitCard,
  type Product,
  type ProductCard,
  type Role,
  productStoreLabel,
  modelText,
  productShare,
  type ShareableProduct,
} from '@mygronext/shared';
import { CategoryTeam } from '../account/Team';
import { OrderingContext } from '../ordering/context';
import { BoughtTogether } from '../ordering/BoughtTogether';
import { FlatSheetContext, SectionHeader, Sheet } from '../account/ui';
import { StackView } from '../nav/StackView';
import { ReportScreen } from '../account/ReportScreen';
import { ShareCardSheet } from './ShareCardSheet';
import { SheetPresence } from '../ui/Sheet';
import { AboutView, FamilyPicker, Highlights } from './ProductParts';
import { HpAbout, HpDocuments, HpGoesWith, HpSpecs } from './HpParts';
import { Icon } from '../account/icons';
import { useAccountQuery, type AccountQuery } from '../account/useAccountQuery';
import { ProductSchemes } from '../schemes/Hints';
import { isBrandView, useBrandView } from '../brand/brandView';
import { fontFamily, lift, t } from '../theme';
import { PageBadges } from './Badges';
import { mayPrice, type ShopNav, type ShopRoute } from './model';
import { RailSheet } from './Landing';
import { m_, useCatalogueHome } from './ShopScreens';
import {
  CatalogueNotice,
  Note,
  PriceFig,
  ProductRail,
  UpdatedLine,
  WholePrice,
  priceView,
} from './ui';
import { useUsageView } from '../usage';
import { SkeletonCardRail, SkeletonProductPage } from '../ui/Skeleton';
import { useContentWidth, useWindow } from '../ui/useLayout';
import { columnPad, galleryWidth } from '../ui/layout';
import { SheetPadContext, useCardRow, useSheetPad } from '../account/ui';
import { ADD_BAR_H, ProductAddBar, ProductTopBar } from '../ordering/ProductBars';
import { PhotoViewer, ProductGallery } from './ProductGallery';
import type { ScrollViewInstance } from 'react-native';
import { pressedFx } from '../ui/ds';

/**
 * Decision 102: one GST-inclusive indicative figure, or why there is none. Product page redesign
 * (owner 11-12-2026): "₹60,210 incl. GST" in whole rupees (no raised paise), the date it holds
 * from in small grey under it; "Price on request" leaves the asking to the add bar.
 */
export function PriceBlock({ p, priced }: { p: Product; priced: boolean }) {
  const v = priceView(p);
  let body: ReactNode;
  if (v?.kind === 'price')
    body = (
      <>
        {p.bundle && <Text style={p_.label}>Bundle price</Text>}
        <View style={p_.figLine}>
          <WholePrice.Provider value>
            <PriceFig fig={v.fig} size={28} />
          </WholePrice.Provider>
          <Text style={p_.gst}> incl. GST</Text>
        </View>
        {/* review P1 point 39: the taxable value and the rate the store was last billed; with no
            known rate only "incl. GST" */}
        {p.gstPct && p.price?.amountInclGst ? (
          <Text style={p_.taxable}>{gstLine(p.price.amountInclGst, p.gstPct)}</Text>
        ) : null}
        {p.price?.from && <Text style={p_.from}>Price since {formatDmy(p.price.from)}</Text>}
      </>
    );
  else if (v?.kind === 'ask') body = <Text style={p_.ask}>Price on request</Text>;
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
        <Icon name="chevron" size={12} color={t.ink900} />
      </View>
    </Pressable>
  );
}

/**
 * Ruling 344 (owner 23-11): the live brand offers covering this product, one card per benefit,
 * then "See all offers". Consumer offers: no figure is worked out from GroNext's price (Ruling
 * 347); nothing when there are no offers. Product page redesign (owner 11-12-2026): shown open
 * (no closed row), with "Explain to customer" and the customer card's share beside "See all".
 */
export function ProductOffers({
  p,
  role,
  onOpen,
  onShareCard,
}: {
  p: Product;
  role: Role;
  onOpen: (r: ShopRoute) => void;
  /** The customer card's share sheet (absent: no share, a brand login). */
  onShareCard?: () => void;
}) {
  if (p.offers.length === 0) return null;
  // The price only picks the cashback slab this product reaches (Ruling 380).
  const cards = benefitCards(p.offers, mayPrice(role) ? (p.price?.amountInclGst ?? null) : null);
  const all = seeAllOffers(p.offers);
  const openOffer = (id: string) => onOpen({ name: 'offer', id });
  // A brand login has no customers of its own: the section is named as the Offers page is.
  const name = isBrandView() ? 'Customer offers' : 'Offers for your customer';
  // Ruling 416: never for partner-only offers (customerOffers).
  // a brand login never (the explainer is a store's selling tool)
  const explain = !isBrandView() && customerOffers(p.offers).length > 0;
  return (
    <Sheet label={name}>
      <SectionHeader
        title={name}
        link="See all"
        onLink={() =>
          onOpen(
            'offerId' in all
              ? { name: 'offer', id: all.offerId }
              : { name: 'offers', filter: all.brand ? { brand: all.brand } : {} },
          )
        }
      />
      {cards.length > 0 ? (
        <EdgeScroll
          horizontal
          showsHorizontalScrollIndicator={false}
          decelerationRate="fast"
          snapToInterval={230}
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
      {(explain || onShareCard) && (
        <View style={p_.offerActions}>
          {explain && (
            <Pressable
              accessibilityRole="link"
              onPress={() => onOpen({ name: 'explain', product: p.id })}
              style={({ pressed }) => [p_.offerAct, pressed && pressedFx]}
            >
              <Text style={p_.offerActText}>Explain to customer</Text>
              <Icon name="chevron" size={14} color={t.ink900} />
            </Pressable>
          )}
          {onShareCard && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Share a card with your customer"
              onPress={onShareCard}
              style={({ pressed }) => [p_.offerAct, pressed && pressedFx]}
            >
              <Icon name={shareIcon()} size={16} color={t.ink900} />
              <Text style={p_.offerActText}>Share card</Text>
            </Pressable>
          )}
        </View>
      )}
    </Sheet>
  );
}

/** At most this many key specs near the top (owner 11-12-2026: "4-6 most useful"). */
export const KEY_SPECS_MAX = 6;

/**
 * Product page redesign (owner 11-12-2026): the key specs at a glance, from what the product
 * already carries: HP's own key specifications, else the specs read from the item's name, then
 * the warranty. Nothing is guessed; the whole table stays under "Specifications".
 */
export function keySpecRows(p: Product): [string, string][] {
  const own: [string, string][] =
    (p.hp?.keySpecs.length ?? 0) > 0
      ? (p.hp?.keySpecs ?? []).map((k): [string, string] => [k.name, k.value])
      : (p.specs ?? []).map((c): [string, string] => [c.label, c.value]);
  const warranty = specValue(p.warranty);
  const rows: [string, string][] = [
    ...own,
    ...(own.length === 0 ? [['Product type', p.group.name] as [string, string]] : []),
    ...(warranty ? [['Warranty', warranty] as [string, string]] : []),
  ];
  return rows.filter(([, v]) => v.trim() !== '').slice(0, KEY_SPECS_MAX);
}

/** The key specs as a compact two-column list, then "All specifications". */
export function KeySpecs({ rows, onAll }: { rows: [string, string][]; onAll?: () => void }) {
  if (rows.length === 0) return null;
  return (
    <View style={p_.keyWrap} accessibilityLabel="Key specifications">
      <View style={p_.keyGrid}>
        {rows.map(([k, v]) => (
          <View key={k} style={p_.keyCell}>
            <Text style={p_.keyK} numberOfLines={1}>
              {k}
            </Text>
            <Text style={p_.keyV} numberOfLines={2}>
              {v}
            </Text>
          </View>
        ))}
      </View>
      {onAll && (
        <Pressable
          accessibilityRole="link"
          onPress={onAll}
          hitSlop={6}
          style={({ pressed }) => [p_.allSpecs, pressed && pressedFx]}
        >
          <Text style={p_.allSpecsText}>All specifications</Text>
          <Icon name="chevron" size={14} color={t.ink900} />
        </Pressable>
      )}
    </View>
  );
}

/** "Model AU-LA298A · Part AU-LA298A-1742" as one grey line (no chips); null with neither. */
export function modelPartLine(p: Pick<Product, 'model' | 'partNo'>): string | null {
  const model = modelText(p.model);
  const part = specValue(p.partNo);
  const bits = [model && `Model ${model}`, part && `Part ${part}`].filter(Boolean);
  return bits.length > 0 ? bits.join(' · ') : null;
}

/**
 * The product's facts, hook-free. Product page redesign (owner 11-12-2026): the photos on white
 * across the page, then the store link, the title, the model and part line, the price with the
 * scheme line under it, "Last bought", the family, the key specs; then About this item, the
 * customer offers (open), Frequently bought together and the whole Specifications table.
 */
export function ProductView({
  p,
  role,
  onOpen,
  gallery,
  family,
  aboutOpen = false,
  hpSpecsOpen = false,
  onToggleHpSpecs,
  onToggleAbout,
  together,
  onScheme,
  onShareCard,
  bought,
  onAllSpecs,
  onSpecsAt,
}: {
  p: Product;
  role: Role;
  onOpen: (r: ShopRoute) => void;
  /** Schemes (owner 04-12-2026): a scheme line under the price opens its scheme; null opens the
   * schemes list ("+N more schemes", ruling 07-12-2026). */
  onScheme?: (code: string | null) => void;
  gallery?: ReactNode;
  /** Owner 27-11 (Amazon): "Other models in this family" (the screen's read), under the price. */
  family?: ReactNode;
  /** Owner 27-11: About this item folds after ABOUT_SHOWN points (the screen holds the state). */
  aboutOpen?: boolean;
  onToggleAbout?: () => void;
  /** HP's technical details fold after HP_SPEC_ROWS_SHOWN rows (the screen holds the state). */
  hpSpecsOpen?: boolean;
  onToggleHpSpecs?: () => void;
  /** Frequently bought together, before the Specifications (owner 27-11: specs below). */
  together?: ReactNode;
  /** The customer card's share sheet, from the offers section. */
  onShareCard?: () => void;
  /** "Last bought …" when the store's invoices have this product. */
  bought?: ReactNode;
  /** "All specifications": the screen scrolls to the table. */
  onAllSpecs?: () => void;
  /** Where the Specifications table starts in the page (for "All specifications"). */
  onSpecsAt?: (y: number) => void;
}) {
  // Ruling 387: placeholders ("#", "-", "NA", "0") are no value, so their rows are left out.
  const specs = productSpecs(p, CATEGORY_NAMES[p.category]);
  const about = aboutItem(p.name);
  const wide = useWindow().wide;
  const pad = useSheetPad();
  const line = modelPartLine(p);
  const keys = keySpecRows(p);
  // the photo carries "New"; the other badges (Bestseller, Back in stock, Bundle, Customer offer)
  // stay under the title
  const badges = { ...p, isNew: false };
  const facts = (
    <>
      {/* Ruling 418: Amazon's "Visit the HP store", now a small link above the title */}
      {p.brandSlug ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={productStoreLabel(p.brand)}
          hitSlop={8}
          onPress={() => onOpen({ name: 'brand', slug: p.brandSlug ?? '', title: p.brand })}
          style={({ pressed }) => [p_.storeRow, pressed && pressedFx]}
        >
          <Text style={p_.storeText} numberOfLines={1}>
            {productStoreLabel(p.brand)}
          </Text>
          <Icon name="chevron" size={13} color={t.ink700} />
        </Pressable>
      ) : (
        <Text style={p_.brand}>{p.brand}</Text>
      )}
      {/* owner 28-11: the item's whole SAP name as the title, never cut */}
      <Text style={p_.name} accessibilityRole="header">
        {p.name}
      </Text>
      {line && <Text style={p_.modelLine}>{line}</Text>}
      {/* Ruling 408: every badge that applies (New is on the photo) */}
      <PageBadges p={badges} />
      <PriceBlock p={p} priced={mayPrice(role)} />
      {/* M3 (UX review 09-12-2026): no scheme nudge on a product that cannot be added */}
      {onScheme && priceView(p)?.kind === 'price' && (
        <ProductSchemes id={p.id} role={role} onOpen={onScheme} compact />
      )}
      {bought}
      {family}
      <KeySpecs rows={keys} onAll={specs.length > keys.length ? onAllSpecs : undefined} />
      <Highlights p={p} />
      <BundleBlock p={p} />
    </>
  );
  return (
    <>
      <Sheet label="Product">
        {/* Ruling 467: wide, photos left and the facts right; a phone: the photos across the
            page (out to the screen's edges), the facts under them */}
        {wide ? (
          <View style={p_.twoCol}>
            <View style={p_.colGallery}>{gallery}</View>
            <View style={p_.colFacts}>{facts}</View>
          </View>
        ) : (
          <>
            <View style={{ marginHorizontal: -(16 + pad), marginTop: -16 }}>{gallery}</View>
            {facts}
          </>
        )}
      </Sheet>
      {about.length > 0 && (
        <Sheet label="About this item">
          <AboutView points={about} open={aboutOpen} onToggle={onToggleAbout} />
        </Sheet>
      )}
      <HpAbout hp={p.hp} />
      <ProductOffers p={p} role={role} onOpen={onOpen} onShareCard={onShareCard} />
      {together}
      {/* owner 27-11: the specifications in their own section, below the fold */}
      <View onLayout={(e) => onSpecsAt?.(e.nativeEvent.layout.y)}>
        <Sheet label="Specifications">
          <Text style={p_.blockTitle} accessibilityRole="header">
            Specifications
          </Text>
          {specs.map(([k, v], i) => (
            <View key={k} style={[p_.spec, i === specs.length - 1 && p_.specLast]}>
              <Text style={p_.specKey}>{k}</Text>
              <Text style={p_.specVal}>{v}</Text>
            </View>
          ))}
        </Sheet>
      </View>
      <HpSpecs hp={p.hp} open={hpSpecsOpen} onToggle={onToggleHpSpecs} />
      <HpDocuments hp={p.hp} />
      <HpGoesWith hp={p.hp} onOpen={(id) => onOpen({ name: 'product', id })} />
    </>
  );
}

/** Ruling 415: what a lower-confidence "Similar products" row says (no specs could be read). */
export const SIMILAR_BY_TYPE = 'Matched by product type, not by specs';
/** Owner 27-11: Amazon's "Products related to this item" (the API's spec match). */
export const RELATED_TITLE = 'Similar products';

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
      <ProductRail items={shown} onOpen={(id) => nav.open({ name: 'product', id })} home addable />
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
 * spec line); the brand's slug is the product's own (`railBrandSlug`).
 */
export function ProductRailsView({
  p,
  brandSlug,
  like,
  seen,
  nav,
}: {
  p: Product;
  /** The brand's slug (`railBrandSlug`); null: no "More from <brand>". */
  brandSlug: string | null;
  like: SimilarResponse['data'];
  seen: Readonly<Record<string, readonly ProductCard[]>>;
  nav: Pick<ShopNav, 'open'>;
}) {
  const rails = productRails(p, brandSlug);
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
          home
        />
      ))}
    </>
  );
}

const NO_SIMILAR: SimilarResponse['data'] = { basis: 'specs', items: [] };
const NO_SEEN: Readonly<Record<string, readonly ProductCard[]>> = {};

/** The similar read's path (started by the screen with the product read, owner 12-12-2026). */
export const similarPath = (id: string): string => `${productPath(id)}/similar`;

/** A rail still loading: its skeleton (heading and cards), the height of the real one. */
function RailsLoading({ rails }: { rails: number }) {
  const row = useCardRow(2, 4, 'half');
  return <SkeletonCardRail cardWidth={row.width} cards={3} rails={rails} action />;
}

/**
 * The rails under a product. Owner 12-12-2026 ("this part takes time to load"): no waterfall.
 * The similar read is started by the screen together with the product read (`like`); the brand
 * rail's list read and Recently viewed start as soon as the product is in (the brand's slug is
 * the product's own, Ruling 418: the item group's whole list is read only from an older API
 * without it). Each rail's place holds a skeleton while its read is on its way, so the page does
 * not jump when the cards arrive; a failed read only leaves its row out.
 */
function ProductRails({
  p,
  nav,
  like: s,
}: {
  p: Product;
  nav: ShopNav;
  like: AccountQuery<SimilarResponse['data']>;
}) {
  const brand = useBrandView();
  const q = useAccountQuery(railGroupPath(p), ProductsResponse);
  const brandSlug = railBrandSlug(p, q.state === 'ok' ? q.data?.facets.brands : undefined);
  const rails = productRails(p, brandSlug);
  const brandRail = rails.find((r) => r.id === 'brand');
  const b = useAccountQuery(brandRail ? productsPath(brandRail.query) : null, ProductsResponse);
  const brandItems = b.state === 'ok' ? b.data?.items : undefined;
  const seen = useMemo(
    (): Readonly<Record<string, readonly ProductCard[]>> =>
      brandItems ? { brand: brandItems } : NO_SEEN,
    [brandItems],
  );
  const like = (s.state === 'ok' ? s.data : undefined) ?? NO_SIMILAR;
  // still on its way: the similar match, or the brand's list (or, from an older API, the group
  // list that gives the brand's slug)
  const brandWait = brandRail ? b.state === 'loading' : q.state === 'loading';
  return (
    <>
      {s.state === 'loading' ? (
        <RailsLoading rails={brandWait ? 2 : 1} />
      ) : (
        <>
          <ProductRailsView p={p} brandSlug={brandSlug} like={like} seen={seen} nav={nav} />
          {brandWait && <RailsLoading rails={1} />}
        </>
      )}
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

/** "Last bought 12-11-2026 · 3 units ›" from the store's own invoices (Bought before). */
function BoughtLine({ id, onOpen }: { id: string; onOpen: () => void }) {
  const q = useCatalogueHome();
  const hit = q.state === 'ok' ? q.data?.boughtBefore.find((x) => x.id === id) : undefined;
  const text = lastBoughtText(hit?.lastBought);
  if (!text) return null;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${text}. Opens what you bought before`}
      onPress={onOpen}
      hitSlop={4}
      style={({ pressed }) => [p_.bought, pressed && pressedFx]}
    >
      <Icon name="repeat" size={16} color={t.ink700} />
      <Text style={p_.boughtText}>{text}</Text>
      <Icon name="chevron" size={14} color={t.ink700} />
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
  // Owner 12-12-2026: the similar match is read with the product (not after it), for the rails
  const like = useAccountQuery(similarPath(id), SimilarResponse);
  // Owner 08-12-2026: a brand login has no Wish List, share card, schemes, issues or team.
  const brand = useBrandView();
  const p = q.state === 'ok' ? q.data : undefined;
  // Ruling 398: the screen shown is the view (a fetch ahead never is).
  useUsageView('product_view', id);
  const ordering = useContext(OrderingContext);
  const scroll = useRef<ScrollViewInstance | null>(null);
  const specsAt = useRef(0);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [hpSpecsOpen, setHpSpecsOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [zoom, setZoom] = useState<number | null>(null);
  const [wishError, setWishError] = useState('');
  const v = p ? priceView(p) : null;
  const model = p ? modelText(p.model) : null;
  const pageWin = useWindow();
  const width = useContentWidth();
  // Ruling 511: a Fold's column is centred at COMFORT_MAX; the white sheets still reach the edges
  const colPad = columnPad(pageWin.width, pageWin.height);
  const galleryW = pageWin.wide ? galleryWidth(pageWin.width, pageWin.height) : width;
  // the add bar shows for a price (while ordering is on) and for a price on request
  const bar = !!p && (v?.kind === 'ask' || (v?.kind === 'price' && ordering !== null));
  const page = (
    <View style={p_.screen}>
      <ProductTopBar
        label={nav.backLabel}
        onBack={nav.back}
        onSearch={nav.search}
        onShare={p && !brand ? () => setSharing(true) : undefined}
        productId={p && !brand ? p.id : undefined}
        onCart={nav.cart}
        onWishError={setWishError}
      />
      {wishError !== '' && (
        <Text style={p_.wishError} accessibilityRole="alert" onPress={() => setWishError('')}>
          {wishError}
        </Text>
      )}
      <FlatSheetContext.Provider value>
        <SheetPadContext.Provider value={colPad}>
          <EdgeScroll ref={scroll} style={m_.scroll} contentContainerStyle={m_.body}>
            {/* review P1 point 41: the standard empty state, not a bare line */}
            {q.state === 'not_found' ? (
              <EmptyState kind="productGone" onGo={() => nav.open({ name: 'shop' })} />
            ) : (
              <CatalogueNotice q={q} loading={<SkeletonProductPage />} />
            )}
            {p && (
              <ProductView
                p={p}
                role={role}
                onOpen={nav.open}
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
                {...(!brand && {
                  onScheme: nav.scheme,
                  onShareCard: () => setSharing(true),
                  bought: <BoughtLine id={p.id} onOpen={() => nav.open({ name: 'bought' })} />,
                })}
                onAllSpecs={() =>
                  scroll.current?.scrollTo?.({
                    y: Math.max(0, specsAt.current - 8),
                    animated: true,
                  })
                }
                onSpecsAt={(y) => (specsAt.current = y)}
                together={
                  <BoughtTogether
                    key={p.id}
                    p={p}
                    role={role}
                    onOpen={(pid) => nav.open({ name: 'product', id: pid })}
                  />
                }
                gallery={<ProductGallery p={p} width={galleryW} onZoom={setZoom} />}
              />
            )}
            {p && <ProductRails p={p} nav={nav} like={like} />}
            {p && !brand && (
              <View style={m_.pad}>
                <CategoryTeam category={p.category} lead="Need details?" />
              </View>
            )}
            {/* Owner 27-11: "Report an issue with this product"; owner 11-12-2026: a small link
                at the very foot of the page */}
            {p && !brand && (
              <Pressable
                accessibilityRole="button"
                onPress={() => setReporting(true)}
                hitSlop={6}
                style={({ pressed }) => [p_.report, pressed && pressedFx]}
              >
                <Text style={p_.reportText}>Report an issue with this product</Text>
              </Pressable>
            )}
            <UpdatedLine asOf={q.asOf} what="Catalogue" />
            {/* room for the add bar */}
            {bar && <View style={{ height: ADD_BAR_H }} />}
          </EdgeScroll>
        </SheetPadContext.Provider>
      </FlatSheetContext.Provider>
      {p && <ProductAddBar p={p} />}
      {p && zoom !== null && (
        <PhotoViewer
          p={p}
          at={zoom}
          width={pageWin.width}
          height={pageWin.height}
          onClose={() => setZoom(null)}
        />
      )}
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

const p_ = StyleSheet.create({
  // Ruling 450: Share as a white disc (ShareProductButton, kept for other screens)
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
  // Ruling 415: key spec chips (SpecChips)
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
  // Product page redesign (owner 11-12-2026)
  storeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    alignSelf: 'flex-start',
    minHeight: 28,
    marginTop: 12,
  },
  storeText: { flexShrink: 1, fontFamily: fontFamily.medium, fontSize: 14, color: t.ink700 },
  name: {
    marginTop: 2,
    fontFamily: fontFamily.semibold,
    fontSize: 19,
    lineHeight: 25,
    color: t.ink900,
  },
  modelLine: {
    marginTop: 4,
    fontFamily: fontFamily.regular,
    fontSize: 13,
    lineHeight: 18,
    color: t.ink600,
  },
  from: { marginTop: 2, fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
  ask: { fontFamily: fontFamily.semibold, fontSize: 20, color: t.ink900 },
  bought: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, marginTop: 4 },
  boughtText: { flexShrink: 1, fontFamily: fontFamily.regular, fontSize: 14, color: t.ink700 },
  keyWrap: {
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: t.line300,
  },
  keyGrid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 12 },
  keyCell: { width: '50%', paddingRight: 12 },
  keyK: { fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
  keyV: { marginTop: 1, fontFamily: fontFamily.medium, fontSize: 14, color: t.ink900 },
  allSpecs: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    alignSelf: 'flex-start',
    minHeight: 40,
    marginTop: 4,
  },
  allSpecsText: { fontFamily: fontFamily.medium, fontSize: 14, color: t.ink900 },
  offerActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 20, marginTop: 6 },
  offerAct: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 40 },
  offerActText: { fontFamily: fontFamily.medium, fontSize: 14, color: t.ink900 },
  wishError: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    fontFamily: fontFamily.medium,
    fontSize: 13,
    color: t.red700,
    backgroundColor: t.surface,
  },
  report: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 16 },
  reportText: {
    fontFamily: fontFamily.regular,
    fontSize: 13,
    color: t.ink700,
    textDecorationLine: 'underline',
  },
  spec: {
    flexDirection: 'row',
    gap: 12,
    minHeight: 40,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.line300,
  },
  specLast: { borderBottomWidth: 0 },
  taxable: {
    marginTop: 2,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 20,
    color: t.ink700,
    fontVariant: ['tabular-nums'],
  },
  brand: {
    marginTop: 14,
    fontFamily: fontFamily.semibold,
    fontSize: 12,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: t.ink700,
  },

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
  // Ruling 467: the wide product page's two columns (the gallery column sizes itself)
  twoCol: { flexDirection: 'row', alignItems: 'flex-start', gap: 24 },
  colGallery: { flexShrink: 0 },
  colFacts: { flex: 1, minWidth: 0 },
  note: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  block: {
    marginTop: 16,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: t.line200,
    gap: 4,
  },
  blockTitle: { marginBottom: 6, fontFamily: fontFamily.bold, fontSize: 18, color: t.ink900 },
  bhead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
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
  bcMoreText: { fontFamily: fontFamily.medium, fontSize: 13, lineHeight: 18, color: t.ink900 },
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
  // Ruling 424: label 40% wide, semibold grey; value 14px; rows at least 40 tall
  specKey: { width: '40%', fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink600 },
  specVal: { flex: 1, fontFamily: fontFamily.regular, fontSize: 14, color: t.ink900 },
});
