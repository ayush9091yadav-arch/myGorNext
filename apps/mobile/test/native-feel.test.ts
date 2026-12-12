import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { flatten, rnMock } from './rn-shim';

// Native feel (owner 11-12-2026, "like the Flipkart app"): wave 1, JS only (OTA-safe).
vi.mock('react-native', () => rnMock());
vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Path: 'Path',
  Circle: 'Circle',
  Rect: 'Rect',
}));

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
    expect(read('ui/PressScale.tsx')).toMatch(/rest\.android_ripple \?\? RIPPLE/);
  });
  it('sideways rows stop quickly after a flick; card rails snap to a card', () => {
    expect(read('ui/Bleed.tsx')).toMatch(/vertical \? null : \{ decelerationRate: 'fast'/);
    expect(read('shop/ui.tsx')).toMatch(/snapToInterval=\{width \+ 10\}/);
    expect(read('shop/RecentRows.tsx')).toMatch(/snapToInterval=\{size\.card \+ GAP\}/);
  });
});

describe('platform back and share', () => {
  it('Android: arrow back and three-dot share; iOS: chevron and box-arrow share', async () => {
    const pf = await import('../src/ui/platform');
    expect([pf.backIcon('android'), pf.backIcon('ios'), pf.backIcon('web')]).toEqual([
      'arrow-back',
      'back',
      'back',
    ]);
    expect([pf.shareIcon('android'), pf.shareIcon('ios')]).toEqual(['share-android', 'share']);
    expect(pf.backWords('You')).toBe('You');
    expect(pf.backWords('Business Partner details')).toBe('Back');
  });
  it('every back and share glyph comes from ui/platform (no fixed "back" or "share" icon)', () => {
    const fixed = files(SRC).filter((f) =>
      /<Icon name="(back|share|share-android)"|Platform\.OS === '(ios|android)' \? 'share/.test(
        readFileSync(f, 'utf8'),
      ),
    );
    expect(fixed).toEqual([]);
    const head = read('account/ui.tsx');
    expect(head).toMatch(/pageRowAndroid: \{ minHeight: 56/);
    expect(head).toMatch(/\{backWords\(backLabel\)\}/);
  });
});

describe('snackbar / banner and native dialogs', () => {
  const lum = (h: string) => {
    const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
    const l = c.map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    return 0.2126 * l[0]! + 0.7152 * l[1]! + 0.0722 * l[2]!;
  };
  const cr = (a: string, b: string) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x! + 0.05) / (y! + 0.05);
  };
  it('Android: the Material snackbar with one action; iOS: the banner; "View cart" after an add', async () => {
    const sn = await import('../src/ui/Snack');
    expect(sn.snackLook('android')).toBe('snackbar');
    expect(sn.snackLook('ios')).toBe('banner');
    expect(cr(sn.SNACK_ACTION, sn.SNACK_BG)).toBeGreaterThanOrEqual(4.5);
    const onPress = vi.fn();
    const bar = sn.SnackView({
      text: 'Added to cart',
      action: { label: 'View cart', onPress },
      look: 'snackbar',
    }) as {
      props: { style: unknown; children: unknown[] };
    };
    expect(flatten(bar.props.style as never)).toMatchObject({
      borderRadius: 4,
      backgroundColor: sn.SNACK_BG,
    });
    expect(JSON.stringify(bar)).toContain('View cart');
    const added = read('ordering/AddedSheet.tsx');
    expect(added).toMatch(
      /action=\{onCart \? \{ label: 'View cart', onPress: onCart \} : undefined\}/,
    );
    expect(added).toMatch(/onCart=\{go\(onCart\)\}/);
    expect(read('ui/Snack.tsx')).toMatch(/from=\{bar \? 'bottom' : 'top'\}/);
  });
  it('a question uses the native dialog on a phone, the in-page one elsewhere', async () => {
    const { confirmNative } = await import('../src/ui/confirm');
    const q = { title: 'Switch store?', ok: 'Switch', onOk: vi.fn() };
    expect(confirmNative(q, 'web')).toBe(false);
    // the node shim has no Alert: falls back too
    expect(confirmNative(q, 'ios')).toBe(false);
    expect(read('account/AccountScreen.tsx')).toMatch(
      /confirmNative\(\{\s*title: 'Log out all devices\?'[\s\S]{0,200}destructive: true/,
    );
    expect(read('home/FirmSwitch.tsx')).toMatch(/confirmNative\(\{\s*title: 'Switch store\?'/);
  });
});

describe('the open tab to the top, and the folding Home header', () => {
  it('a tap on the open tab scrolls the page on top of that tab', async () => {
    const tt = await import('../src/ui/tabTop');
    const a = vi.fn();
    const b = vi.fn();
    const offA = tt.registerTop('home', a);
    const offB = tt.registerTop('home', b);
    expect(tt.scrollTabToTop('home')).toBe(true);
    expect(b).toHaveBeenCalledTimes(1);
    offB();
    tt.scrollTabToTop('home');
    expect(a).toHaveBeenCalledTimes(1);
    offA();
    expect(tt.scrollTabToTop('home')).toBe(false);
    expect(read('account/TabBar.tsx')).toMatch(/if \(on\) scrollTabToTop\(tab\);/);
    expect(read('nav/StackView.tsx')).toMatch(/<TabScroll\.Provider value=\{tab\}>/);
  });
  it('the header folds after scrolling down past 120 pt and comes back on a 40 pt scroll up or near the top', async () => {
    const { nextCollapsed } = await import('../src/ui/collapse');
    let s = { collapsed: false, lastY: 0, run: 0 };
    s = nextCollapsed(s, 100);
    expect(s.collapsed).toBe(false);
    s = nextCollapsed(s, 140);
    expect(s.collapsed).toBe(true);
    s = nextCollapsed(s, 120);
    expect(s.collapsed).toBe(true); // a small wobble up keeps it folded
    s = nextCollapsed(s, 90);
    expect(s.collapsed).toBe(false); // 50 pt up
    s = nextCollapsed(nextCollapsed(s, 400), 420);
    expect(s.collapsed).toBe(true);
    expect(nextCollapsed(s, 30).collapsed).toBe(false); // near the top
    // repeated events at the same offset (web, Android) do not end an upward run
    let r = s;
    for (const y of [400, 400, 380, 380, 360, 360]) r = nextCollapsed(r, y);
    expect(r.collapsed).toBe(false);
    const home = readFileSync(join(SRC, 'Home.tsx'), 'utf8');
    expect(home).toMatch(/searchOnTop && tab === 'home' && !foldedHome &&/);
    expect(read('account/HomeScreen.tsx')).toMatch(/onScroll=\{onHomeScroll\}/);
  });
});

describe('large text, photos and loading', () => {
  it('fixed-height controls follow the system text size only so far; body text is free', () => {
    expect(read('ui/ds.ts')).toMatch(/TEXT_CAP = \{ tight: 1\.2, ui: 1\.5 \}/);
    expect(read('account/TabBar.tsx')).toMatch(/maxFontSizeMultiplier=\{TEXT_CAP\.tight\}/);
    expect(read('account/NotificationsScreen.tsx')).toMatch(
      /maxFontSizeMultiplier=\{TEXT_CAP\.tight\}/,
    );
    for (const f of ['ordering/ui.tsx', 'account/ui.tsx', 'shop/ui.tsx'])
      expect(read(f)).toMatch(/maxFontSizeMultiplier=\{TEXT_CAP\.ui\}/);
  });
  it('a photo fades in as it loads (not under Reduce Motion)', () => {
    const ui = read('shop/ui.tsx');
    expect(ui).toMatch(
      /onLoad=\{AImage && fade \? \(\) => animateTo\(fade, 1, 160\) : undefined\}/,
    );
    expect(ui).toMatch(/fade && !reduce/);
  });
  it('no "Loading…" lines left on the devices list or the review', () => {
    expect(read('account/AccountScreen.tsx')).not.toMatch(/>Loading…</);
    expect(read('ordering/ReviewScreen.tsx')).not.toMatch(/Getting your order ready/);
  });
});

describe('wave 2: optional native modules (OTA-safe)', () => {
  const LIBS =
    /from '(expo-haptics|expo-blur|expo-image|react-native-gesture-handler|react-native-reanimated|react-native-worklets)'/;
  it('no file imports a wave 2 library at the top; only native/optional.ts loads them, after a probe', () => {
    expect(files(SRC).filter((f) => LIBS.test(readFileSync(f, 'utf8')))).toEqual([]);
    const opt = read('native/optional.ts');
    for (const lib of ['expo-blur', 'expo-image', 'react-native-gesture-handler'])
      expect(opt).toMatch(new RegExp(`require\\('${lib}'\\)`));
    // each require sits behind nativeHas(...)
    expect(
      opt.match(/if \(!nativeHas\('(haptics|blur|image|gestures)'\)\) return null;/g),
    ).toHaveLength(4);
    const pkg = readFileSync(join(import.meta.dirname, '../package.json'), 'utf8');
    for (const lib of [
      'expo-haptics',
      'expo-blur',
      'expo-image',
      'react-native-gesture-handler',
      'react-native-reanimated',
    ])
      expect(pkg).toContain(`"${lib}"`);
  });
  it('a binary without the native half: everything reports off and the fallbacks draw', async () => {
    const opt = await import('../src/native/optional');
    opt.resetNative();
    expect(opt.nativeReport()).toEqual({
      haptics: false,
      blur: false,
      image: false,
      gestures: false,
      reanimated: false,
    });
    expect(opt.blurView()).toBeNull();
    expect(opt.expoImage()).toBeNull();
    expect(opt.gestureRoot()).toBeNull();
    expect(opt.hapticEngine()).toBeNull();
    expect(read('App.tsx')).toMatch(
      /return GestureRoot \? <GestureRoot style=\{s\.root\}>\{app\}<\/GestureRoot> : app;/,
    );
    expect(read('account/TabBar.tsx')).toMatch(/\{Blur && <Blur intensity=\{70\}/);
    expect(read('shop/ui.tsx')).toMatch(/ExpoImg \? \(/);
  });
});
