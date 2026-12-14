import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentRow, OpenItem, ProductCard, ProductsResponse } from '@mygronext/shared';
import { NEW_LOGIN_ABROAD, shipmentHead } from '@mygronext/shared';
import { flatten, rnMock } from './rn-shim';

vi.mock('expo-notifications', async () => (await import('./rn-shim')).notificationsMock());
// Plan 15: the Alerts settings reach the push provider, which reads the build's extra.
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: {} } } }));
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

const client = await import('../src/api/client');
const m = await import('../src/account/model');
const ps = await import('../src/account/PeriodSheet');
const ds = await import('../src/account/DocumentsScreen');
const hs = await import('../src/account/HomeScreen');
const gs = await import('../src/account/GroNextSlides');
const nb = await import('../src/account/NewLoginBanner');
const ac = await import('../src/account/AccountScreen');
const rs = await import('../src/account/ReportScreen');
const ui = await import('../src/account/ui');
const uq = await import('../src/account/useAccountQuery');
const ss = await import('../src/shop/ShopScreens');
const shopUi = await import('../src/shop/ui');
const ri = await import('../src/account/RecentInvoices');
const hp = await import('../src/account/HowToPay');

const TODAY = '2026-11-20';

/** Composites with hooks stay leaves; every other composite is called, so its text shows. */
const LEAVES = new Set<unknown>([shopUi.Photo, shopUi.ClampedName, shopUi.SpecText]);
interface El {
  type: unknown;
  props: Record<string, unknown> & { children?: unknown };
}
function expand(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(expand);
  if (!node || typeof node !== 'object' || !('props' in node)) return node;
  const el = node as El;
  if (typeof el.type === 'function' && !LEAVES.has(el.type))
    return expand((el.type as (p: object) => unknown)(el.props));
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
const textOf = (node: unknown): string => {
  const parts: string[] = [];
  const go = (n: unknown) => {
    if (typeof n === 'string' || typeof n === 'number') parts.push(String(n));
    else if (Array.isArray(n)) n.forEach(go);
    else if (n && typeof n === 'object' && 'props' in n) go((n as El).props.children);
  };
  go(node);
  return parts.join('');
};
const render = (c: unknown, props: object): unknown =>
  expand(createElement(c as never, props as never) as ReactElement);
const press = (e: El | undefined) => (e?.props['onPress'] as () => void)();
const byText = (tree: unknown, text: string) =>
  all(tree).find((e) => e.props['accessibilityRole'] === 'button' && textOf(e) === text) ??
  all(tree).find((e) => e.props['accessibilityRole'] === 'link' && textOf(e) === text);
const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');

describe('period sheet (Ruling 212)', () => {
  it('types dd-mm-yyyy on the number pad and reads only real days', () => {
    expect(m.maskDmy('0')).toBe('0');
    expect(m.maskDmy('0104')).toBe('01-04');
    expect(m.maskDmy('01042026')).toBe('01-04-2026');
    expect(m.maskDmy('01-04-20261')).toBe('01-04-2026');
    expect(m.maskDmy('ab01x0')).toBe('01-0');
    expect(m.parseDmy('01-04-2026')).toBe('2026-04-01');
    expect(m.parseDmy('31-02-2026')).toBeNull();
    expect(m.parseDmy('01-04-20')).toBeNull();
  });

  it("checks a typed period with the web's words", () => {
    const p = (f: string, t: string, until: 'today' | 'yesterday' = 'yesterday', apply = false) =>
      m.typedPeriodProblem(f, t, TODAY, until, apply);
    expect(p('01-04-2026', '19-11-2026')).toBe('');
    expect(p('15-03-2026', '19-11-2026')).toBe('Statement starts 01-04-2026.');
    expect(p('01-04-2026', '20-11-2026')).toBe('Choose a date up to yesterday, 19-11-2026.');
    expect(p('01-04-2026', '20-11-2026', 'today')).toBe('');
    expect(p('01-04-2026', '21-11-2026', 'today')).toBe('Choose a date up to today, 20-11-2026.');
    expect(p('10-11-2026', '01-11-2026')).toBe('Choose a start date on or before the end date.');
    expect(p('31-02-2026', '01-11-2026')).toBe('Enter dates as dd-mm-yyyy.');
    // an unfinished field is said only on Apply
    expect(p('01-04', '19-11-2026')).toBe('');
    expect(p('01-04', '19-11-2026', 'yesterday', true)).toBe('Enter both dates.');
  });

  it('presets are held inside the window; one wholly before the data start is dropped', () => {
    // 15-04-2026: last month (March) and last financial year are before DATA_START.
    expect(m.periodChoices('2026-04-15', 'yesterday')).toEqual([
      { label: 'This month', range: { from: '2026-04-01', to: '2026-04-14' } },
      { label: 'This quarter', range: { from: '2026-04-01', to: '2026-04-14' } },
      { label: 'This financial year', range: { from: '2026-04-01', to: '2026-04-14' } },
    ]);
    expect(m.periodChoices(TODAY, 'today').map((x) => x.label)).toEqual([
      'This month',
      'Last month',
      'This quarter',
      'This financial year',
    ]);
  });

  const props = (over: object = {}) => ({
    value: { from: '2026-04-01', to: '2026-11-19' },
    open: false,
    choices: m.periodChoices(TODAY, 'yesterday'),
    from: '01-04-2026',
    to: '19-11-2026',
    min: '2026-04-01',
    problem: '',
    onToggle: vi.fn(),
    onPreset: vi.fn(),
    onFrom: vi.fn(),
    onTo: vi.fn(),
    onCancel: vi.fn(),
    onApply: vi.fn(),
    ...over,
  });

  it('closed: one button with the period', () => {
    const tree = render(ps.PeriodSheetView, props());
    const btn = all(tree).find((e) => e.props['accessibilityRole'] === 'button');
    expect(btn?.props['accessibilityLabel']).toBe('Period, 01-04-2026 – 19-11-2026. Change');
    expect(btn?.props['accessibilityState']).toEqual({ expanded: false });
    expect(all(tree).filter((e) => e.type === 'TextInput')).toHaveLength(0);
  });

  it('open in place: presets, two number-pad fields, the hint, the problem, Cancel and Apply', () => {
    const p = props({ open: true, problem: 'Statement starts 01-04-2026.' });
    const tree = render(ps.PeriodSheetView, p);
    const text = textOf(tree);
    expect(text).toContain('Dates go back to 01-04-2026.');
    expect(text).toContain('Statement starts 01-04-2026.');
    const inputs = all(tree).filter((e) => e.type === 'TextInput');
    expect(inputs.map((x) => x.props['keyboardType'])).toEqual(['number-pad', 'number-pad']);
    expect(inputs.map((x) => x.props['accessibilityLabel'])).toEqual([
      'From, dd-mm-yyyy',
      'To, dd-mm-yyyy',
    ]);
    // the typed period matches "This financial year", so that preset is the selected one
    const fy = all(tree).find(
      (e) => e.props['accessibilityLabel'] === 'This financial year' && e.type === 'Pressable',
    );
    expect(fy?.props['accessibilityState']).toEqual({ selected: true });
    press(fy);
    expect(p.onPreset).toHaveBeenCalledWith({ from: '2026-04-01', to: '2026-11-19' });
    press(byText(tree, 'Apply'));
    expect(p.onApply).toHaveBeenCalled();
    press(byText(tree, 'Cancel'));
    expect(p.onCancel).toHaveBeenCalled();
    expect(all(tree).some((e) => e.props['accessibilityRole'] === 'alert')).toBe(true);
  });

  it('documents run to today; no native date picker (Ruling 399: no ledger period)', () => {
    expect(src('account/DocumentsScreen.tsx')).toMatch(/<PeriodPicker[^>]*until="today"/);
    expect(src('account/PeriodSheet.tsx')).not.toMatch(/datetimepicker|DatePicker/);
  });
});

const doc = (over: Partial<DocumentRow> = {}): DocumentRow => ({
  id: '3a0e8f0a-0f4b-4a54-9d0f-1a2b3c4d5e6f',
  code: 'IN',
  number: '250012',
  date: '2026-11-02',
  dueOn: '2026-12-02',
  total: '11800.00',
  cancelled: false,
  pdf: true,
  status: 'due',
  ...over,
});

describe('documents (Ruling 213)', () => {
  it('an invoice row shows its due date (Ruling 433: in its one status chip); a credit note has none', () => {
    expect(textOf(render(ds.DocRow, { x: doc(), today: TODAY, mayPdf: false }))).toContain(
      'Due 02-12',
    );
    const cn = render(ds.DocRow, {
      x: doc({ code: 'CN', dueOn: null, status: 'credit' }),
      today: TODAY,
      mayPdf: false,
    });
    expect(textOf(cn)).not.toContain('Due ');
  });

  it('owner 27-11: a row names its first line with its photo; none without a preview', () => {
    const PH = '7b7b7b7b-0000-4000-8000-0000000000aa';
    const x = doc({
      preview: { name: 'Nova Book 14', photoId: PH, productId: null, lines: 3 },
    });
    const tree = render(ds.DocRow, { x, today: TODAY, mayPdf: false });
    expect(textOf(tree)).toContain('Nova Book 14 +2 more');
    expect(all(tree).some((e) => e.type === shopUi.Photo && e.props['id'] === PH)).toBe(true);
    const plain = render(ds.DocRow, { x: doc(), today: TODAY, mayPdf: false });
    expect(all(plain).some((e) => e.type === shopUi.Photo)).toBe(false);
  });

  it('owner 27-11: Recent invoices on Outstanding: live invoices only, what they were for', () => {
    const tree = render(ri.RecentInvoicesView, {
      items: [
        doc({ preview: { name: 'Nova Book 14', photoId: null, productId: null, lines: 1 } }),
        doc({ id: '3a0e8f0a-0f4b-4a54-9d0f-1a2b3c4d5e70', number: '250013', cancelled: true }),
      ],
      onAll: vi.fn(),
    });
    const t = textOf(tree);
    expect(t).toContain('IN 250012');
    expect(t).toContain('Nova Book 14');
    expect(t).not.toContain('250013');
    expect(render(ri.RecentInvoicesView, { items: [], onAll: vi.fn() })).toBeNull();
  });

  it("owner 27-11: How to pay in words only without the firm's account; no made-up number", () => {
    const t = textOf(render(hp.HowToPayGeneral, { payTo: null }));
    expect(t).toContain('Bank transfer');
    expect(t).toContain('UPI');
    expect(t).toContain('Call GroNext');
    expect(t).not.toMatch(/\d{6,}/);
    expect(t).not.toMatch(/Pay now/i);
    expect(render(hp.HowToPayGeneral, { payTo: { upiId: 'gronext@bank' } })).toBeNull();
  });

  it('PDF roles: the control on a row with a PDF, plain text on one without; others nothing', () => {
    const withPdf = render(ds.DocRow, { x: doc(), today: TODAY, mayPdf: true });
    expect(all(withPdf).filter((e) => e.type === 'PdfButton')).toHaveLength(1);
    const noPdf = render(ds.DocRow, { x: doc({ pdf: false }), today: TODAY, mayPdf: true });
    expect(all(noPdf).filter((e) => e.type === 'PdfButton')).toHaveLength(0);
    expect(textOf(noPdf)).toContain('PDF not available yet');
    // text, not a control
    const note = all(noPdf).find((e) => textOf(e) === 'PDF not available yet');
    expect(note?.type).toBe('Text');
    expect(note?.props['onPress']).toBeUndefined();
    const viewer = render(ds.DocRow, { x: doc({ pdf: false }), today: TODAY, mayPdf: false });
    expect(textOf(viewer)).not.toContain('PDF');
  });

  it('search by number: letters, digits, / and - only, said under the field', () => {
    expect(m.docTermOk('')).toBe(true);
    expect(m.docTermOk('IN/25-001')).toBe(true);
    expect(m.docTermOk('25 001')).toBe(false);
    expect(m.docTermOk('x'.repeat(21))).toBe(false);
    const onText = vi.fn();
    const bad = render(ds.DocSearch, { text: '25#1', onText });
    expect(textOf(bad)).toContain('Use letters, numbers, / or - only.');
    press(all(bad).find((e) => e.props['accessibilityLabel'] === 'Clear search'));
    expect(onText).toHaveBeenCalledWith('');
    const ok = render(ds.DocSearch, { text: '250012', onText });
    expect(textOf(ok)).not.toContain('Use letters');
    const empty = render(ds.DocSearch, { text: '', onText });
    expect(all(empty).some((e) => e.props['accessibilityLabel'] === 'Clear search')).toBe(false);
  });

  it('the list path carries the number; sent 300 ms after the last key', () => {
    const range = { from: '2026-04-01', to: TODAY };
    expect(m.documentsPath(null, range, null, undefined, '250012')).toBe(
      '/documents?from=2026-04-01&to=2026-11-20&q=250012',
    );
    expect(m.documentsPath('IN', range, 'due', 'c1', 'A/1')).toBe(
      '/documents?type=IN&from=2026-04-01&to=2026-11-20&q=A%2F1&status=due&cursor=c1',
    );
    expect(ds.DOC_SEARCH_MS).toBe(300);
    const s = src('account/DocumentsScreen.tsx');
    expect(s).toMatch(/setTimeout\(\(\) => setSearch\(term\), DOC_SEARCH_MS\)/);
    expect(s).toMatch(/if \(!termOk\) return;/);
    expect(s).toMatch(/initialQuery = ''/);
  });
});

const card = (over: Partial<ProductCard> = {}): ProductCard => ({
  specLine: null,
  id: '7b0e8f0a-0f4b-4a54-9d0f-1a2b3c4d5e6f',
  name: 'Nova Book 14',
  brand: 'Nova',
  model: 'NB14',
  photo: null,
  isNew: false,
  bundle: null,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
  ...over,
});

describe('Find document (Ruling 214)', () => {
  const data: ProductsResponse['data'] = {
    items: [],
    nextCursor: null,
    total: 0,
    facets: { brands: [], categories: [], groups: [] },
  };
  const props = (q: string, over: object = {}) => ({
    role: 'viewer',
    query: { q },
    data,
    items: [] as ProductCard[],
    onQuery: vi.fn(),
    onFilters: vi.fn(),
    sort: 'relevance',
    onSort: vi.fn(),
    priceOrderOff: false,
    refusedNote: false,
    next: null,
    moreBusy: false,
    moreError: '',
    onMore: vi.fn(),
    onOpen: vi.fn(),
    ...over,
  });

  it('a number-like term offers "Find document <n>", which opens Documents searched', () => {
    const onFindDocument = vi.fn();
    const tree = render(ss.ProductListView, props('250012', { onFindDocument }));
    expect(textOf(tree)).toContain('Looking for a document with this number?');
    press(byText(tree, 'Find document 250012'));
    expect(onFindDocument).toHaveBeenCalledWith('250012');
  });

  it('no offer for words, short numbers, or without the callback', () => {
    const onFindDocument = vi.fn();
    for (const q of ['laptop', '1234', 'NB14-I5'])
      expect(textOf(render(ss.ProductListView, props(q, { onFindDocument })))).not.toContain(
        'Find document',
      );
    expect(textOf(render(ss.ProductListView, props('250012', { items: [card()] })))).not.toContain(
      'Find document',
    );
  });

  it('the Shop tab passes it down; a document notice opens Documents searched for its number', () => {
    expect(src('shop/ShopTab.tsx')).toMatch(/findDocument,\n\s+search: openSearch,/);
    expect(src('shop/ShopScreens.tsx')).toMatch(/onFindDocument=\{nav\.findDocument\}/);
    const home = src('Home.tsx');
    expect(home).toMatch(/l\.page === 'documents'\) \{[\s\S]*findDocument\(r\.number, r\.note\)/);
    expect(home).toMatch(/findDocument=\{findDocument\}/);
    expect(home).toMatch(/key=\{docQuery\.n\}[\s\S]*?initialQuery=\{docQuery\.q\}/);
  });
});

const item = (over: Partial<OpenItem> = {}): OpenItem => ({
  id: '5a0e8f0a-0f4b-4a54-9d0f-1a2b3c4d5e6f',
  kind: 'document',
  code: 'IN',
  number: '250012',
  postedOn: '2026-10-02',
  dueOn: '2026-11-25',
  overdueDays: null,
  amount: '11800.00',
  open: '11800.00',
  cheque: null,
  ...over,
});

describe('Home parity (Ruling 215)', () => {
  const due = (i: OpenItem) =>
    textOf(render(hs.DueCard, { item: i, today: TODAY, onPress: vi.fn() }));

  it("due cards read as the web's: still open of, due, before", () => {
    // one shape: the date always, the part-paid note after it
    expect(due(item({ open: '5000.00' }))).toMatch(/due 25-11-2026 · still open of +₹11,800\.00/);
    expect(due(item())).toContain('due 25-11-2026');
    expect(due(item({ dueOn: null }))).toContain('before 02-10-2026');
  });

  it('review P1 point 7: no documents modules on Home; one account card with the oldest bills', () => {
    const s = src('account/HomeScreen.tsx');
    expect(s).not.toMatch(/mayLedger|>Statement<|\/ledger|go\('ledger'\)/);
    expect(s).not.toMatch(/RecentDocuments|Your documents this month|\/documents\?from=/);
    expect(s).not.toMatch(/title="Open bills"/);
    expect(s).toMatch(/\.slice\(0, HOME_BILLS\)/);
    expect(hs.HOME_BILLS).toBe(3);
    expect(s.indexOf('<CatalogueRails')).toBeLessThan(s.indexOf('<RecentRows'));
    expect(s.indexOf('<RecentRows')).toBeLessThan(s.indexOf('<CatalogueBrands'));
    expect(s.indexOf('<CatalogueBrands')).toBeLessThan(s.indexOf('<ReceivableCard'));
    expect(s.indexOf('<TeamSheet')).toBeLessThan(s.indexOf('<GroNextSlides />'));
  });

  it('"From GroNext": the portal slides only, nothing when there are none', () => {
    expect(render(gs.GroNextSlidesView, { slides: [] })).toBeNull();
    const tree = render(gs.GroNextSlidesView, {
      slides: [{ uri: 'https://my.gronext.in/slides/a.webp', alt: 'Nova laptops' }],
    });
    expect(textOf(tree)).toContain('From GroNext');
    const img = all(tree).find((e) => e.type === 'Image');
    expect(img?.props['accessibilityLabel']).toBe('Nova laptops');
    expect(img?.props['source']).toEqual({ uri: 'https://my.gronext.in/slides/a.webp' });
    // never the bundled login pictures
    expect(src('account/GroNextSlides.tsx')).not.toMatch(/BUNDLED|\.webp'/);
  });
});

describe('new-login banner (Ruling 216)', () => {
  beforeEach(() => {
    api.apiDelete.mockReset();
    api.apiPost.mockReset();
  });

  it('two answers under the words', () => {
    const onOut = vi.fn();
    const onMe = vi.fn();
    const tree = render(nb.NewLoginBannerView, {
      label: 'Chrome on Windows',
      busy: false,
      error: '',
      onOut,
      onMe,
    });
    expect(textOf(tree)).toContain('New login on Chrome on Windows.');
    press(byText(tree, 'Not you? Log it out'));
    expect(onOut).toHaveBeenCalled();
    press(byText(tree, 'It was me'));
    expect(onMe).toHaveBeenCalled();
    const failed = render(nb.NewLoginBannerView, {
      label: 'x',
      busy: false,
      error: nb.NEW_LOGIN_FAILED,
      onOut,
      onMe,
    });
    expect(textOf(failed)).toContain('That did not go through. Try again.');
  });

  it('owner 11-12-2026 ("the color!!!"): a white card, a muted time, "It was me" quiet, log out in red; no cream, no teal', () => {
    const tree = render(nb.NewLoginBannerView, {
      label: 'Unknown device',
      at: new Date().toISOString(),
      busy: false,
      error: '',
      onOut: vi.fn(),
      onMe: vi.fn(),
    });
    expect(textOf(tree)).toMatch(/Today, \d{1,2}:\d{2} (am|pm)/);
    const card = flatten((tree as El).props['style'] as never);
    expect(card['backgroundColor']).toBe('#FFFFFF');
    const pressables = all(tree).filter((e) => e.type === 'Pressable');
    const look = (e: El | undefined) =>
      flatten((e?.props['style'] as (s: { pressed: boolean }) => never)({ pressed: false }));
    const [me, out] = pressables;
    expect(textOf(me)).toBe('It was me');
    expect(look(me)['backgroundColor']).toBe('#FFFFFF');
    expect(textOf(out)).toBe('Not you? Log it out');
    expect(look(out)['borderColor']).toBe('#B42318');
    expect(look(out)['backgroundColor']).toBe('#FFFFFF');
    const code = src('account/NewLoginBanner.tsx');
    expect(code).not.toMatch(/noteBg|noteEdge|btnPrimary|t\.link/);
    expect(code).toMatch(/borderColor: t\.red700/);
  });

  it('Ruling 511: an unnamed device reads "another device"', () => {
    const tree = render(nb.NewLoginBannerView, {
      label: 'Unknown device',
      busy: false,
      error: '',
      onOut: vi.fn(),
      onMe: vi.fn(),
    });
    expect(textOf(tree)).toContain('New login on another device.');
    expect(textOf(tree)).not.toContain('Unknown');
  });

  it('log it out deletes the device, it was me acknowledges it; then /me again', async () => {
    const reload = vi.fn(async () => undefined);
    api.apiDelete.mockResolvedValue(undefined);
    expect(await nb.answerNewLogin('d1', 'out', reload)).toBe('');
    expect(api.apiDelete).toHaveBeenCalledWith('/me/devices/d1');
    api.apiPost.mockResolvedValue({});
    expect(await nb.answerNewLogin('d1', 'me', reload)).toBe('');
    expect(api.apiPost.mock.calls[0]?.[0]).toBe('/me/devices/d1/ack');
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('a failure says so and keeps the banner; a 404 (already answered) just reloads', async () => {
    const reload = vi.fn(async () => undefined);
    api.apiDelete.mockRejectedValue(new client.ApiError('network', 0));
    expect(await nb.answerNewLogin('d1', 'out', reload)).toBe(
      'That did not go through. Try again.',
    );
    expect(reload).not.toHaveBeenCalled();
    api.apiPost.mockRejectedValue(new client.ApiError('not_found', 404));
    expect(await nb.answerNewLogin('d1', 'me', reload)).toBe('');
    expect(reload).toHaveBeenCalledTimes(1);
    // Ruling 514: abroad, "It was me" is refused; say where it can be done, keep the banner.
    reload.mockClear();
    api.apiPost.mockRejectedValue(new client.ApiError('region_blocked', 403));
    expect(await nb.answerNewLogin('d1', 'me', reload)).toBe(NEW_LOGIN_ABROAD);
    expect(reload).not.toHaveBeenCalled();
    expect(src('Home.tsx')).toMatch(
      /<NewLoginBanner device=\{me\.newDevice\} reload=\{reload\} \/>/,
    );
    // Ruling 555: a notice for about 8 s, then marked seen on the server; expired ones never show
    const banner = src('account/NewLoginBanner.tsx');
    expect(banner).toMatch(/NEW_LOGIN_TOAST_MS/);
    expect(banner).toMatch(/\/seen`/);
    expect(banner).toMatch(/newLoginAlertOpen\(device\.at\)/);
  });
});

describe('The You page list (Ruling 348; was the Account shortcuts, Ruling 217)', () => {
  it('review P1 point 59: Message settings while messages are on, Devices, Report a problem', () => {
    expect(ac.youLinks(true).map((x) => x.label)).toEqual([
      'Message settings',
      'Devices',
      'Report a problem',
    ]);
    expect(ac.youLinks(false).map((x) => x.label)).toEqual(['Devices', 'Report a problem']);
    // no repeats of the band, the strip or Log out (it is the page's last row)
    for (const on of [true, false])
      for (const x of ac.youLinks(on))
        expect([
          'Call GroNext',
          'Switch firm',
          'Switch store',
          'Log out',
          'Documents',
        ]).not.toContain(x.label);
    expect(ac.LOGOUT_LINK.label).toBe('Log out');
  });

  it('each row is a 44pt target that calls back with its key', () => {
    const onPick = vi.fn();
    const tree = render(ac.YouLinkList, { items: [...ac.youLinks(true), ac.LOGOUT_LINK], onPick });
    const rows = all(tree).filter((e) => e.type === 'Pressable');
    expect(rows).toHaveLength(4);
    for (const p of rows)
      expect(flatten(p.props['style'] as never)['minHeight']).toBeGreaterThanOrEqual(44);
    press(rows[1]);
    expect(onPick).toHaveBeenLastCalledWith('devices');
    press(rows[3]);
    expect(onPick).toHaveBeenLastCalledWith('logout');
    // Ruling 452 (amends 430, owner 26-11 "looks like AI slop"): the words and a chevron, no
    // tinted icon circle; a hairline above every row but the first
    for (const p of rows) {
      expect(all(p).some((e) => flatten(e.props['style'] as never)['borderRadius'] === 16)).toBe(
        false,
      );
      expect(
        all(p).some((e) => flatten(e.props['style'] as never)['backgroundColor'] === '#FFF0C7'),
      ).toBe(false);
    }
    const s = src('account/AccountScreen.tsx');
    expect(s).toMatch(/scroll\.current\?\.scrollTo\(\{ y: devicesAt\.current/);
    // Ruling 446 (amends 433(i)): the switch is the Business Partner card under the hello
    // (2+ only); Log out stands alone at the foot
    expect(s).toMatch(/\{onSwitchFirm && <PartnerCard me=\{me\} onPress=\{onSwitchFirm\} \/>\}/);
    expect(s).not.toMatch(/switchFirmLink/);
    expect(src('Home.tsx')).toMatch(/onSwitchFirm=\{multiFirm \? /);
    // Owner 28-11 ("Logout button not needed over here, do like Amazon"): no Log out row at the
    // bottom of You; it sits in Devices, beside "Log out all devices"
    expect(s).not.toMatch(/items=\{\[LOGOUT_LINK\]\}/);
    expect(s).toMatch(
      /<Devices\s+onAllOut=\{onAllOut\}\s+\{\.\.\.\(onLogout \? \{ onLogout \} : \{\}\)\}/,
    );
    const dev = s.slice(s.indexOf('function Devices('), s.indexOf('export type LinkKey'));
    expect(dev.indexOf('<Text style={a.actText}>Log out</Text>')).toBeGreaterThan(0);
    expect(dev.indexOf('<Text style={a.actText}>Log out</Text>')).toBeLessThan(
      dev.indexOf('Log out all devices'),
    );
  });
});

describe('small parity fixes (Ruling 218)', () => {
  it('the stale note says when the figures were last updated', () => {
    expect(ui.staleText(undefined)).toBe('Your account figures are being refreshed.');
    expect(ui.staleText('2026-11-20T04:35:00Z')).toBe(
      'Your account figures are being refreshed. They were last updated 20-11-2026 10:05.',
    );
    const q = { state: 'stale', asOf: '2026-11-20T04:35:00Z', retry: vi.fn() } as const;
    expect(textOf(render(ui.Notice, { q }))).toContain('They were last updated 20-11-2026 10:05.');
    expect(
      uq.staleAsOf(
        new client.ApiError('data_stale', 503, 'r', 'm', { asOf: '2026-11-20T04:35:00Z' } as never),
      ),
    ).toBe('2026-11-20T04:35:00Z');
    expect(uq.staleAsOf(new client.ApiError('data_stale', 503))).toBeUndefined();
  });

  it("Report's failed list has Try again", () => {
    const onRetry = vi.fn();
    const tree = render(rs.ReportListFailed, { onRetry });
    expect(textOf(tree)).toContain('Your reports could not be loaded.');
    press(byText(tree, 'Try again'));
    expect(onRetry).toHaveBeenCalled();
    expect(src('account/ReportScreen.tsx')).toMatch(
      /<ReportListFailed onRetry=\{list\.retry\} \/>/,
    );
  });

  it('the offers help card asks "Questions on an offer?"', () => {
    expect(src('shop/OffersScreens.tsx')).toMatch(/<HelpCard lead="Questions on an offer\?" \/>/);
  });
});

const dd = await import('../src/account/DocumentDetail');

describe('delivery on the invoice and document detail (Rulings 345, 346)', () => {
  const delivered = {
    state: 'delivered' as const,
    dispatchedOn: '2026-11-18',
    outForDeliveryOn: null,
    deliveredOn: '2026-11-19',
    lrNumber: 'LR-77',
    lrDate: '2026-11-18',
    transporter: 'Mark Express Pvt Ltd',
    ownVehicle: false,
    vehicleNumber: null,
    ewayBillNumber: '602223636020',
    ewayBillDate: '2026-11-17',
  };

  it('an invoice row carries a short delivery chip; none before dispatch or on a CN', () => {
    expect(
      textOf(render(ds.DocRow, { x: doc({ delivery: delivered }), today: TODAY, mayPdf: false })),
    ).toContain('Delivered 19-11');
    const own = { ...delivered, state: 'dispatched' as const, deliveredOn: null };
    expect(
      textOf(render(ds.DocRow, { x: doc({ delivery: own }), today: TODAY, mayPdf: false })),
    ).toContain('Dispatched 18-11');
    const none = {
      ...delivered,
      state: 'invoiced' as const,
      dispatchedOn: null,
      deliveredOn: null,
    };
    expect(
      textOf(render(ds.DocRow, { x: doc({ delivery: none }), today: TODAY, mayPdf: false })),
    ).not.toMatch(/Dispatched|Delivered|Out for/);
    const cn = doc({ code: 'CN', dueOn: null, status: 'credit', delivery: delivered });
    expect(textOf(render(ds.DocRow, { x: cn, today: TODAY, mayPdf: false }))).not.toContain(
      'Delivered',
    );
  });

  it('the tracker: past steps only, and every dispatch detail Xcelerate holds', () => {
    const text = textOf(render(dd.DeliveryTrack, { date: '2026-11-17', delivery: delivered }));
    for (const w of [
      'Invoiced',
      'Dispatched',
      'Out for delivery',
      'Delivered',
      '19-11-2026',
      'Dispatch details',
      'Mark Express Pvt Ltd',
      'LR-77',
      'E-way bill number',
      '602223636020',
    ])
      expect(text).toContain(w);
    expect(text).not.toMatch(/expected|arriv|estimat/i);
    const own = {
      ...delivered,
      state: 'dispatched' as const,
      deliveredOn: null,
      transporter: null,
      ownVehicle: true,
      vehicleNumber: 'GJ05CU1767',
      lrNumber: null,
      lrDate: null,
    };
    const t2 = textOf(render(dd.DeliveryTrack, { date: '2026-11-17', delivery: own }));
    expect(t2).toContain('GroNext vehicle');
    expect(t2).toContain('GJ 05 CU 1767');
    // Ruling 351: the bar names every stage; one not reached is grey, says "not yet" to a
    // screen reader and never carries a date (no expected day, Ruling 92).
    const tree = render(dd.DeliveryTrack, { date: '2026-11-17', delivery: own });
    const stages = all(tree)
      .map((e) => e.props['accessibilityLabel'])
      .filter(
        (l): l is string =>
          typeof l === 'string' && /^(Invoiced|Dispatched|Out for|Delivered)/.test(l),
      );
    expect(stages).toEqual([
      'Invoiced 17-11-2026',
      'Dispatched 18-11-2026',
      'Out for delivery, not yet',
      'Delivered, not yet',
    ]);
    // the stage reached is the items box's heading (owner 27-11), not the tracker's
    expect(textOf(render(dd.ShipmentHeader, { head: shipmentHead('2026-11-17', own) }))).toBe(
      'Dispatched 18 NovemberSent with GroNext vehicle',
    );
    // Only a delivered day: no dispatch facts block, the headline says it.
    const bare = {
      ...delivered,
      dispatchedOn: null,
      lrNumber: null,
      lrDate: null,
      transporter: null,
      ewayBillNumber: null,
      ewayBillDate: null,
    };
    const t3 = textOf(render(dd.DeliveryTrack, { date: '2026-11-17', delivery: bare }));
    expect(t3).toMatch(/^Invoiced17-11-2026/);
    expect(t3).not.toContain('Dispatch details');
  });

  it('a line links to its product only when there is one and the shop is open', () => {
    const line = {
      name: 'Synth TV 43',
      itemCode: 'TV-43',
      model: 'ST-43X',
      productId: '00000000-0000-4000-8000-000000000001',
      units: '2',
      rate: '4000.00',
      discountPct: '5',
      taxable: '7600.00',
      gstPct: '18',
      gstAmount: '1368.00',
      lineTotal: '8968.00',
    };
    const open = vi.fn();
    const linked = render(dd.LineRow, { line, openProduct: open });
    expect(textOf(linked)).toContain('2 × ₹4,000.00 · 5% off');
    expect(textOf(linked)).toContain('Model ST-43X · TV-43');
    expect(textOf(linked)).toContain('GST 18% ₹1,368.00');
    const link = all(linked).find((e) => e.props['accessibilityRole'] === 'link');
    (link?.props['onPress'] as () => void)();
    expect(open).toHaveBeenCalledWith(line.productId);
    const plain = render(dd.LineRow, { line: { ...line, productId: null }, openProduct: open });
    expect(all(plain).some((e) => e.props['accessibilityRole'] === 'link')).toBe(false);
  });

  it('Ruling 351: photo, Buy it again only with onBuy and a catalogue item', () => {
    const line = {
      name: 'Synth TV 43',
      itemCode: 'TV-43',
      model: 'ST-43X',
      productId: '00000000-0000-4000-8000-000000000001',
      photoId: '00000000-0000-4000-8000-0000000000a1',
      units: '2',
      rate: '4000.00',
      discountPct: '0',
      taxable: '8000.00',
      gstPct: '18',
      gstAmount: '1440.00',
      lineTotal: '9440.00',
    };
    const onBuy = vi.fn();
    const tree = render(dd.LineRow, {
      line,
      onBuy,
      buyMsg: { ok: true, text: '2 added to your cart' },
    });
    const photo = all(tree).find((e) => e.type === shopUi.Photo);
    expect(photo?.props['id']).toBe(line.photoId);
    press(all(tree).find((e) => e.props['accessibilityLabel'] === 'Buy Synth TV 43 again'));
    expect(onBuy).toHaveBeenCalledWith(line);
    expect(textOf(tree)).toContain('2 added to your cart');
    for (const props of [
      { line },
      { line: { ...line, productId: null }, onBuy },
      { line: { ...line, units: '-1' }, onBuy },
    ])
      expect(textOf(render(dd.LineRow, props))).not.toContain('Buy it again');
  });

  it('Ruling 351: payment, ship-to, related documents and help boxes', () => {
    const pay = textOf(
      render(dd.PaymentBox, {
        pay: {
          title: 'Payment',
          rows: [
            { label: 'Invoice amount', value: '₹11,800.00' },
            { label: 'Still due', value: '₹5,000.00', strong: true },
          ],
          badge: { tone: 'overdue', text: 'Overdue 18 days' },
        },
      }),
    );
    expect(pay).toContain('Still due₹5,000.00');
    expect(pay).toContain('Overdue by 18 days');
    const to = textOf(
      render(dd.ShipToBox, {
        shipTo: { lines: ['Plot 9, GIDC', 'SURAT – 394221'], source: 'document' },
        firmName: 'Synth Traders',
        code: 'IN',
      }),
    );
    expect(to).toMatch(/^Delivered toSynth TradersPlot 9, GIDC/);
    const dflt = textOf(
      render(dd.ShipToBox, {
        shipTo: { lines: ['12 Main Road'], source: 'default' },
        firmName: 'Synth Traders',
        code: 'IN',
      }),
    );
    expect(dflt).toMatch(/^Your delivery address/);
    // Owner 23-11-2026: a goods return is collected from the dealer; a credit note is not delivered.
    const box = (code: 'IN' | 'CN' | 'GR', source: 'document' | 'default') =>
      render(dd.ShipToBox, {
        shipTo: { lines: ['12 Main Road'], source },
        firmName: 'Synth Traders',
        code,
      });
    for (const source of ['document', 'default'] as const) {
      const gr = box('GR', source) as { props: Record<string, unknown> };
      expect(textOf(gr)).toMatch(/^Pickup addressSynth Traders/);
      expect(gr.props['accessibilityLabel']).toBe('Pickup address');
      const cn = box('CN', source) as { props: Record<string, unknown> };
      expect(textOf(cn)).toMatch(/^Your addressSynth Traders/);
      expect(cn.props['accessibilityLabel']).toBe('Your address');
    }
    expect(
      (box('IN', 'document') as { props: Record<string, unknown> }).props['accessibilityLabel'],
    ).toBe('Delivered to');
    const onOpen = vi.fn();
    const rel = {
      id: '00000000-0000-4000-8000-0000000000c1',
      code: 'CN' as const,
      number: '9001',
      date: '2026-11-20',
      total: '1180.00',
      cancelled: false,
    };
    const list = render(dd.RelatedList, { related: [rel], onOpen });
    press(all(list).find((e) => e.props['accessibilityLabel'] === 'Open Credit note 9001'));
    expect(onOpen).toHaveBeenCalledWith(rel);
    expect(render(dd.RelatedList, { related: [], onOpen })).toBeNull();
    const onReport = vi.fn();
    const help = render(dd.DocActions, { title: 'Invoice', onReport, callUrl: null });
    press(byText(help, 'Report a problem with this invoice'));
    expect(onReport).toHaveBeenCalled();
    expect(render(dd.DocActions, { title: 'Invoice', callUrl: null })).toBeNull();
  });
});
