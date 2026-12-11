/* eslint-disable @typescript-eslint/no-require-imports */
import type { ComponentType, ReactNode } from 'react';

/**
 * Native feel, wave 2 (owner 11-12-2026): optional native modules. Each library below is in
 * package.json, so the next store build (1.1.0) links it; a binary built before that has no
 * native half. So nothing here is imported at the top of a file: a module's JavaScript is loaded
 * (`require`) only after the binary is seen to have its native half, and every screen keeps its
 * JavaScript fallback. An OTA update to an older build therefore never crashes; it just looks as
 * before. `nativeHas` is checked once per name and cached.
 *
 * | Name        | Library                      | Lights up in a build that has it            |
 * | ----------- | ---------------------------- | ------------------------------------------- |
 * | haptics     | expo-haptics                 | Taptic Engine on iOS, haptic constants on Android |
 * | blur        | expo-blur                    | the iOS tab bar's real frosted glass        |
 * | image       | expo-image                   | disk-cached photos with a native cross-fade |
 * | gestures    | react-native-gesture-handler | the root gesture view (swipe rows, wave 3)  |
 * | reanimated  | react-native-reanimated      | UI-thread animation (native stack, wave 3)  |
 */
export type NativeName = 'haptics' | 'blur' | 'image' | 'gestures' | 'reanimated';

/** How each is found: an Expo module by name, or a TurboModule (or both). */
const PROBE: Readonly<Record<NativeName, { expo?: string; turbo?: string[] }>> = {
  haptics: { expo: 'ExpoHaptics' },
  blur: { expo: 'ExpoBlur' },
  image: { expo: 'ExpoImage' },
  gestures: { turbo: ['RNGestureHandlerModule'] },
  reanimated: { turbo: ['ReanimatedModule', 'WorkletsModule'] },
};

const seen = new Map<NativeName, boolean>();

/** For tests: forget what was found (or pretend, with `set`). */
export function resetNative(set?: Partial<Record<NativeName, boolean>>): void {
  seen.clear();
  for (const [k, v] of Object.entries(set ?? {})) seen.set(k as NativeName, v);
}

function probe(name: NativeName): boolean {
  const p = PROBE[name];
  try {
    if (p.expo) {
      const { requireOptionalNativeModule } = require('expo') as {
        requireOptionalNativeModule: (n: string) => unknown;
      };
      if (requireOptionalNativeModule(p.expo) == null) return false;
    }
    if (p.turbo) {
      const { TurboModuleRegistry } = require('react-native') as {
        TurboModuleRegistry?: { get: (n: string) => unknown };
      };
      if (!TurboModuleRegistry || p.turbo.some((n) => TurboModuleRegistry.get(n) == null))
        return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Whether this binary has `name`'s native half. */
export function nativeHas(name: NativeName): boolean {
  let v = seen.get(name);
  if (v === undefined) {
    v = probe(name);
    seen.set(name, v);
  }
  return v;
}

/** The haptics engine (expo-haptics' native module), or null. */
export function hapticEngine<T>(): T | null {
  if (!nativeHas('haptics')) return null;
  try {
    const { requireOptionalNativeModule } = require('expo') as {
      requireOptionalNativeModule: <M>(n: string) => M | null;
    };
    return requireOptionalNativeModule<T>('ExpoHaptics');
  } catch {
    return null;
  }
}

export interface BlurProps {
  intensity?: number;
  tint?: string;
  style?: unknown;
  children?: ReactNode;
}
/** expo-blur's BlurView, or null. */
export function blurView(): ComponentType<BlurProps> | null {
  if (!nativeHas('blur')) return null;
  try {
    return (require('expo-blur') as { BlurView: ComponentType<BlurProps> }).BlurView;
  } catch {
    return null;
  }
}

/** expo-image's Image, or null. */
export function expoImage(): ComponentType<Record<string, unknown>> | null {
  if (!nativeHas('image')) return null;
  try {
    return (require('expo-image') as { Image: ComponentType<Record<string, unknown>> }).Image;
  } catch {
    return null;
  }
}

/** react-native-gesture-handler's root view, or null. */
export function gestureRoot(): ComponentType<{ style?: unknown; children?: ReactNode }> | null {
  if (!nativeHas('gestures')) return null;
  try {
    return (
      require('react-native-gesture-handler') as {
        GestureHandlerRootView: ComponentType<{ style?: unknown; children?: ReactNode }>;
      }
    ).GestureHandlerRootView;
  } catch {
    return null;
  }
}

/** What lights up in this binary (for a release check). */
export function nativeReport(): Record<NativeName, boolean> {
  return {
    haptics: nativeHas('haptics'),
    blur: nativeHas('blur'),
    image: nativeHas('image'),
    gestures: nativeHas('gestures'),
    reanimated: nativeHas('reanimated'),
  };
}
