import { useContext, useState } from 'react';
import { Share, StyleSheet, Text, View } from 'react-native';
import { shareIcon } from '../ui/platform';
import { Pressable } from '../ui/Press';
import { EdgeScroll, Band } from '../ui/Bleed';
import {
  CATEGORY_NAMES,
  NO_PRICE_ROLE,
  OfferResponse,
  OffersResponse,
  ProductsResponse,
  benefitRows,
  brandTerms,
  customerOffers,
  offerPath,
  offersPath,
  productsPath,
  validText,
  type Offer,
  type OffersFilter,
  type OffersResponse as OffersData,
  type ProductsResponse as ProductsData,
  type Role,
  visitStoreLabel,
  offerGives,
  offerShare,
  type SlabTable,
  OFFER_LINE_TITLE,
  brandKit,
  offerLineKind,
  storeLook,
  type OfferLineKind,
  offerTitleShown,
} from '@mygronext/shared';
import { Icon, type IconName } from '../account/icons';
import { BrandLogo } from './BrandLogo';
import { CategoryTeam } from '../account/Team';
import { Chip, HelpCard, SectionHeader, Sheet } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { OrderingContext } from '../ordering/context';
import { fontFamily, r, t } from '../theme';
import { SHOP_ROOT, byBrand, countText, mayPrice, type ShopNav } from './model';
import { m_ } from './ShopScreens';
import {
  BackRow,
  CatalogueNotice,
  ExplainLink,
  Note,
  OfferChips,
  OfferTile,
  ProductGrid,
  TextLink,
  UpdatedLine,
} from './ui';
import { useUsageView } from '../usage';

/** Owner 28-11: each offer line's icon and colour by its kind. */
const KIND_TONE: Record<OfferLineKind, { icon: IconName; ink: string; soft: string }> = {
  card: { icon: 'percent', ink: '#B12704', soft: '#FDECEA' },
  upi: { icon: 'percent', ink: '#B12704', soft: '#FDECEA' },
  emi: { icon: 'receipt', ink: '#6D28D9', soft: '#F1EAFE' },
  finance: { icon: 'receipt', ink: '#6D28D9', soft: '#F1EAFE' },
  warranty: { icon: 'check', ink: '#0F766E', soft: '#E6F4F1' },
  buyback: { icon: 'repeat', ink: '#C45500', soft: '#FFF1E0' },
  referral: { icon: 'account', ink: '#BE185D', soft: '#FDEAF3' },
  software: { icon: 'box', ink: '#1D4ED8', soft: '#E8EFFF' },
  gift: { icon: 'box', ink: '#1D4ED8', soft: '#E8EFFF' },
  brand: { icon: 'sparkle', ink: '#8A6100', soft: '#FFF6D6' },
};
import { SkeletonListRows } from '../ui/Skeleton';
import { pressedFx } from '../ui/ds';

/**
 * The Offers list, hook-free (decision 124, Ruling 128): category chips (only categories that
 * have offers) and brand chips with counts, then the offers grouped by brand. With none: the
 * quiet line and "Browse Shop". Brand material as data; GroNext's own words are the labels.
 */
export function OffersView({
  d,
  f,
  onFilter,
  nav,
}: {
  d: OffersData['data'];
  f: OffersFilter;
  onFilter: (f: OffersFilter) => void;
  nav: Pick<ShopNav, 'open'>;
}) {
  const groups = byBrand(d.offers);
  return (
    <>
      {(d.categories.length > 1 || d.brands.length > 1) && (
        <Band style={m_.filters}>
          {d.categories.length > 1 && (
            <EdgeScroll
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={m_.chips}
            >
              <Chip label="All" on={!f.category} onPress={() => onFilter({ brand: f.brand })} />
              {d.categories.map((c) => (
                <Chip
                  key={c.code}
                  label={CATEGORY_NAMES[c.code]}
                  count={c.count}
                  on={f.category === c.code}
                  onPress={() => onFilter({ category: c.code })}
                />
              ))}
            </EdgeScroll>
          )}
          {d.brands.length > 1 && (
            <EdgeScroll
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={m_.chips}
            >
              <Chip
                label="All brands"
                on={!f.brand}
                onPress={() => onFilter({ category: f.category })}
              />
              {d.brands.map((b) => (
                <Chip
                  key={b.slug}
                  label={b.name}
                  count={b.count}
                  on={f.brand === b.slug}
                  onPress={() => onFilter({ ...f, brand: b.slug })}
                />
              ))}
            </EdgeScroll>
          )}
        </Band>
      )}
      {groups.length === 0 && !f.brand && (
        <Sheet>
          <Text style={o_.quiet}>No customer offers right now.</Text>
          <TextLink label="Browse Shop" onPress={() => nav.open(SHOP_ROOT)} />
        </Sheet>
      )}
      {groups.length === 0 && f.brand && (
        <Sheet>
          <Text style={o_.quiet}>No offers for this brand now.</Text>
          <TextLink
            label="See all customer offers"
            onPress={() => onFilter({ category: f.category })}
          />
        </Sheet>
      )}
      {groups.map((g) => (
        <Sheet key={g.slug} label={`${g.name} offers`}>
          <SectionHeader title={g.name} />
          <View style={o_.list}>
            {g.offers.map((o) => (
              <OfferTile key={o.id} o={o} onOpen={(id) => nav.open({ name: 'offer', id })} />
            ))}
          </View>
        </Sheet>
      ))}
    </>
  );
}

export function OffersScreen({ filter, nav }: { filter: OffersFilter; nav: ShopNav }) {
  const [f, setF] = useState<OffersFilter>(filter);
  const q = useAccountQuery(offersPath(f), OffersResponse);
  useUsageView('offer_list_view');
  const d = q.state === 'ok' ? q.data : undefined;
  return (
    <EdgeScroll style={m_.scroll} contentContainerStyle={m_.body}>
      <BackRow join label={nav.backLabel} onPress={nav.back} />
      <Band style={m_.head}>
        <Text style={m_.title} accessibilityRole="header">
          Customer offers
        </Text>
        {d && d.offers.length > 0 && (
          <Text style={m_.sub}>{countText(d.offers.length, 'offer', 'offers')}</Text>
        )}
      </Band>
      <CatalogueNotice q={q} loading={<SkeletonListRows rows={4} thumb={false} />} />
      {d && <OffersView d={d} f={f} onFilter={setF} nav={nav} />}
      {d && d.offers.length > 0 && (
        <View style={m_.pad}>
          <HelpCard lead="Questions on an offer?" />
        </View>
      )}
      <UpdatedLine asOf={q.asOf} what="Offers" />
    </EdgeScroll>
  );
}

/** Review P1 point 42: the phone's share sheet with the offer's words, dates and link. */
export async function shareOffer(o: Offer): Promise<void> {
  const s = offerShare(o);
  try {
    await Share.share({ title: s.title, message: s.text });
  } catch {
    // the sheet did not open: nothing was shared
  }
}

/**
 * Review P1 point 42: one bank group's bill slabs: a row per slab, a column per product set, the
 * cashback in the cell (the offer's own figures; never a price after cashback). Hook-free.
 */
export function SlabTableView({ t: tb }: { t: SlabTable }) {
  const one = tb.columns.length === 1;
  return (
    <View style={o_.slabs} accessibilityLabel={`${tb.title}: cashback by bill`}>
      <Text style={o_.slabsTitle}>{tb.title}</Text>
      {tb.banks && <Text style={o_.slabsSub}>{tb.banks}</Text>}
      {tb.cap && <Text style={o_.slabsSub}>{tb.cap}</Text>}
      {tb.till && <Text style={o_.slabsSub}>{tb.till}</Text>}
      <View style={[o_.slabRow, o_.slabHead]}>
        <Text style={[o_.slabBill, o_.slabHeadText]}>Bill of</Text>
        {tb.columns.map((c) => (
          <Text key={c} style={[o_.slabCell, o_.slabHeadText]}>
            {one ? `Cashback · ${c}` : c}
          </Text>
        ))}
      </View>
      {tb.rows.map((row) => (
        <View key={row.bill} style={o_.slabRow}>
          <Text style={[o_.slabBill, o_.slabBillText]}>{row.bill}</Text>
          {row.cells.map((c, i) => (
            <Text key={i} style={o_.slabCell}>
              {c}
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
}

/**
 * The offer, hook-free (decisions 120, 124): brand, approved title, headline, type and audience,
 * the dates, what each live line gives and to which products, the note for partners, the fixed
 * brand terms line, then the products it covers (prices per role). No claim or apply control.
 */
export function OfferView({
  o,
  products,
  role,
  nav,
  addable = false,
}: {
  o: Offer;
  products: ProductsData['data'] | undefined;
  role: Role;
  nav: Pick<ShopNav, 'open'>;
  /** Plan 13: one-unit adds on the products (while ordering is on). */
  addable?: boolean;
}) {
  const gives = offerGives(o);
  const look = storeLook(brandKit(o.brand.slug));
  return (
    <>
      <View style={o_.head}>
        {/* Ruling 418: the offer's brand opens its store. */}
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={visitStoreLabel(o.brand.name)}
          hitSlop={8}
          onPress={() => nav.open({ name: 'brand', slug: o.brand.slug, title: o.brand.name })}
        >
          {/* owner 28-11: the brand's colour band with its logo on a white chip */}
          <View style={[o_.band, { backgroundColor: look.band }]}>
            <View style={o_.logoChip}>
              {brandKit(o.brand.slug) ? (
                <BrandLogo slug={o.brand.slug} box={{ w: 96, h: 32 }} />
              ) : (
                <Text style={o_.brand}>{o.brand.name}</Text>
              )}
            </View>
            <Text style={[o_.storeLink, { color: look.bandInk }]}>Visit the store ›</Text>
          </View>
        </Pressable>
        <View style={o_.titleRow}>
          <Text style={[o_.title, o_.titleText]} accessibilityRole="header">
            {offerTitleShown(o.title, o.brand.name)}
          </Text>
          {/* review P1 point 42: share the offer (its words, dates and link) */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Share ${offerTitleShown(o.title, o.brand.name)}`}
            onPress={() => void shareOffer(o)}
            hitSlop={4}
            style={({ pressed }) => [o_.share, pressed && pressedFx]}
          >
            <Icon name={shareIcon()} size={22} color={t.ink900} />
          </Pressable>
        </View>
        <Text style={o_.headline}>{o.headline}</Text>
        <OfferChips o={o} />
        <Text style={o_.dates}>{validText(o.validFrom, o.validTo)}</Text>
        {customerOffers([o]).length > 0 && (
          <ExplainLink onPress={() => nav.open({ name: 'explain', offer: o.id })} />
        )}
      </View>
      <Sheet label="What the offer gives">
        <SectionHeader title="What the offer gives" />
        {/* review P1 point 42: the bill slabs as one table per bank group */}
        {gives.tables.map((tb, i) => (
          <SlabTableView key={i} t={tb} />
        ))}
        {gives.lines.map((l, i) => {
          const rows = benefitRows(l, o.brand.name);
          const kind = offerLineKind(l, rows.join(' '));
          const tone = KIND_TONE[kind];
          return (
            <View key={i} style={o_.line}>
              <View style={[o_.lineIc, { backgroundColor: tone.soft }]}>
                <Icon name={tone.icon} size={20} color={tone.ink} />
              </View>
              <View style={o_.lineBody}>
                <Text style={[o_.lineKind, { color: tone.ink }]}>{OFFER_LINE_TITLE[kind]}</Text>
                {rows.map((row, j) => (
                  <Text key={j} style={j === 0 ? o_.rowLead : o_.row}>
                    {row}
                  </Text>
                ))}
                {l.selectedOnly === true && <Text style={o_.selected}>For selected stores</Text>}
              </View>
            </View>
          );
        })}
        {o.note && (
          <View style={o_.note}>
            <Text style={o_.noteLabel}>Note for stores</Text>
            <Text style={o_.row}>{o.note}</Text>
          </View>
        )}
        <Text style={o_.terms}>{brandTerms(o.brand.name)}</Text>
      </Sheet>
      {products && products.items.length > 0 && (
        <Sheet label="Products in this offer">
          <SectionHeader
            title="Products in this offer"
            link={products.total > products.items.length ? `See all ${products.total}` : undefined}
            onLink={() => nav.open({ name: 'products', query: { offer: o.id } })}
          />
          {!mayPrice(role) && <Note>{NO_PRICE_ROLE}</Note>}
          <ProductGrid
            items={products.items}
            onOpen={(id) => nav.open({ name: 'product', id })}
            addable={addable}
          />
        </Sheet>
      )}
    </>
  );
}

export function OfferScreen({ id, role, nav }: { id: string; role: Role; nav: ShopNav }) {
  const q = useAccountQuery(offerPath(id), OfferResponse);
  useUsageView('offer_view', id);
  const qp = useAccountQuery(productsPath({ offer: id }), ProductsResponse);
  const o = q.state === 'ok' ? q.data : undefined;
  const ordering = useContext(OrderingContext);
  return (
    <EdgeScroll style={m_.scroll} contentContainerStyle={m_.body}>
      <BackRow join label={nav.backLabel} onPress={nav.back} />
      <CatalogueNotice q={q} notFound="This offer is not running now." />
      {o && (
        <OfferView
          o={o}
          products={qp.state === 'ok' ? qp.data : undefined}
          role={role}
          nav={nav}
          addable={ordering !== null}
        />
      )}
      {o && (
        <View style={m_.pad}>
          <CategoryTeam category={o.category} lead="Questions on this offer?" />
        </View>
      )}
      <UpdatedLine asOf={q.asOf} what="Offers" />
    </EdgeScroll>
  );
}

const o_ = StyleSheet.create({
  quiet: { marginBottom: 4, fontFamily: fontFamily.regular, fontSize: 15, color: t.ink700 },
  list: { gap: 10 },
  head: {
    gap: 6,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 16,
    backgroundColor: t.band,
    borderBottomWidth: 1,
    borderBottomColor: t.line300,
  },
  brand: {
    fontFamily: fontFamily.semibold,
    fontSize: 12,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: t.ink700,
  },
  title: { fontFamily: fontFamily.bold, fontSize: 20, lineHeight: 26, color: t.ink900 },
  // review P1 point 42: the title with Share beside it; the slab tables
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  titleText: { flex: 1 },
  share: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  slabs: {
    marginTop: 10,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.tile,
    overflow: 'hidden',
    backgroundColor: t.surface,
  },
  slabsTitle: {
    paddingHorizontal: 12,
    paddingTop: 10,
    fontFamily: fontFamily.bold,
    fontSize: 15,
    color: t.ink900,
  },
  slabsSub: {
    paddingHorizontal: 12,
    fontFamily: fontFamily.regular,
    fontSize: 13,
    color: t.ink700,
  },
  slabRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: t.line200,
  },
  slabHead: { marginTop: 8, backgroundColor: t.band },
  slabHeadText: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.ink700 },
  slabBill: { flex: 1.2, fontFamily: fontFamily.regular, fontSize: 14, color: t.ink900 },
  slabBillText: { fontFamily: fontFamily.semibold },
  slabCell: {
    flex: 1,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    color: t.ink900,
    fontVariant: ['tabular-nums'],
  },
  headline: { fontFamily: fontFamily.bold, fontSize: 24, lineHeight: 30, color: t.ink900 },
  dates: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink700 },
  line: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 10,
    padding: 14,
    borderWidth: 1,
    borderColor: t.line200,
    borderRadius: 12,
    backgroundColor: '#fff',
  },
  lineIc: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lineBody: { flex: 1, gap: 3 },
  lineKind: {
    fontFamily: fontFamily.bold,
    fontSize: 12,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  band: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: -16,
    marginTop: -16,
    marginBottom: 8,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  logoChip: {
    minHeight: 48,
    minWidth: 96,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  storeLink: { fontFamily: fontFamily.semibold, fontSize: 14 },
  rowLead: { fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 21, color: t.ink900 },
  row: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.ink700 },
  selected: { fontFamily: fontFamily.semibold, fontSize: 12, lineHeight: 18, color: t.ink700 },
  note: {
    marginTop: 12,
    padding: 12,
    gap: 4,
    borderRadius: r.tile,
    borderWidth: 1,
    borderColor: t.noteEdge,
    backgroundColor: t.noteBg,
  },
  noteLabel: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.amber800 },
  terms: { marginTop: 12, fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
});
