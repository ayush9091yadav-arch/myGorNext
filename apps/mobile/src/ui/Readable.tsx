import type { StyleProp, ViewStyle } from 'react-native';
import { readableMax, readableStyle } from './layout';
import { useWindow } from './useLayout';

/**
 * Long row lists (Orders, Documents, Outstanding, Notifications, Letters, Wish list, You) hold
 * their rows to READABLE_MAX pt, centred, on a wide window (Ruling 502: to COMFORT_MAX on a
 * Fold's 590 pt column). Use as `contentContainerStyle={readable(styles.body)}`; a phone gets
 * `styles.body` unchanged.
 */
export function useReadable(): <T>(base: T) => StyleProp<ViewStyle> {
  // Ruling 491: only a window wide enough for real bands either side is capped
  const win = useWindow();
  const max = readableMax(win.width, win.height);
  return (base) => (max === null ? base : readableStyle(true, base, max)) as StyleProp<ViewStyle>;
}
