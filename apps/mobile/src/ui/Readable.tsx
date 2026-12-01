import type { StyleProp, ViewStyle } from 'react-native';
import { readableStyle } from './layout';
import { useWindow } from './useLayout';

/**
 * Long row lists (Orders, Documents, Outstanding, Notifications, Letters, Wish list, You) hold
 * their rows to READABLE_MAX pt, centred, on a wide window. Use as
 * `contentContainerStyle={readable(styles.body)}`; a phone gets `styles.body` unchanged.
 */
export function useReadable(): <T>(base: T) => StyleProp<ViewStyle> {
  const wide = useWindow().wide;
  return (base) => readableStyle(wide, base) as StyleProp<ViewStyle>;
}
