import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  ABOUT_SHOWN,
  ProductsResponse,
  callDeskText,
  familyDims,
  familyQuery,
  formatPhone,
  productsPath,
  rupees,
  shownFamilyValues,
  topHighlights,
  type FamilyDim,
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

/** One row, Amazon's Size / Style: "Memory: 8 GB" over its buttons (the web's same design). */
function FamilyRow({
  dim,
  price,
  all,
  onToggle,
  onOpen,
}: {
  dim: FamilyDim;
  price: boolean;
  all: boolean;
  onToggle: () => void;
  onOpen: (id: string) => void;
}) {
  const shown = shownFamilyValues(dim, all);
  const more = dim.values.length - shown.length;
  return (
    <View style={f.row}>
      <Text style={f.title} accessibilityRole="header">
        {dim.label}: <Text style={f.titleOn}>{dim.current}</Text>
      </Text>
      <View style={f.list}>
        {shown.map((v) => (
          <Pressable
            key={v.value}
            accessibilityRole={v.current ? undefined : 'link'}
            accessibilityState={v.current ? { selected: true } : undefined}
            accessibilityLabel={[
              `${dim.label} ${v.value}`,
              price && v.price ? `${rupees(v.price)} incl. GST` : null,
              v.exact || v.current ? null : 'also changes another option',
            ]
              .filter(Boolean)
              .join(', ')}
            disabled={v.current}
            onPress={() => onOpen(v.id)}
            style={[f.opt, !v.exact && !v.current && f.optDim, v.current && f.optOn]}
          >
            <Text style={[f.val, v.current && f.valOn, !v.exact && !v.current && f.valDim]}>
              {v.value}
            </Text>
            {price && v.price !== null && <Text style={f.price}>{rupees(v.price)}</Text>}
          </Pressable>
        ))}
        {dim.values.length > shown.length || all ? (
          <Pressable accessibilityRole="button" onPress={onToggle} style={[f.opt, f.optMore]}>
            <Text style={f.moreChip}>{all ? 'Show fewer' : `+${more} more`}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export function FamilyView({
  dims,
  onOpen,
  openRows = [],
  onToggleRow,
}: {
  dims: readonly FamilyDim[];
  onOpen: (id: string) => void;
  /** The rows (by key) showing all their buttons (the picker holds the state). */
  openRows?: readonly string[];
  onToggleRow?: (key: string) => void;
}) {
  if (dims.length === 0) return null;
  return (
    <View style={f.wrap} accessibilityLabel="Other models in this family">
      {dims.map((d) => (
        <FamilyRow
          key={d.key}
          dim={d}
          price={dims.length === 1}
          all={openRows.includes(d.key)}
          onToggle={() => onToggleRow?.(d.key)}
          onOpen={onOpen}
        />
      ))}
    </View>
  );
}

/** The family read (the item group searched with the model's family), then the view. */
export function FamilyPicker({ p, onOpen }: { p: Product; onOpen: (id: string) => void }) {
  const q = familyQuery(p);
  const r = useAccountQuery(q ? productsPath({ group: p.group.slug, q }) : null, ProductsResponse);
  const dims = r.state === 'ok' ? familyDims(p, r.data?.items ?? []) : [];
  const [openRows, setOpenRows] = useState<string[]>([]);
  return (
    <FamilyView
      dims={dims}
      onOpen={onOpen}
      openRows={openRows}
      onToggleRow={(k) =>
        setOpenRows((rows) => (rows.includes(k) ? rows.filter((x) => x !== k) : [...rows, k]))
      }
    />
  );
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
  wrap: { marginTop: 16, paddingTop: 14, gap: 14, borderTopWidth: 1, borderTopColor: t.line200 },
  row: { gap: 8 },
  title: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.ink600 },
  titleOn: { fontFamily: fontFamily.bold, color: t.ink900 },
  list: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  opt: {
    minWidth: 56,
    minHeight: 44,
    paddingHorizontal: 14,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: t.btnSecondaryEdge,
    borderRadius: 8,
    backgroundColor: t.surface,
  },
  optOn: { borderWidth: 2, borderColor: t.ink900, backgroundColor: t.band },
  optDim: { borderStyle: 'dashed' },
  optMore: { borderStyle: 'dashed' },
  val: { fontFamily: fontFamily.semibold, fontSize: 14, lineHeight: 20, color: t.ink900 },
  valOn: { fontFamily: fontFamily.bold },
  valDim: { fontFamily: fontFamily.regular, color: t.ink600 },
  moreChip: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.link },
  price: {
    fontFamily: fontFamily.regular,
    fontSize: 12,
    lineHeight: 16,
    color: t.ink600,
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
