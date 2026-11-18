import { useEffect, useRef } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { fontFamily, ink } from '../theme';
import { easeOutExpo } from './motion';
import { t, Title } from './ui';

const AnimatedPath = Animated.createAnimatedComponent(Path);
/** The tick's dash length (web login.css `.tick path`: 24). */
const TICK = 24;

/**
 * "You are signed in": the yellow mark pops in (native driver) and the tick draws itself
 * (react-native-svg strokeDashoffset, 0.3 s after 0.35 s, as on the web). strokeDashoffset is
 * an SVG prop the native driver cannot animate, so the tick alone runs on the JS driver. With
 * reduced motion both are simply there. The portal opens after 1.5 s.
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
  const pop = useRef(new Animated.Value(reduced ? 1 : 0.6)).current;
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(
      `You are signed in. Opening the partner portal for ${firm}.`,
    );
    if (!reduced) {
      Animated.timing(pop, {
        toValue: 1,
        duration: 500,
        delay: 150,
        easing: easeOutExpo,
        useNativeDriver: true,
      }).start();
      Animated.timing(offset, {
        toValue: 0,
        duration: 300,
        delay: 350,
        easing: Easing.out(Easing.quad),
        useNativeDriver: false,
      }).start();
    }
    const id = setTimeout(onDone, 1500);
    return () => clearTimeout(id);
  }, [firm, offset, onDone, pop, reduced]);

  return (
    <View>
      <Animated.View style={[s.mark, { transform: [{ scale: pop }] }]}>
        <Svg
          width={32}
          height={32}
          viewBox="0 0 32 32"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <AnimatedPath
            d="M8 16.5l5.5 5.5L24.5 10.5"
            stroke={ink.ink}
            strokeWidth={3.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
            strokeDasharray={TICK}
            strokeDashoffset={offset}
          />
        </Svg>
      </Animated.View>
      <Title>You are signed in</Title>
      <Text style={t.lede}>
        Opening the partner portal for <Text style={s.firm}>{firm}</Text>.
      </Text>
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
    backgroundColor: ink.yellow,
  },
  firm: { fontFamily: fontFamily.semibold, color: ink.ink },
});
