import type { StyleProp, ViewStyle } from 'react-native';
import { readableCapped, readableStyle } from './layout';
import { useWindow } from './useLayout';

/**
 * Long row lists (Orders, Documents, Outstanding, Notifications, Letters, Wish list, You) hold
 * their rows to READABLE_MAX pt, centred, on a wide window. Use as
 * `contentContainerStyle={readable(styles.body)}`; a phone gets `styles.body` unchanged.
 */
export function useReadable(): <T>(base: T) => StyleProp<ViewStyle> {
  // Ruling 491: only a window wide enough for real bands either side is capped
  const capped = readableCapped(useWindow().width);
  return (base) => readableStyle(capped, base) as StyleProp<ViewStyle>;
}
