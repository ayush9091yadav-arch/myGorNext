import { StyleSheet, Text, View } from 'react-native';
import { boughtName } from '@mygronext/shared';
import { Icon, type IconName } from '../account/icons';
import { EdgeScroll } from '../ui/Bleed';
import { Pressable } from '../ui/Press';
import { TEXT_CAP, pressedFx } from '../ui/ds';
import { fontFamily, t } from '../theme';

/** One quick link under the Home header. */
export type QuickKey = 'bought' | 'orders' | 'receivable' | 'letters' | 'new';
export interface QuickLink {
  key: QuickKey;
  label: string;
  icon: IconName;
}

/**
 * Android review (owner 11-12-2026, "should we add this?" - yes): the compact quick links back on
 * Home, under the header: Buy again, Orders, Total Receivable, Letters, New launches, each only
 * for a person who may open it. Pure, for tests.
 */
export function quickLinks(may: {
  catalogue: boolean;
  order: boolean;
  orders: boolean;
  receivable: boolean;
  letters: boolean;
}): QuickLink[] {
  const out: QuickLink[] = [];
  if (may.catalogue) out.push({ key: 'bought', label: boughtName(may.order), icon: 'repeat' });
  if (may.orders) out.push({ key: 'orders', label: 'Orders', icon: 'orders' });
  if (may.receivable) out.push({ key: 'receivable', label: 'Total Receivable', icon: 'dues' });
  if (may.letters) out.push({ key: 'letters', label: 'Letters', icon: 'documents' });
  if (may.catalogue) out.push({ key: 'new', label: 'New launches', icon: 'sparkle' });
  return out;
}

/**
 * The row: 44 pt light-grey circles with a 22 pt ink icon and a 12 pt one-line label, in the
 * calm Home style (no tinted circles); it scrolls sideways on a narrow phone. Each column is at
 * least 44 x 64 pt (tap target) and its press feedback is a rounded box, never a rectangle.
 */
export function QuickRow({
  links,
  onOpen,
}: {
  links: readonly QuickLink[];
  onOpen: (k: QuickKey) => void;
}) {
  if (links.length === 0) return null;
  return (
    <EdgeScroll
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={q.row}
      accessibilityLabel="Quick links"
      style={q.band}
    >
      {links.map((l) => (
        <Pressable
          key={l.key}
          accessibilityRole="link"
          accessibilityLabel={l.label}
          onPress={() => onOpen(l.key)}
          style={({ pressed }) => [q.item, pressed && pressedFx]}
          testID={`quick-${l.key}`}
        >
          <View style={q.circle}>
            <Icon name={l.icon} size={22} color={t.ink900} />
          </View>
          <Text maxFontSizeMultiplier={TEXT_CAP.ui} style={q.label} numberOfLines={1}>
            {l.label}
          </Text>
        </Pressable>
      ))}
    </EdgeScroll>
  );
}

const q = StyleSheet.create({
  band: { flexGrow: 0 },
  row: { gap: 4, paddingHorizontal: 10, paddingTop: 4, paddingBottom: 6 },
  item: {
    minWidth: 68,
    minHeight: 64,
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: 12,
    alignItems: 'center',
    gap: 4,
  },
  circle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#F0F2F2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontFamily: fontFamily.regular,
    fontSize: 12,
    lineHeight: 16,
    color: t.ink900,
    textAlign: 'center',
  },
});
