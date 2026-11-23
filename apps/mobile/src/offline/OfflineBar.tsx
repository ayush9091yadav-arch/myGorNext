import { StyleSheet, Text, View } from 'react-native';
import { offlineBarText } from '@mygronext/shared';
import { fontFamily, t } from '../theme';
import { useOfflineStatus } from './useOffline';

/** The slim bar, hook-free: nothing when online (Ruling 396). */
export function OfflineBarView({ offline, savedAt }: { offline: boolean; savedAt: number | null }) {
  if (!offline) return null;
  return (
    <View style={b.bar} accessibilityRole="alert" accessibilityLiveRegion="polite">
      <Text style={b.text} numberOfLines={1}>
        {offlineBarText(savedAt)}
      </Text>
    </View>
  );
}

/**
 * "You're offline · showing saved info from 23-11 14:05": shown while the last read failed for
 * want of a connection; the saved copies stay on screen under it. Gone with the next answer.
 */
export function OfflineBar() {
  const s = useOfflineStatus();
  return <OfflineBarView offline={s.offline} savedAt={s.savedAt} />;
}

const b = StyleSheet.create({
  bar: { paddingHorizontal: 16, paddingVertical: 5, backgroundColor: t.ink900 },
  text: { fontFamily: fontFamily.medium, fontSize: 12.5, color: t.surface, textAlign: 'center' },
});
