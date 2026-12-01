import type { StyleProp, ViewStyle } from 'react-native';
import { READABLE_MAX } from './layout';
import { useWindow } from './useLayout';

/** The style that holds a long list of rows to a readable width, centred (Ruling 468). */
export const READABLE_STYLE: ViewStyle = {
  width: '100%',
  maxWidth: READABLE_MAX,
  alignSelf: 'center',
};

/** A scroll content style with the readable cap added; on a phone `base` itself, untouched. */
export function readableStyle<T>(wide: boolean, base: T): T | StyleProp<ViewStyle> {
  return wide ? [base as StyleProp<ViewStyle>, READABLE_STYLE] : base;
}

/**
 * Long row lists (Orders, Documents, Outstanding, Notifications, Letters, Wish list, You) hold
 * their rows to READABLE_MAX pt, centred, on a wide window. Use as
 * `contentContainerStyle={readable(styles.body)}`; a phone gets `styles.body` unchanged.
 */
export function useReadable(): <T>(base: T) => T | StyleProp<ViewStyle> {
  const wide = useWindow().wide;
  return (base) => readableStyle(wide, base);
}
