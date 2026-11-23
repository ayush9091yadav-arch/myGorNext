import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { rnMock } from './rn-shim';

vi.mock('react-native', () => ({
  ...rnMock(),
  ScrollView: 'ScrollView',
  TextInput: 'TextInput',
  useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Path: 'Path',
  Rect: 'Rect',
  Circle: 'Circle',
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'W',
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));
// The PDF control is tested in pdf.test.ts; here it is a plain host element.
vi.mock('../src/account/PdfButton', () => ({ PdfButton: 'PdfButton' }));

const api = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPut: vi.fn(),
  apiDelete: vi.fn(),
}));
vi.mock('../src/api/client', () => {
  class ApiError extends Error {
    constructor(
      readonly code: string,
      readonly status: number,
      readonly requestId?: string,
      message?: string,
      readonly details?: Record<string, unknown>,
    ) {
      super(message ?? code);
    }
  }
  return {
    ...api,
    ApiError,
    PORTAL_ORIGIN: 'https://my.gronext.in',
    apiUrl: (p: string) => `https://my.gronext.in/v1${p}`,
  };
});

const m = await import('../src/account/model');
const ls = await import('../src/account/LettersScreen');
const sc = await import('../src/security/screens');

// Ruling 401: Letters on the phone. Every letter and brand here is synthetic.
interface El {
  type: unknown;
  props: Record<string, unknown> & { children?: unknown };
}
function expand(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(expand);
  if (!node || typeof node !== 'object' || !('props' in node)) return node;
  const el = node as El;
  if (typeof el.type === 'function') return expand((el.type as (p: object) => unknown)(el.props));
  return { ...el, props: { ...el.props, children: expand(el.props.children) } };
}
function all(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((n) => all(n, out));
  else if (node && typeof node === 'object' && 'props' in node) {
    out.push(node as El);
    all((node as El).props.children, out);
  }
  return out;
}
const render = (c: unknown, props: object): unknown =>
  expand(createElement(c as never, props as never) as ReactElement);
const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');

const L = (n: number, over: Record<string, unknown> = {}) => ({
  id: `4e000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  kind: 'price_change' as const,
  brand: 'Synthobrand' as string | null,
  brandCode: 'SYB' as string | null,
  title: `Price change ${n}`,
  letterDate: '2026-11-20',
  validTill: '2026-12-31' as string | null,
  older: false,
  unread: false,
  ...over,
});

describe('Letters on the phone (Ruling 401)', () => {
  it('chips filter by kind or brand; current and older are apart', () => {
    const list = [
      L(1),
      L(2, { kind: 'gronext_scheme', brand: null, brandCode: null }),
      L(3, { older: true, validTill: '2026-06-30' }),
    ];
    const all3 = ls.lettersShown(list, {});
    expect(all3.current.map((x) => x.id)).toEqual([L(1).id, L(2).id]);
    expect(all3.older.map((x) => x.id)).toEqual([L(3).id]);
    expect(ls.lettersShown(list, { kind: 'gronext_scheme' }).current).toHaveLength(1);
    expect(ls.lettersShown(list, { brand: 'SYB' }).current.map((x) => x.id)).toEqual([L(1).id]);
  });

  it('a row: the brand tile or the GroNext mark, a dot only for a new current letter', () => {
    const onOpen = vi.fn();
    const row = (l: ReturnType<typeof L>) => {
      const tree = render(ls.LetterRow, { letter: l, onOpen });
      return all(tree).find((e) => e.type === 'Pressable');
    };
    const fresh = row(L(1, { unread: true }));
    expect(String(fresh?.props['accessibilityLabel'])).toBe(
      'New. Price change 1, Price change, Synthobrand, 20-11-2026, Valid till 31-12-2026',
    );
    (fresh?.props['onPress'] as () => void)();
    expect(onOpen).toHaveBeenCalledWith(L(1).id);
    const g = row(
      L(2, { brand: null, brandCode: null, older: true, unread: true, validTill: '2026-01-31' }),
    );
    expect(String(g?.props['accessibilityLabel'])).toBe(
      'Price change 2, Price change, GroNext, 20-11-2026, Ended 31-01-2026',
    );
    expect(
      JSON.stringify(render(ls.LetterRow, { letter: L(2, { brand: null }), onOpen })),
    ).toContain('"G"');
  });

  it('a letter notice opens the letter over You; only Owner and Purchaser have the page', () => {
    const h = src('Home.tsx');
    expect(h).toMatch(/l\.page === 'letter'\) openLetter\(l\.id\)/);
    expect(h).toMatch(/if \(!pages\.includes\('letters'\)\) return;/);
    expect(m.youPagesFor('accounts')).not.toContain('letters');
    expect(sc.protectedScreenFor('letters', null, undefined)).toBeNull();
  });

  it('files go through pdf.ts only (the cache folder), a picture shown from the API with the bearer', () => {
    const s = src('account/LettersScreen.tsx');
    expect(s).not.toMatch(/expo-file-system|expo-sharing|AsyncStorage|SecureStore/);
    expect(s).toMatch(/headers: auth, cache: 'reload'/);
    expect(s).toMatch(/\?as=download/);
    expect(s).toMatch(/recordUsage\('letter_view'/);
  });
});
