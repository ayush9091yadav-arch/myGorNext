import { Platform, Vibration } from 'react-native';
import { hapticEngine } from './native/optional';

/**
 * Ruling 406, amended by native feel wave 2 (owner 11-12-2026; the engine as the quick-commerce
 * design proposed it): a light touch feedback on the phone.
 * `tap`: Add to cart; `select`: a units step (+ / −); `success`: an order request sent; `warning`:
 * an error shown from those actions.
 *
 * Two engines. When the binary has expo-haptics (`native/optional.ts` finds the ExpoHaptics
 * module on first use, or a test calls `setHapticEngine`), iOS plays real Taptic Engine feedback (impact light, selection,
 * notification success / error) and Android plays the system haptic constants (Confirm, Reject,
 * Segment tick, Context click), which need no VIBRATE permission. A binary built before that
 * has no module: Android then keeps React Native's Vibration patterns below and iOS stays silent
 * (RN's Vibration buzzes for about 400 ms on iOS: an alarm, not a tap). Every call is guarded, so
 * nothing ever throws into a button's handler.
 */
export type HapticKind = 'tap' | 'select' | 'success' | 'warning';

/** What Vibration.vibrate is given for `kind` on `os` (no native engine); null: nothing. */
export function hapticPattern(kind: HapticKind, os: string): number | number[] | null {
  if (os !== 'android') return null;
  switch (kind) {
    case 'tap':
    case 'select':
      return 10;
    case 'success':
      return [0, 12, 60, 18];
    case 'warning':
      return [0, 30, 50, 30];
  }
}

/** The ExpoHaptics native module's calls this file uses (expo-haptics 58). */
export interface HapticEngine {
  impactAsync?(style: 'light' | 'medium' | 'heavy' | 'soft' | 'rigid'): Promise<void>;
  selectionAsync?(): Promise<void>;
  notificationAsync?(type: 'success' | 'warning' | 'error'): Promise<void>;
  performHapticsAsync?(type: string): Promise<void>;
}

let engine: HapticEngine | null | undefined;
/** Sets the engine (tests); otherwise it is looked up once, on first use. */
export function setHapticEngine(e: HapticEngine | null): void {
  engine = e;
}
function currentEngine(): HapticEngine | null {
  if (engine === undefined) engine = hapticEngine<HapticEngine>();
  return engine;
}

/** The native call for `kind` on `os`, or null when the engine lacks it. */
export function nativeCall(
  kind: HapticKind,
  os: string,
  e: HapticEngine,
): (() => Promise<void>) | null {
  if (os === 'android' && e.performHapticsAsync) {
    const type = { tap: 'confirm', select: 'segment-tick', success: 'confirm', warning: 'reject' }[
      kind
    ];
    return () => e.performHapticsAsync!(type);
  }
  if (os !== 'ios') return null;
  if (kind === 'tap' && e.impactAsync) return () => e.impactAsync!('light');
  if (kind === 'select' && e.selectionAsync) return () => e.selectionAsync!();
  if (kind === 'success' && e.notificationAsync) return () => e.notificationAsync!('success');
  if (kind === 'warning' && e.notificationAsync) return () => e.notificationAsync!('error');
  return null;
}

function play(kind: HapticKind): void {
  try {
    const e = currentEngine();
    const call = e ? nativeCall(kind, Platform.OS, e) : null;
    if (call) {
      void call().catch(() => {});
      return;
    }
    const p = hapticPattern(kind, Platform.OS);
    if (p !== null) Vibration.vibrate(p);
  } catch {
    /* no permission, no vibrator: no feedback, never an error */
  }
}

export const tap = (): void => play('tap');
export const select = (): void => play('select');
export const success = (): void => play('success');
export const warning = (): void => play('warning');
