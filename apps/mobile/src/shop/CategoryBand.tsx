import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { categoryBand, type CategoryCode } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { fontFamily, stage, t } from '../theme';

/** Ruling 429: the band is at least 96 high on a phone. */
export const BAND_H = 96;

/**
 * Ruling 429 (Showroom Phase 3): a Shop category's band in its look: IT and TV a dark stage
 * (#0B0F14) with one static glow on the right, appliances and the rest their family's tint; the
 * title, the real counts (the category's list read), the quiet no-price line, and a yellow
 * "See all". Hook-free.
 */
export function CategoryBand({
  code,
  name,
  counts,
  note,
  seeAll,
  onSeeAll,
  width,
}: {
  code: CategoryCode;
  name: string;
  counts?: string;
  note?: string;
  seeAll: string;
  onSeeAll: () => void;
  width: number;
}) {
  const look = categoryBand(code);
  const dark = look.tone === 'dark';
  const h = 150;
  return (
    <View style={[b.band, { backgroundColor: dark ? look.base : look.tint }]}>
      <Svg width={width} height={h} style={StyleSheet.absoluteFill}>
        <Defs>
          <RadialGradient
            id={`cb-${code}`}
            cx={width * 0.85}
            cy={h * 0.4}
            r={width * 0.6}
            gradientUnits="userSpaceOnUse"
          >
            <Stop
              offset="0"
              stopColor={dark ? look.glow : stage.ink}
              stopOpacity={dark ? 0.55 : 0.9}
            />
            <Stop offset="1" stopColor={dark ? look.glow : stage.ink} stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Rect width={width} height={h} fill={`url(#cb-${code})`} />
      </Svg>
      <Text style={[b.title, dark && b.onDark]} accessibilityRole="header" numberOfLines={2}>
        {name}
      </Text>
      {counts !== undefined && <Text style={[b.counts, dark && b.onDarkSoft]}>{counts}</Text>}
      {note !== undefined && <Text style={[b.note, dark && b.onDarkSoft]}>{note}</Text>}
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
    overflow: 'hidden',
  },
  title: { fontFamily: fontFamily.bold, fontSize: 20, lineHeight: 25, color: t.ink900 },
  counts: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 16, color: t.ink700 },
  note: { fontFamily: fontFamily.regular, fontSize: 11, lineHeight: 15, color: t.ink600 },
  onDark: { color: stage.ink },
  onDarkSoft: { color: stage.ink, opacity: 0.86 },
  go: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 2,
    minHeight: 36,
    marginTop: 8,
    paddingLeft: 14,
    paddingRight: 10,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: t.btnBuy,
    backgroundColor: t.btnPrimary,
  },
  goOn: { backgroundColor: t.btnPrimaryPressed },
  goText: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.btnText },
});
