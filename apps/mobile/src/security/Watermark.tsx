import { StyleSheet, Text, View } from 'react-native';
import { formatDmy } from '@mygronext/shared';
import { fontFamily } from '../theme';

/** The watermark line: the firm's card code and today's date (Ruling 222). */
export const watermarkText = (code: string, today: string): string =>
  `${code} · ${formatDmy(today)}`;

const ROWS = 9;
const PER_ROW = 2;

/**
 * A faint, tiled, rotated line over a protected screen (Ruling 222): a photo of the screen taken
 * with another phone, or a screenshot the block missed, still names the firm and the day. It
 * never takes a touch and screen readers skip it.
 */
export function Watermark({ code, today }: { code: string; today: string }) {
  const line = watermarkText(code, today);
  return (
    <View
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={s.clip}
      testID="watermark"
    >
      <View style={s.layer}>
        {Array.from({ length: ROWS }, (_, i) => (
          <View key={i} style={[s.row, i % 2 === 1 && s.offset]}>
            {Array.from({ length: PER_ROW }, (__, j) => (
              <Text key={j} style={s.text} numberOfLines={1}>
                {line}
              </Text>
            ))}
          </View>
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  /** Holds the tiles inside the screen area: never over the band or the tab bar. */
  clip: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
  },
  layer: {
    position: 'absolute',
    top: '-25%',
    left: '-25%',
    right: '-25%',
    bottom: '-25%',
    justifyContent: 'space-around',
    transform: [{ rotate: '-28deg' }],
  },
  row: { flexDirection: 'row', justifyContent: 'space-around' },
  offset: { paddingLeft: 90 },
  text: {
    fontFamily: fontFamily.semibold,
    fontSize: 12,
    letterSpacing: 0.4,
    color: 'rgba(23, 23, 23, 0.045)',
  },
});
