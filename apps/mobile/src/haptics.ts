import { Platform, Vibration } from 'react-native';

/**
 * Ruling 406: a light touch feedback on the phone, with React Native's Vibration (expo-haptics is
 * not a dependency). `tap`: Add to cart, a units step; `success`: an order request sent;
 * `warning`: an error shown from those actions.
 *
 * Android only. On iOS, React Native's Vibration ignores the duration and always buzzes for about
 * 400 ms, which is an alarm, not a tap; real iOS haptics need expo-haptics (a new native
 * dependency), so iOS stays silent. Every call is guarded: a phone without the VIBRATE
 * permission, or with vibration off, never throws into a button's handler.
 */
export type HapticKind = 'tap' | 'success' | 'warning';

/** What Vibration.vibrate is given for `kind` on `os`; null: nothing (iOS, web). */
export function hapticPattern(kind: HapticKind, os: string): number | number[] | null {
  if (os !== 'android') return null;
  switch (kind) {
    case 'tap':
      return 10;
    case 'success':
      return [0, 12, 60, 18];
    case 'warning':
      return [0, 30, 50, 30];
  }
}

function play(kind: HapticKind): void {
  try {
    const p = hapticPattern(kind, Platform.OS);
    if (p !== null) Vibration.vibrate(p);
  } catch {
    /* no permission, no vibrator: no feedback, never an error */
  }
}

export const tap = (): void => play('tap');
export const success = (): void => play('success');
export const warning = (): void => play('warning');
