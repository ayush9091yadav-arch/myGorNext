import { useContext, useState, type ReactNode } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import {
  CATEGORY_NAMES,
  NO_PRICE_ROLE,
  ProductResponse,
  addOnLabel,
  formatDmy,
  productPath,
  type Product,
  type Role,
} from '@mygronext/shared';
import { CategoryTeam } from '../account/Team';
import { OrderingContext } from '../ordering/context';
import { AddToCart } from '../ordering/ui';
import { Sheet } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { fontFamily, t } from '../theme';
import { mayPrice, type ShopNav } from './model';
import { m_ } from './ShopScreens';
import {
  BackRow,
  CATEGORY_GLYPH,
  CatalogueNotice,
  Note,
  OfferRow,
  Photo,
  UpdatedLine,
  priceView,
} from './ui';

/** Photos: swipe with dots (one photo: no dots). */
function Gallery({ p }: { p: Product }) {
  const { width } = useWindowDimensions();
  const w = Math.max(200, width - 32);
  const ids = p.photos.length > 0 ? p.photos.map((x) => x.id) : p.photo ? [p.photo.id] : [];
  const [at, setAt] = useState(0);
  const glyph = CATEGORY_GLYPH[p.category];
  if (ids.length <= 1)
    return (
      <View style={{ width: w }}>
        <Photo id={ids[0]} size="full" glyph={glyph} label={p.name} />
      </View>
    );
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) =>
    setAt(Math.round(e.nativeEvent.contentOffset.x / w));
  return (
    <View>
      <ScrollView
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onScroll}
        accessibilityLabel="Photos"
      >
        {ids.map((id) => (
          <View key={id} style={{ width: w }}>
            <Photo id={id} size="full" glyph={glyph} label={p.name} />
          </View>
        ))}
      </ScrollView>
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
        <Text style={p_.fig}>
          {v.fig} <Text style={p_.gst}>incl. GST</Text>
        </Text>
        <Text style={p_.note}>Indicative · invoice price is final</Text>
        {p.price?.from && <Text style={p_.from}>Price from {formatDmy(p.price.from)}</Text>}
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

/** The live brand offers on this product (decision 124); nothing when there are none. */
export function ProductOffers({ p, onOffer }: { p: Product; onOffer: (id: string) => void }) {
  if (p.offers.length === 0) return null;
  return (
    <View style={p_.block}>
      <Text style={p_.blockTitle} accessibilityRole="header">
        Brand offers on this product
      </Text>
      {p.offers.map((o) => (
        <OfferRow key={o.id} o={o} onOpen={onOffer} />
      ))}
    </View>
  );
}

/** The product's facts, hook-free: brand, name, chips, price, bundle, offers, specifications. */
export function ProductView({
  p,
  role,
  onOffer,
  gallery,
  add,
}: {
  p: Product;
  role: Role;
  onOffer: (id: string) => void;
  gallery?: ReactNode;
  /** Plan 13: the add block, shown under a price only (the screen passes it while ordering is on). */
  add?: ReactNode;
}) {
  const specs: [string, string | null][] = [
    ['Brand', p.brand],
    ['Category', CATEGORY_NAMES[p.category]],
    ['Product type', p.group.name],
    ['Model', p.model],
    ['Part number', p.partNo],
    ['Warranty', p.warranty],
  ];
  return (
    <>
      <Sheet label="Product">
        {gallery}
        <Text style={p_.brand}>{p.brand}</Text>
        <Text style={p_.name} accessibilityRole="header">
          {p.name}
        </Text>
        {(p.model || p.partNo || p.isNew) && (
          <View style={p_.chips}>
            {p.isNew && <Text style={p_.new}>New</Text>}
            {p.model && (
              <Text style={p_.chip}>
                <Text style={p_.chipKey}>Model </Text>
                {p.model}
              </Text>
            )}
            {p.partNo && (
              <Text style={p_.chip}>
                <Text style={p_.chipKey}>Part </Text>
                {p.partNo}
              </Text>
            )}
          </View>
        )}
        <PriceBlock p={p} priced={mayPrice(role)} />
        {add !== undefined && priceView(p)?.kind === 'price' && add}
        <BundleBlock p={p} />
        <ProductOffers p={p} onOffer={onOffer} />
      </Sheet>
      <Sheet label="Specifications">
        <Text style={p_.blockTitle} accessibilityRole="header">
          Specifications
        </Text>
        {specs
          .filter((x): x is [string, string] => x[1] !== null && x[1] !== '')
          .map(([k, v]) => (
            <View key={k} style={p_.spec}>
              <Text style={p_.specKey}>{k}</Text>
              <Text style={p_.specVal}>{v}</Text>
            </View>
          ))}
      </Sheet>
    </>
  );
}

/** `product`: gallery, the product's facts, help (as the web's `#product/<id>`). */
export function ProductScreen({ id, role, nav }: { id: string; role: Role; nav: ShopNav }) {
  const q = useAccountQuery(productPath(id), ProductResponse);
  const p = q.state === 'ok' ? q.data : undefined;
  const ordering = useContext(OrderingContext);
  return (
    <ScrollView style={m_.scroll} contentContainerStyle={m_.body}>
      <BackRow label={nav.backLabel} onPress={nav.back} />
      <CatalogueNotice q={q} />
      {p && (
        <ProductView
          p={p}
          role={role}
          onOffer={(o) => nav.open({ name: 'offer', id: o })}
          gallery={<Gallery p={p} />}
          add={ordering && p.orderable ? <AddToCart productId={p.id} /> : undefined}
        />
      )}
      {p && (
        <View style={m_.pad}>
          <CategoryTeam category={p.category} lead="Need details?" />
        </View>
      )}
      <UpdatedLine asOf={q.asOf} what="Catalogue" />
    </ScrollView>
  );
}

const p_ = StyleSheet.create({
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6, paddingTop: 10 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: t.line300 },
  dotOn: { backgroundColor: t.ink900 },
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
  new: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
    overflow: 'hidden',
    backgroundColor: t.gold400,
    fontFamily: fontFamily.semibold,
    fontSize: 12,
    color: t.ink900,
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
  gst: { fontFamily: fontFamily.regular, fontSize: 14, color: t.ink600 },
  note: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  from: { fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
  ask: { fontFamily: fontFamily.semibold, fontSize: 17, color: t.ink700 },
  block: {
    marginTop: 16,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: t.line200,
    gap: 4,
  },
  blockTitle: { marginBottom: 6, fontFamily: fontFamily.bold, fontSize: 17, color: t.ink900 },
  item: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 22, color: t.ink900 },
  spec: {
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  specKey: { width: 112, fontFamily: fontFamily.regular, fontSize: 14, color: t.ink600 },
  specVal: { flex: 1, fontFamily: fontFamily.medium, fontSize: 14, color: t.ink900 },
});
