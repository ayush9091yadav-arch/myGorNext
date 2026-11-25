import { Image, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { LOGIN_BRANDS, LOGIN_HEADLINE, LOGIN_SCENE_ALT, LOGIN_VALUES } from '@mygronext/shared';
import scene from '../../assets/login/scene.webp';
import { fontFamily, ink } from '../theme';

/**
 * Ruling 434: the number step's still showcase, as on the web. One scene of official brand
 * renders (a Toshiba refrigerator, a Dell laptop, a Bosch washer; hero-art SOURCES.md), full
 * width and `height` pt high (loginLayout(); cropped at its empty sides), then the headline.
 * No slider and no call for slides. With the keyboard up the screen leaves it out.
 */
export function ShowcaseTop({ height, side }: { height: number; side: number }) {
  return (
    <View>
      <Image
        source={scene}
        style={[s.scene, { height, width: '100%' }]}
        resizeMode="cover"
        accessible
        accessibilityRole="image"
        accessibilityLabel={LOGIN_SCENE_ALT}
      />
      <Text
        style={[s.head, { paddingHorizontal: side }]}
        accessibilityRole="header"
        maxFontSizeMultiplier={1.4}
      >
        {LOGIN_HEADLINE}
      </Text>
    </View>
  );
}

/** Stock box, delivery van and firms line icons for the facts; decorative. */
const ICONS = [
  ['M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z', 'M3.5 7.5 12 12l8.5-4.5M12 12v9'],
  ['M2.5 6h11v10h-11zM13.5 9.5h4l3 3.5v3h-7'],
  [
    'M3.5 20.5h17M5.5 20.5V8l6-3.5v16M11.5 9.5h7v11',
    'M8 10v.01M8 13.5v.01M8 17v.01M15 13v.01M15 16.5v.01',
  ],
];

/** The three facts and the brands A to Z, as text, under the form. */
export function ShowcaseMore() {
  return (
    <View style={s.more}>
      {LOGIN_VALUES.map((line, i) => (
        <View key={line} style={s.fact}>
          <Svg
            width={22}
            height={22}
            viewBox="0 0 24 24"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            {(ICONS[i] ?? []).map((d) => (
              <Path
                key={d}
                d={d}
                fill="none"
                stroke={ink.ink}
                strokeWidth={1.75}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))}
            {i === 1 && (
              <>
                <Circle
                  cx={6.5}
                  cy={17.5}
                  r={1.8}
                  fill="none"
                  stroke={ink.ink}
                  strokeWidth={1.75}
                />
                <Circle cx={17} cy={17.5} r={1.8} fill="none" stroke={ink.ink} strokeWidth={1.75} />
              </>
            )}
          </Svg>
          <Text style={s.factText}>{line}</Text>
        </View>
      ))}
      <Text style={s.brandsTitle}>Brands on myGroNext</Text>
      <View style={s.brands}>
        {LOGIN_BRANDS.map((b) => (
          <Text key={b} style={s.brand}>
            {b}
          </Text>
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  scene: { backgroundColor: '#EEF0F0' },
  head: {
    paddingTop: 14,
    fontFamily: fontFamily.semibold,
    fontSize: 18,
    lineHeight: 24,
    letterSpacing: -0.2,
    color: ink.ink,
  },
  more: {
    marginTop: 24,
    paddingTop: 20,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#D5D9D9',
    gap: 12,
  },
  fact: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  factText: {
    flex: 1,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 20,
    color: ink.ink2,
  },
  brandsTitle: {
    marginTop: 10,
    fontFamily: fontFamily.regular,
    fontSize: 13,
    color: ink.mute,
  },
  brands: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 18, rowGap: 4, marginTop: -6 },
  brand: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 22, color: ink.mute },
});
