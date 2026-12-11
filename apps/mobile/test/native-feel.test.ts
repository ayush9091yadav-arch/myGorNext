import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { flatten, rnMock } from './rn-shim';

// Native feel (owner 11-12-2026, "like the Flipkart app"): wave 1, JS only (OTA-safe).
vi.mock('react-native', () => rnMock());

const SRC = join(import.meta.dirname, '../src');
const files = (d: string): string[] =>
  readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
  });
const read = (f: string) => readFileSync(join(SRC, f), 'utf8');

describe('press feedback on every pressable', () => {
  it('Android: the Material ripple unless the control has its own; iOS: the dim unless it draws its own', async () => {
    const { feelProps, RIPPLE, HIGHLIGHT } = await import('../src/ui/Press');
    expect(feelProps({}, 'android').android_ripple).toEqual(RIPPLE);
    const own = { color: 'red' };
    expect(feelProps({ android_ripple: own }, 'android').android_ripple).toBe(own);
    const ios = feelProps({ style: { padding: 4 } }, 'ios');
    const fn = ios.style as (s: { pressed: boolean }) => unknown;
    expect(flatten(fn({ pressed: true }) as never)).toMatchObject({ padding: 4, ...HIGHLIGHT });
    expect(flatten(fn({ pressed: false }) as never)).toEqual({ padding: 4 });
    const drawn = (s: { pressed: boolean }) => ({ opacity: s.pressed ? 0.5 : 1 });
    expect(feelProps({ style: drawn }, 'ios').style).toBe(drawn);
    // a disabled control gives no feedback
    expect(feelProps({ disabled: true }, 'android').android_ripple).toBeUndefined();
  });
  it('no screen takes Pressable from react-native directly (all through ui/Press)', () => {
    const direct = files(SRC)
      .filter((f) => !/ui\/Press(Scale)?\.tsx$/.test(f))
      .filter((f) =>
        /import \{[^}]*\bPressable\b[^}]*\} from 'react-native'/.test(readFileSync(f, 'utf8')),
      );
    expect(direct).toEqual([]);
    expect(read('ui/PressScale.tsx')).toMatch(/android_ripple=\{RIPPLE\}/);
  });
  it('sideways rows stop quickly after a flick; card rails snap to a card', () => {
    expect(read('ui/Bleed.tsx')).toMatch(/vertical \? null : \{ decelerationRate: 'fast'/);
    expect(read('shop/ui.tsx')).toMatch(/snapToInterval=\{width \+ 10\}/);
    expect(read('shop/RecentRows.tsx')).toMatch(/snapToInterval=\{size\.card \+ GAP\}/);
  });
});
