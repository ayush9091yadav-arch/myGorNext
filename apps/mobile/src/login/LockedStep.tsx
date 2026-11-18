import { Linking, StyleSheet, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { callUrl, NUMBER_LOCKED_COPY, NUMBER_LOCKED_TITLE } from '@mygronext/shared';
import { ink } from '../theme';
import { CallIcon } from './icons';
import { Button, Lede, LinkButton, Title } from './ui';

/**
 * The number is locked (`login_locked`, Ruling 57: 3 codes used up by wrong tries in 24 h).
 * The design's locked screen, as on the web: the sales team can unlock it (a call, never
 * WhatsApp); another number can be used meanwhile.
 */
export function LockedStep({ onOther }: { onOther(): void }) {
  return (
    <View>
      <View
        style={s.mark}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Svg width={32} height={32} viewBox="0 0 32 32">
          <Rect x={6} y={14} width={20} height={14} rx={3} fill={ink.ink} />
          <Path
            d="M10.5 14v-3.5a5.5 5.5 0 0 1 11 0V14"
            fill="none"
            stroke={ink.ink}
            strokeWidth={3}
          />
        </Svg>
      </View>
      <Title>{NUMBER_LOCKED_TITLE}</Title>
      <Lede>{NUMBER_LOCKED_COPY}</Lede>
      <Button
        kind="act"
        style={s.wide}
        label="Call sales team"
        icon={<CallIcon />}
        onPress={() => void Linking.openURL(callUrl())}
      />
      {/* Centred, as the design's .meta (LinkButton itself sits at the start). */}
      <View style={s.meta}>
        <View style={s.center}>
          <LinkButton label="Use another number" onPress={onOther} />
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  mark: {
    width: 64,
    height: 64,
    marginBottom: 18,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ink.tone,
  },
  // The design's `.btn.act.wide`: 24 between the lede and the button. CSS collapses the
  // lede's 8 into the button's 24; React Native adds margins, so 8 + 16.
  wide: { marginTop: 16 },
  meta: { alignItems: 'center', marginTop: 6 },
  center: { alignSelf: 'center' },
});
