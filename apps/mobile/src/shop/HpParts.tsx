import { Turn } from '../ui/Turn';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { HP_SPEC_ROWS_SHOWN, type ProductHp } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { Sheet, SectionHeader } from '../account/ui';
import { fontFamily, t } from '../theme';
import { ProductRail } from './ui';
import { pressedFx } from '../ui/ds';

/**
 * HP product content on the product page (owner 07-12-2026), the same blocks as the web's: HP's
 * overview and key selling points, its grouped specifications (folded after HP_SPEC_ROWS_SHOWN
 * rows), its documents (links open outside the app) and "Goes well with" (our own cards). Shown
 * beside our own price, stock, warranty and name, never instead of them. Each renders nothing
 * when HP sent nothing for it.
 */

export function HpAbout({ hp }: { hp: ProductHp | undefined }) {
  if (!hp) return null;
  if (hp.overview === undefined && hp.ksps.length === 0 && hp.inTheBox === undefined) return null;
  return (
    <Sheet label="About this item">
      <Text style={h.title} accessibilityRole="header">
        About this item
      </Text>
      {hp.overview !== undefined && <Text style={h.body}>{hp.overview}</Text>}
      {hp.ksps.map((k) => (
        <View key={k.headline} style={h.point}>
          <View style={h.dot} />
          <Text style={h.pointText}>
            <Text style={h.bold}>{k.headline}</Text>
            {k.description !== undefined && k.description !== '' ? ` ${k.description}` : ''}
          </Text>
        </View>
      ))}
      {hp.inTheBox !== undefined && (
        <Text style={h.body}>
          <Text style={h.bold}>In the box: </Text>
          {hp.inTheBox}
        </Text>
      )}
    </Sheet>
  );
}

/** Hook-free (the screen holds `open`), as the About block is. */
export function HpSpecs({
  hp,
  open: all = false,
  onToggle,
}: {
  hp: ProductHp | undefined;
  open?: boolean;
  onToggle?: () => void;
}) {
  if (!hp) return null;
  const rows = [
    ...hp.keySpecs.map((k) => ({ group: 'Key specifications', name: k.name, value: k.value })),
    ...hp.specGroups.flatMap((g) => g.items.map((i) => ({ group: g.group, ...i }))),
  ];
  if (rows.length === 0) return null;
  const more = rows.length > HP_SPEC_ROWS_SHOWN;
  const shown = more && !all ? rows.slice(0, HP_SPEC_ROWS_SHOWN) : rows;
  const groups = [...new Set(shown.map((r) => r.group))];
  return (
    <Sheet label="Technical details">
      <Text style={h.title} accessibilityRole="header">
        Technical details
      </Text>
      {groups.map((g) => (
        <View key={g}>
          <Text style={h.group}>{g}</Text>
          {shown
            .filter((r) => r.group === g)
            .map((r, i) => (
              <View key={`${r.name}-${i}`} style={[h.spec, i % 2 === 0 && h.specOdd]}>
                <Text style={h.specKey}>{r.name}</Text>
                <Text style={h.specVal}>{r.value}</Text>
              </View>
            ))}
        </View>
      ))}
      {more && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: all }}
          onPress={onToggle}
          hitSlop={8}
          style={({ pressed }) => [h.more, pressed && pressedFx]}
        >
          <Turn open={all} closed="90deg" opened="-90deg">
            <Icon name="chevron" size={14} color={t.link} />
          </Turn>
          <Text style={h.moreText}>{all ? 'Show fewer' : `Show all ${rows.length} details`}</Text>
        </Pressable>
      )}
    </Sheet>
  );
}

export function HpDocuments({ hp }: { hp: ProductHp | undefined }) {
  if (!hp || hp.documents.length === 0) return null;
  return (
    <Sheet label="Documents">
      <Text style={h.title} accessibilityRole="header">
        Documents
      </Text>
      {hp.documents.map((d) => (
        <Pressable
          key={d.url}
          accessibilityRole="link"
          accessibilityLabel={`${d.title}, ${d.type}, opens outside the app`}
          onPress={() => void Linking.openURL(d.url)}
          style={({ pressed }) => [h.doc, pressed && pressedFx]}
        >
          <Icon name="invoice" size={18} color={t.link} />
          <View style={h.docText}>
            <Text style={h.docTitle}>{d.title}</Text>
            <Text style={h.docType}>{d.type}</Text>
          </View>
        </Pressable>
      ))}
    </Sheet>
  );
}

export function HpGoesWith({
  hp,
  onOpen,
}: {
  hp: ProductHp | undefined;
  onOpen: (id: string) => void;
}) {
  if (!hp || hp.companions.length === 0) return null;
  return (
    <Sheet label="Goes well with">
      <SectionHeader title="Goes well with" />
      <ProductRail items={hp.companions} onOpen={onOpen} />
    </Sheet>
  );
}

const h = StyleSheet.create({
  title: { marginBottom: 6, fontFamily: fontFamily.bold, fontSize: 18, color: t.ink900 },
  body: {
    marginBottom: 8,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 22,
    color: t.ink900,
  },
  bold: { fontFamily: fontFamily.bold },
  point: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingVertical: 3 },
  dot: { width: 5, height: 5, borderRadius: 3, marginTop: 9, backgroundColor: t.ink900 },
  pointText: {
    flex: 1,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 22,
    color: t.ink900,
  },
  group: {
    marginTop: 10,
    marginBottom: 4,
    fontFamily: fontFamily.bold,
    fontSize: 14,
    color: t.ink900,
  },
  spec: { flexDirection: 'row', gap: 8, paddingVertical: 8, paddingHorizontal: 8 },
  specOdd: { backgroundColor: t.tile },
  specKey: { width: '40%', fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink600 },
  specVal: { flex: 1, fontFamily: fontFamily.regular, fontSize: 14, color: t.ink900 },
  more: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 },
  moreText: { fontFamily: fontFamily.regular, fontSize: 14, color: t.link },
  doc: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingVertical: 6 },
  docText: { flex: 1 },
  docTitle: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.link },
  docType: { fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
});
