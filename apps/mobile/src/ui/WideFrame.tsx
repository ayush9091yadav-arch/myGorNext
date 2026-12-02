import type { ReactNode } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { t } from '../theme';
import { CONTENT_MAX, isWide } from './layout';

/**
 * Ruling 460: on a window of 600 pt or more the app is centred and held to CONTENT_MAX; the side
 * bands show the page grey. On a phone the two Views change nothing (the same tree always, so a
 * fold or unfold never remounts the screens and no state is lost).
 */
export function WideFrame({ children }: { children: ReactNode }) {
  const wide = isWide(useWindowDimensions().width);
  return (
    <View style={[f.outer, wide && f.outerWide]}>
      <View style={[f.inner, wide && f.innerWide]}>{children}</View>
    </View>
  );
}

const f = StyleSheet.create({
  outer: { flex: 1 },
  outerWide: { alignItems: 'center', backgroundColor: t.floor },
  inner: { flex: 1 },
  innerWide: { width: '100%', maxWidth: CONTENT_MAX, overflow: 'hidden' },
});
