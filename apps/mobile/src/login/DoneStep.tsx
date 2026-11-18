import { useEffect, useRef } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { ink } from '../theme';
import { Lede, Title } from './ui';

const AnimatedPath = Animated.createAnimatedComponent(Path);
/** The tick's path length (drawn from 0 to full). */
const TICK = 35;

/**
 * "You are signed in": the tick draws itself (react-native-svg, animated strokeDashoffset),
 * then the portal opens. strokeDashoffset is an SVG prop, which the native driver cannot
 * animate, so this one runs on the JS driver; with reduced motion the tick is simply there.
 */
export function DoneStep({
  firm,
  reduced,
  onDone,
}: {
  firm: string;
  reduced: boolean;
  onDone(): void;
}) {
  const offset = useRef(new Animated.Value(reduced ? 0 : TICK)).current;
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(
      `You are signed in. Opening the partner portal for ${firm}.`,
    );
    if (!reduced)
      Animated.timing(offset, {
        toValue: 0,
        duration: 500,
        delay: 150,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }).start();
    const id = setTimeout(onDone, 1500);
    return () => clearTimeout(id);
  }, [firm, offset, onDone, reduced]);

  return (
    <View style={s.wrap}>
      <Svg
        width={64}
        height={64}
        viewBox="0 0 64 64"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Circle cx={32} cy={32} r={30} fill={ink.yellow} />
        <AnimatedPath
          d="M20 33l8 8 16-17"
          stroke={ink.ink}
          strokeWidth={4.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
          strokeDasharray={TICK}
          strokeDashoffset={offset}
        />
      </Svg>
      <Title>You are signed in</Title>
      <Lede>Opening the partner portal for {firm}.</Lede>
    </View>
  );
}

const s = StyleSheet.create({ wrap: { alignItems: 'flex-start', gap: 16 } });
