/**
 * The host View's ripple commands (what React Native's Pressable uses for `android_ripple`).
 * None on the web and in the node tests; `viewCommands.native.ts` has the real ones (Android,
 * iOS). Kept apart because the web bundler refuses React Native's internals.
 */
export interface ViewCommands {
  hotspotUpdate: (view: unknown, x: number, y: number) => void;
  setPressed: (view: unknown, pressed: boolean) => void;
}

export function loadViewCommands(): ViewCommands | null {
  return null;
}
