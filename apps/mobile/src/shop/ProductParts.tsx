import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  ABOUT_SHOWN,
  ProductsResponse,
  callDeskText,
  familyOptions,
  familyQuery,
  formatPhone,
  productsPath,
  rupees,
  topHighlights,
  type FamilyOption,
  type Product,
  type TeamCard,
} from '@mygronext/shared';
import { useTeam } from '../account/Team';
import { Icon } from '../account/icons';
import { useAccountQuery } from '../account/useAccountQuery';
import { fontFamily, t } from '../theme';

/**
 * The app's product page as amazon.in's (owner 27-11-2026), the same parts as the web's:
 * "Other models in this family", "Top highlights", the folded "About this item" and the buy
 * box's desk line. The views are hook-free (tests call them); the reads sit in thin wrappers.
 */

/** Amazon's option buttons: what sets each apart and its price (price roles) under it. */
export function FamilyView({
  options,
  onOpen,
}: {
  options: readonly FamilyOption[];
  onOpen: (id: string) => void;
}) {
  if (options.length < 2) return null;
  const current = options.find((o) => o.current);
  return (
    <View style={f.wrap} accessibilityLabel="Other models in this family">
      <Text style={f.title} accessibilityRole="header">
        Other models in this family{current ? ': ' : ''}
        {current && <Text style={f.titleOn}>{current.label}</Text>}
      </Text>
      <View style={f.list}>
        {options.map((o) => (
          <Pressable
            key={o.id}
            accessibilityRole={o.current ? undefined : 'link'}
            accessibilityState={o.current ? { selected: true } : undefined}
            accessibilityLabel={[o.label, o.price ? `${rupees(o.price)} incl. GST` : null]
              .filter(Boolean)
              .join(', ')}
            disabled={o.current}
            onPress={() => onOpen(o.id)}
            style={[f.opt, o.current && f.optOn]}
          >
            <Text style={f.label}>{o.label}</Text>
            {o.price !== null && <Text style={f.price}>{rupees(o.price)}</Text>}
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** The family read (the item group searched with the model's family), then the view. */
export function FamilyPicker({ p, onOpen }: { p: Product; onOpen: (id: string) => void }) {
  const q = familyQuery(p);
  const r = useAccountQuery(q ? productsPath({ group: p.group.slug, q }) : null, ProductsResponse);
  const options = r.state === 'ok' ? familyOptions(p, r.data?.items ?? []) : [];
  return <FamilyView options={options} onOpen={onOpen} />;
}

/** "Top highlights": ✓ lines from the real specs only; nothing with fewer than 2. */
export function Highlights({ p }: { p: Pick<Product, 'name' | 'specs'> }) {
  const lines = topHighlights(p);
  if (lines.length === 0) return null;
  return (
    <View style={f.wrap} accessibilityLabel="Top highlights">
      <Text style={f.sub} accessibilityRole="header">
        Top highlights
      </Text>
      {lines.map((x) => (
        <View key={x} style={f.hl}>
          <Icon name="check" size={16} color={t.green700} />
          <Text style={f.hlText}>{x}</Text>
        </View>
      ))}
    </View>
  );
}

/** "About this item": the name's own list, ABOUT_SHOWN points, then See more / See less. */
export function AboutView({
  points,
  open,
  onToggle,
}: {
  points: readonly string[];
  open: boolean;
  onToggle?: () => void;
}) {
  if (points.length === 0) return null;
  const more = points.length > ABOUT_SHOWN;
  const shown = more && !open ? points.slice(0, ABOUT_SHOWN) : points;
  return (
    <>
      <Text style={f.blockTitle} accessibilityRole="header">
        About this item
      </Text>
      {shown.map((x) => (
        <View key={x} style={f.point}>
          <View style={f.pointDot} />
          <Text style={f.pointText}>{x}</Text>
        </View>
      ))}
      {more && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={onToggle}
          hitSlop={8}
          style={f.more}
        >
          <View style={{ transform: [{ rotate: open ? '-90deg' : '90deg' }] }}>
            <Icon name="chevron" size={14} color={t.link} />
          </View>
          <Text style={f.moreText}>{open ? 'See less' : 'See more'}</Text>
        </Pressable>
      )}
    </>
  );
}

/** The buy box's "Call GroNext IT desk" line (the category's desk phone). */
export function DeskLineView({ card, category }: { card?: TeamCard; category: string }) {
  if (!card) return null;
  const text = callDeskText(category);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${text} ${formatPhone(card.line.phone)}`}
      onPress={() => void Linking.openURL(`tel:${card.line.phone}`)}
      hitSlop={6}
      style={f.call}
    >
      <Icon name="phone" size={16} color={t.link} />
      <Text style={f.callText}>
        {text} <Text style={f.callNo}>{formatPhone(card.line.phone)}</Text>
      </Text>
    </Pressable>
  );
}

export function DeskLine({ category }: { category: Product['category'] }) {
  const q = useTeam();
  const card =
    q.state === 'ok' && (category === 'IT' || category === 'CE' || category === 'SDA')
      ? q.data?.byCategory[category]
      : undefined;
  return <DeskLineView card={card} category={category} />;
}

const f = StyleSheet.create({
  wrap: { marginTop: 16, paddingTop: 14, borderTopWidth: 1, borderTopColor: t.line200 },
  title: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.ink700 },
  titleOn: { fontFamily: fontFamily.bold, color: t.ink900 },
  list: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  opt: {
    minWidth: 112,
    maxWidth: '100%',
    minHeight: 52,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 2,
    borderWidth: 1,
    borderColor: t.btnSecondaryEdge,
    borderRadius: 8,
    backgroundColor: t.surface,
  },
  optOn: { borderWidth: 2, borderColor: '#2162A1', backgroundColor: '#EDFDFF' },
  label: { fontFamily: fontFamily.semibold, fontSize: 13, lineHeight: 18, color: t.ink900 },
  price: {
    fontFamily: fontFamily.regular,
    fontSize: 13,
    lineHeight: 18,
    color: t.ink700,
    fontVariant: ['tabular-nums'],
  },
  sub: { marginBottom: 6, fontFamily: fontFamily.bold, fontSize: 16, color: t.ink900 },
  hl: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingVertical: 3 },
  hlText: {
    flex: 1,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 21,
    color: t.ink900,
  },
  blockTitle: { marginBottom: 6, fontFamily: fontFamily.bold, fontSize: 17, color: t.ink900 },
  point: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 3 },
  pointDot: { width: 5, height: 5, marginTop: 8, borderRadius: 3, backgroundColor: t.amber500 },
  pointText: {
    flex: 1,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 21,
    color: t.ink900,
  },
  more: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 36, marginTop: 2 },
  moreText: { fontFamily: fontFamily.regular, fontSize: 14, color: t.link },
  call: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, marginTop: 8 },
  callText: { flexShrink: 1, fontFamily: fontFamily.regular, fontSize: 13, color: t.link },
  callNo: { color: t.ink700, fontVariant: ['tabular-nums'] },
});
