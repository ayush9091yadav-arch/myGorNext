import { useEffect, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import {
  CALL_GRONEXT_LABEL,
  LOGIN_WAIT_COPY,
  LOGIN_WAIT_TITLE,
  type LoginWait,
  retryCountdown,
  secondsLeft,
} from '@mygronext/shared';
import { fontFamily, ink } from '../theme';
import { CallIcon } from './icons';
import { Button, Lede, LinkButton, Title } from './ui';
import { useCallUrl } from '../contact';

interface Props {
  wait: LoginWait;
  /** When the wait ends (ms), fixed when the answer arrived; null without a retry time. */
  until: number | null;
  onOther(): void;
  /** Back to the number, once the wait is over. */
  onRetry(): void;
}

/**
 * Ruling 391: the wait screen for a locked number (`login_locked`, Ruling 57: 15 min, 1 h or
 * 4 h), a number over its code limits, or a paused sign-in, as on the web. The exact time left
 * counts down live; GroNext can be called (a call, never WhatsApp; Sales Connect can unlock a
 * number at once); another number can be used meanwhile.
 */
export function LockedStep({ wait, until, onOther, onRetry }: Props) {
  const callUrl = useCallUrl();
  const [now, setNow] = useState(() => Date.now());
  const left = secondsLeft(until, now);
  const over = left === 0;
  useEffect(() => {
    if (until === null || over) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [until, over]);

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
      <Title>{LOGIN_WAIT_TITLE[wait.kind]}</Title>
      <Lede>{LOGIN_WAIT_COPY[wait.kind]}</Lede>
      <Text style={s.countdown} accessibilityLiveRegion="polite">
        {retryCountdown(left)}
      </Text>
      {callUrl && (
        <Button
          kind="act"
          style={s.wide}
          label={CALL_GRONEXT_LABEL}
          icon={<CallIcon />}
          onPress={() => void Linking.openURL(callUrl)}
        />
      )}
      {/* Centred, as the design's .meta (LinkButton itself sits at the start). */}
      <View style={s.meta}>
        <View style={s.center}>
          {over ? (
            <LinkButton label="Try again" onPress={onRetry} />
          ) : (
            <LinkButton label="Use another number" onPress={onOther} />
          )}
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
  countdown: {
    fontFamily: fontFamily.semibold,
    fontSize: 15,
    lineHeight: 22,
    color: ink.ink,
    fontVariant: ['tabular-nums'],
    marginTop: 4,
  },
  // The design's `.btn.act.wide`: 24 between the lede and the button. CSS collapses the
  // lede's 8 into the button's 24; React Native adds margins, so 8 + 16.
  wide: { marginTop: 16 },
  meta: { alignItems: 'center', marginTop: 6 },
  center: { alignSelf: 'center' },
});
