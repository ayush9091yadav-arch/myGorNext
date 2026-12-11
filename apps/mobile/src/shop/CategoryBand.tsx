import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import type { CategoryCode } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { fontFamily, t } from '../theme';

/** Ruling 429: the band is at least 96 high on a phone. */
export const BAND_H = 96;

/**
 * A Shop category's band. Review P1 point 28 (Ruling 432; was Ruling 429's dark stage for IT and
 * TV and a tint for the rest): one light band for every category: a white card with a hairline,
 * the title at 22, the real counts (the category's list read), the quiet no-price line, and the
 * yellow "See all N products". Hook-free.
 */
export function CategoryBand({
  name,
  counts,
  note,
  seeAll,
  onSeeAll,
}: {
  /** Kept for callers; every category has the same band now. */
  code?: CategoryCode;
  name: string;
  counts?: string;
  note?: string;
  seeAll: string;
  onSeeAll: () => void;
  /** Kept for callers; the band no longer draws a glow to the width. */
  width?: number;
}) {
  return (
    <View style={b.band}>
      <Text style={b.title} accessibilityRole="header" numberOfLines={2}>
        {name}
      </Text>
      {counts !== undefined && <Text style={b.counts}>{counts}</Text>}
      {note !== undefined && <Text style={b.note}>{note}</Text>}
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={seeAll}
        onPress={onSeeAll}
        style={({ pressed }) => [b.go, pressed && b.goOn]}
      >
        <Text style={b.goText}>{seeAll}</Text>
        <Icon name="chevron" size={14} color={t.btnText} />
      </Pressable>
    </View>
  );
}

const b = StyleSheet.create({
  band: {
    minHeight: BAND_H,
    gap: 2,
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.line300,
    backgroundColor: t.cardBg,
  },
  title: { fontFamily: fontFamily.bold, fontSize: 22, lineHeight: 28, color: t.ink900 },
  counts: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink700 },
  note: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 16, color: t.ink600 },
  go: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 2,
    minHeight: 44,
    marginTop: 8,
    paddingLeft: 14,
    paddingRight: 10,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: t.btnPrimaryPressed,
    backgroundColor: t.btnPrimary,
  },
  goOn: { backgroundColor: t.btnPrimaryPressed },
  goText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.btnText },
});
