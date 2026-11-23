import { createContext, useContext, useState, type ReactNode } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  AUDIENCE_LABEL,
  OFFER_TYPE_LABEL,
  WITHHELD_TEXT,
  formatDmy,
  rupees,
  withText,
  type CategoryCode,
  type OfferCard,
  type ProductCard,
  type ProductPrice,
  type PriceWithheld,
} from '@mygronext/shared';
import { apiUrl } from '../api/client';
import { QuickAdd } from '../ordering/ui';
import { Icon, type IconName } from '../account/icons';
import { istParts } from '../account/ui';
import type { AccountQuery } from '../account/useAccountQuery';
import { fontFamily, r, t, TARGET } from '../theme';
import type { Group } from './model';

/**
 * The Shop's building blocks (plan 8), the app's version of the web's catalogue cards: the same
 * words and rules, laid out for a phone with the account screens' tokens. No stock and no "coming
 * soon": an empty block renders nothing. Ordering's controls come from ../ordering only.
 */

/** A neutral glyph per category, for a product or group without a photo. */
export const CATEGORY_GLYPH: Readonly<Record<CategoryCode, IconName>> = {
  IT: 'laptop',
  CE: 'tv',
  SDA: 'appliance',
  OTHER: 'box',
};

/**
 * The image request's headers for catalogue photos (Ruling 133): the bearer, read once by the
 * signed-in tree. Photos are served to signed-in users only (decision 110).
 */
export const PhotoAuth = createContext<Record<string, string> | null>(null);

/** A product photo on a square tile; no photo, or one that fails, shows the glyph. */
export function Photo({
  id,
  size = 'thumb',
  glyph = 'box',
  label,
}: {
  id: string | null | undefined;
  size?: 'thumb' | 'full';
  glyph?: IconName;
  label?: string;
}) {
  const headers = useContext(PhotoAuth);
  const [failed, setFailed] = useState<string | null>(null);
  const show = id && headers && failed !== id;
  return (
    <View style={u.photo}>
      {show ? (
        <Image
          source={{
            uri: apiUrl(`/catalogue/photos/${encodeURIComponent(id)}?size=${size}`),
            headers,
          }}
          onError={() => setFailed(id)}
          style={u.img}
          resizeMode="contain"
          accessible={!!label}
          accessibilityLabel={label}
        />
      ) : (
        <Icon name={glyph} size={size === 'full' ? 64 : 40} color={t.ink500} />
      )}
    </View>
  );
}

export type PriceView =
  { kind: 'price'; fig: string } | { kind: 'ask' } | { kind: 'held'; text: string } | null;

/**
 * Decision 102 / Ruling 114: a GST-inclusive figure, "Price on request" for NLC 0, or why a
 * price role sees none. Roles without prices get no price field at all, so nothing shows.
 */
export function priceView(p: { price?: ProductPrice; priceWithheld?: PriceWithheld }): PriceView {
  if (p.price)
    return p.price.amountInclGst === null
      ? { kind: 'ask' }
      : { kind: 'price', fig: rupees(p.price.amountInclGst) };
  if (p.priceWithheld) return { kind: 'held', text: WITHHELD_TEXT[p.priceWithheld] };
  return null;
}

/** The price line on a card. */
export function CardPrice({ p }: { p: { price?: ProductPrice; priceWithheld?: PriceWithheld } }) {
  const v = priceView(p);
  if (!v) return null;
  if (v.kind === 'ask') return <Text style={u.ask}>Price on request</Text>;
  if (v.kind === 'held') return <Text style={u.held}>{v.text}</Text>;
  return (
    <Text style={u.price}>
      {v.fig} <Text style={u.gst}>incl. GST</Text>
    </Text>
  );
}

/**
 * Study 1.7: a product card. Photo on a tile with "New" / "Bundle" tags, a 2-line name, the
 * model, the bundle's add-ons, the price for price roles and a "Brand offer" line (decision 124).
 */
export function ProductTile({
  p,
  onOpen,
  width,
}: {
  p: ProductCard;
  onOpen: (id: string) => void;
  width?: number;
}) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={p.name}
      onPress={() => onOpen(p.id)}
      style={[u.card, width === -1 ? u.cardFull : width !== undefined ? { width } : u.cardHalf]}
    >
      <View>
        <Photo id={p.photo?.id} />
        {(p.isNew || p.bundle) && (
          <View style={u.tags}>
            {p.isNew && <Text style={u.tagNew}>New</Text>}
            {p.bundle && <Text style={u.tagBundle}>Bundle</Text>}
          </View>
        )}
        {p.offerCount > 0 && (
          // Ruling 343: the offer badge on the photo, as a deal badge on a marketplace card.
          <Text style={u.tagOffer}>{offerBadge(p.offerCount)}</Text>
        )}
      </View>
      <Text style={u.name} numberOfLines={2}>
        {p.name}
      </Text>
      {p.model && (
        <Text style={u.sub} numberOfLines={1}>
          {p.model}
        </Text>
      )}
      {p.bundle && (
        <Text style={u.with} numberOfLines={2}>
          {withText(p.bundle)}
        </Text>
      )}
      <CardPrice p={p} />
    </Pressable>
  );
}

/** Two columns of cards (lists). */
export function ProductGrid({
  items,
  onOpen,
  addable = false,
}: {
  items: readonly ProductCard[];
  onOpen: (id: string) => void;
  /** Plan 13: a one-unit add under each card with a price (only while ordering is on). */
  addable?: boolean;
}) {
  return (
    <View style={u.grid} accessibilityLabel="Products">
      {items.map((p) =>
        addable && priceView(p)?.kind === 'price' ? (
          <View key={p.id} style={u.cardHalf}>
            <ProductTile p={p} onOpen={onOpen} width={-1} />
            <QuickAdd productId={p.id} name={p.name} />
          </View>
        ) : (
          <ProductTile key={p.id} p={p} onOpen={onOpen} />
        ),
      )}
    </View>
  );
}

/** A rail of cards, 2-up with the next one peeking (study 1.10). */
export function ProductRail({
  items,
  onOpen,
}: {
  items: readonly ProductCard[];
  onOpen: (id: string) => void;
}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={u.rail}>
      {items.map((p) => (
        <ProductTile key={p.id} p={p} onOpen={onOpen} width={156} />
      ))}
    </ScrollView>
  );
}

/** Type and audience chips: "Card cashback", "For your customers". */
export function OfferChips({ o }: { o: Pick<OfferCard, 'type' | 'audience'> }) {
  return (
    <View style={u.ochips}>
      <Text style={u.ochip}>{OFFER_TYPE_LABEL[o.type]}</Text>
      <Text style={[u.ochip, o.audience === 'partners' && u.ochipP]}>
        {AUDIENCE_LABEL[o.audience]}
      </Text>
    </View>
  );
}

/** The offer card (decision 120): brand, headline, title, chips, end date. Never a button. */
export function OfferTile({
  o,
  onOpen,
  width,
}: {
  o: OfferCard;
  onOpen: (id: string) => void;
  width?: number;
}) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${o.brand.name}: ${o.headline}. ${o.title}`}
      onPress={() => onOpen(o.id)}
      style={[u.oc, width !== undefined ? { width } : null]}
    >
      <Text style={u.ocBrand}>{o.brand.name}</Text>
      <Text style={u.ocHead} numberOfLines={2}>
        {o.headline}
      </Text>
      <Text style={u.ocTitle} numberOfLines={2}>
        {o.title}
      </Text>
      <OfferChips o={o} />
      <Text style={u.sub}>Valid to {formatDmy(o.validTo)}</Text>
    </Pressable>
  );
}

/** "Brand offer" / "2 brand offers": the badge on a product card. */
export const offerBadge = (n: number): string => (n === 1 ? 'Brand offer' : `${n} brand offers`);

/** "Ends today", "Ends tomorrow", else "Valid till dd-mm-yyyy" (IST days). */
export function validTill(validTo: string, today: string): string {
  if (validTo === today) return 'Ends today';
  const next = new Date(`${today}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  if (validTo === next.toISOString().slice(0, 10)) return 'Ends tomorrow';
  return `Valid till ${formatDmy(validTo)}`;
}

/**
 * Ruling 343: Home's brand offer card, the lead rail. Dark card, the brand's name as text (no
 * logo, decision 105), the headline in yellow, the offer's title, type and audience, and when
 * it ends. The whole card opens the offer.
 */
export function OfferBanner({
  o,
  today,
  onOpen,
  width = 284,
}: {
  o: OfferCard;
  today: string;
  onOpen: (id: string) => void;
  width?: number;
}) {
  const ends = validTill(o.validTo, today);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${o.brand.name}: ${o.headline}. ${o.title}. ${ends}`}
      onPress={() => onOpen(o.id)}
      style={[u.ob, { width }]}
    >
      <View style={u.obTop}>
        <Text style={u.obBrand} numberOfLines={1}>
          {o.brand.name}
        </Text>
        <Text style={u.obType}>{OFFER_TYPE_LABEL[o.type]}</Text>
      </View>
      <Text style={u.obHead} numberOfLines={2}>
        {o.headline}
      </Text>
      <Text style={u.obTitle} numberOfLines={2}>
        {o.title}
      </Text>
      <Text style={u.obAud}>{AUDIENCE_LABEL[o.audience]}</Text>
      <View style={u.obFoot}>
        <Text style={[u.obEnds, ends.startsWith('Ends') && u.obEndsSoon]}>{ends}</Text>
        <View style={u.obGo}>
          <Text style={u.obGoText}>View offer</Text>
          <Icon name="chevron" size={14} color={t.gold400} />
        </View>
      </View>
    </Pressable>
  );
}

/** A compact offer row (the product page). */
export function OfferRow({ o, onOpen }: { o: OfferCard; onOpen: (id: string) => void }) {
  return (
    <Pressable accessibilityRole="link" onPress={() => onOpen(o.id)} style={u.orow}>
      <View style={u.orowMain}>
        <Text style={u.orowHead}>
          {o.headline} <Text style={u.orowBrand}>{o.brand.name}</Text>
        </Text>
        <Text style={u.orowTitle} numberOfLines={2}>
          {o.title}
        </Text>
        <Text style={u.sub}>
          {OFFER_TYPE_LABEL[o.type]} · {AUDIENCE_LABEL[o.audience]} · Valid to{' '}
          {formatDmy(o.validTo)}
        </Text>
      </View>
      <Icon name="chevron" size={18} color={t.ink600} />
    </Pressable>
  );
}

const itemsText = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`;

/** Item groups as photo tiles, 3 across (study 1.6 on Home, 1.18 in Shop). */
export function GroupTiles({
  groups,
  onOpen,
}: {
  groups: readonly Group[];
  onOpen: (g: Group) => void;
}) {
  return (
    <View style={u.tiles}>
      {groups.map((g) => (
        <Pressable
          key={`${g.category}-${g.slug}`}
          accessibilityRole="link"
          accessibilityLabel={`${g.name}, ${itemsText(g.count)}`}
          onPress={() => onOpen(g)}
          style={u.tile}
        >
          <Photo id={g.photo?.id} glyph={CATEGORY_GLYPH[g.category]} />
          <Text style={u.tileName} numberOfLines={2}>
            {g.name}
          </Text>
          <Text style={u.sub}>{itemsText(g.count)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** Study 1.1: the search field at the top of Home and Shop; products only (Ruling 132). */
export function SearchField({
  value,
  onChange,
  onSubmit,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
}) {
  return (
    <View style={u.searchBand}>
      <View style={u.search}>
        <Icon name="search" size={20} color={t.ink700} />
        <TextInput
          value={value}
          onChangeText={onChange}
          onSubmitEditing={onSubmit}
          placeholder="Search products, brands, model numbers"
          placeholderTextColor={t.ink600}
          returnKeyType="search"
          autoCorrect={false}
          autoCapitalize="none"
          maxLength={120}
          accessibilityLabel="Search products"
          style={u.searchInput}
        />
      </View>
    </View>
  );
}

/** "‹ Laptops": the way back on a Shop screen (Android Back does the same). */
export function BackRow({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Back to ${label}`}
      onPress={onPress}
      style={u.back}
    >
      <Icon name="back" size={18} color={t.amber800} />
      <Text style={u.backText} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Loading, not set up, not found or failed: the calm line in place of a Shop screen. */
export function CatalogueNotice({
  q,
  notFound = 'This product is not in the catalogue.',
}: {
  q: AccountQuery<unknown>;
  notFound?: string;
}) {
  switch (q.state) {
    case 'ok':
    case 'off':
      return null;
    case 'loading':
      return <Text style={u.notice}>Loading the catalogue…</Text>;
    case 'not_synced':
    case 'stale':
      return <Text style={u.notice}>The catalogue is being set up.</Text>;
    case 'not_found':
      return <Text style={u.notice}>{notFound}</Text>;
    case 'error':
      return (
        <View style={u.noticeBox}>
          <Text style={[u.notice, u.bad]}>The catalogue could not be loaded.</Text>
          <Pressable accessibilityRole="button" onPress={q.retry} style={u.retry}>
            <Text style={u.link}>Try again</Text>
          </Pressable>
        </View>
      );
  }
}

const HOUR_MS = 60 * 60_000;

/** Decisions 110 and 123: one quiet "updated" line once the data is over an hour old. */
export function UpdatedLine({ asOf, what }: { asOf?: string; what: 'Catalogue' | 'Offers' }) {
  if (!asOf || Date.now() - new Date(asOf).getTime() <= HOUR_MS) return null;
  const { date, time } = istParts(asOf);
  return (
    <Text style={u.asof}>
      {what} updated {date}, {time}
    </Text>
  );
}

/** A quiet note line (no-price roles, a refused price order). */
export function Note({ children }: { children: ReactNode }) {
  return <Text style={u.note}>{children}</Text>;
}

/** A plain link in amber ink. */
export function TextLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="link" onPress={onPress} style={u.linkBox} hitSlop={6}>
      <Text style={u.link}>{label}</Text>
      <Icon name="chevron" size={16} color={t.amber800} />
    </Pressable>
  );
}

export const u = StyleSheet.create({
  photo: {
    aspectRatio: 1,
    borderRadius: r.tile,
    backgroundColor: t.tile,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  img: { width: '88%', height: '88%' },
  card: { gap: 3, paddingBottom: 6 },
  cardHalf: { width: '48.5%' },
  cardFull: { width: '100%' },
  tags: { position: 'absolute', top: 8, left: 8, flexDirection: 'row', gap: 4 },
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
    color: '#FFFFFF',
  },
  name: {
    marginTop: 6,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 19,
    color: t.ink900,
  },
  sub: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 16, color: t.ink600 },
  with: { fontFamily: fontFamily.medium, fontSize: 12, lineHeight: 16, color: t.ink700 },
  price: {
    marginTop: 2,
    fontFamily: fontFamily.bold,
    fontSize: 16,
    color: t.ink900,
    fontVariant: ['tabular-nums'],
  },
  gst: { fontFamily: fontFamily.regular, fontSize: 11, color: t.ink600 },
  ask: { marginTop: 2, fontFamily: fontFamily.semibold, fontSize: 13, color: t.ink700 },
  held: { marginTop: 2, fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
  tagOffer: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: r.badge,
    overflow: 'hidden',
    backgroundColor: t.amber500,
    fontFamily: fontFamily.bold,
    fontSize: 11,
    color: t.ink900,
  },
  ob: {
    gap: 8,
    padding: 16,
    minHeight: 188,
    borderRadius: r.card,
    backgroundColor: t.ink900,
  },
  obTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  obBrand: {
    flexShrink: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: r.badge,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    fontFamily: fontFamily.bold,
    fontSize: 12,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    color: t.ink900,
  },
  obType: { fontFamily: fontFamily.medium, fontSize: 12, color: '#BDBDBD' },
  obHead: { fontFamily: fontFamily.bold, fontSize: 22, lineHeight: 27, color: t.gold400 },
  obTitle: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 19, color: '#F2F2F2' },
  obFoot: {
    marginTop: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  obEnds: { fontFamily: fontFamily.medium, fontSize: 12, color: '#BDBDBD' },
  obEndsSoon: { fontFamily: fontFamily.bold, color: t.amber500 },
  obGo: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  obGoText: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.gold400 },
  obAud: { fontFamily: fontFamily.regular, fontSize: 11, color: '#9E9E9E' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 14 },
  rail: { gap: 10, paddingRight: 16 },
  ochips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  ochip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: r.badge,
    overflow: 'hidden',
    backgroundColor: t.tile,
    fontFamily: fontFamily.medium,
    fontSize: 11,
    color: t.ink700,
  },
  ochipP: { backgroundColor: t.amber100, color: t.amber800 },
  oc: {
    gap: 6,
    padding: 14,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.card,
    backgroundColor: t.band,
  },
  ocBrand: {
    fontFamily: fontFamily.semibold,
    fontSize: 11,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: t.ink700,
  },
  ocHead: { fontFamily: fontFamily.bold, fontSize: 20, lineHeight: 25, color: t.ink900 },
  ocTitle: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 19, color: t.ink700 },
  orow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
    minHeight: TARGET,
  },
  orowMain: { flex: 1, gap: 2 },
  orowHead: { fontFamily: fontFamily.bold, fontSize: 15, color: t.ink900 },
  orowBrand: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  orowTitle: { fontFamily: fontFamily.regular, fontSize: 14, color: t.ink700 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { width: '31.5%', gap: 2 },
  tileName: {
    marginTop: 6,
    fontFamily: fontFamily.regular,
    fontSize: 13,
    lineHeight: 17,
    color: t.ink900,
  },
  searchBand: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: t.band,
    borderBottomWidth: 1,
    borderBottomColor: t.line300,
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: TARGET,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.search,
    backgroundColor: t.surface,
  },
  searchInput: {
    flex: 1,
    minHeight: TARGET,
    fontFamily: fontFamily.regular,
    fontSize: 16,
    color: t.ink900,
  },
  back: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minHeight: TARGET,
    paddingHorizontal: 12,
    backgroundColor: t.surface,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  backText: { flexShrink: 1, fontFamily: fontFamily.semibold, fontSize: 14, color: t.amber800 },
  notice: {
    padding: 16,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    color: t.ink700,
    backgroundColor: t.surface,
  },
  noticeBox: { backgroundColor: t.surface, paddingBottom: 8 },
  bad: { color: t.red700 },
  retry: { minHeight: TARGET, justifyContent: 'center', paddingHorizontal: 16 },
  link: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.amber800 },
  linkBox: { flexDirection: 'row', alignItems: 'center', minHeight: TARGET },
  asof: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontFamily: fontFamily.regular,
    fontSize: 12,
    color: t.ink600,
  },
  note: {
    marginBottom: 10,
    fontFamily: fontFamily.regular,
    fontSize: 13,
    lineHeight: 18,
    color: t.ink600,
  },
});
