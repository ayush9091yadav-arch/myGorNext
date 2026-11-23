import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { can, type DocumentRow, type LedgerLine, type Role as R } from '@mygronext/shared';
import { flatten, rnMock } from './rn-shim';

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
const ls = await import('../src/account/LedgerScreen');
const os = await import('../src/account/OutstandingScreen');
const hs = await import('../src/account/HomeScreen');
const lu = await import('../src/account/lookUpDocument');
const ac = await import('../src/account/AccountScreen');
const rail = await import('../src/ordering/OrdersRail');
const top = await import('../src/home/TopBar');
const shopUi = await import('../src/shop/ui');
const { Role } = await import('@mygronext/shared');
const client = await import('../src/api/client');
const PERMS = (r: R) => can(r, 'documents.pdf');

const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');

/** Composites with hooks stay leaves; every other composite is called, so its text shows. */
const LEAVES = new Set<unknown>([shopUi.Photo]);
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
const line = (over: Partial<LedgerLine> = {}): LedgerLine => ({
  date: '2026-11-02',
  code: 'IN',
  number: '250012',
  narration: '',
  debit: '11800.00',
  credit: '0.00',
  balance: '11800.00',
  cancelled: false,
  ...over,
});
const lineRow = (l: LedgerLine) => ({ kind: 'line' as const, line: l });
const docs = (items: DocumentRow[]) => ({
  data: { items, nextCursor: null },
  asOf: '2026-11-20T04:00:00.000Z',
});

beforeEach(() => api.apiGet.mockReset());

describe('ledger row opens its document (Ruling 349)', () => {
  it('an IN row opens its invoice: found by type and number, the detail shown', async () => {
    const inv = doc();
    api.apiGet.mockResolvedValue(docs([doc({ number: '2500120' }), inv]));
    expect(await ls.lookUpLedgerDocument(line())).toEqual({ doc: inv });
    expect(api.apiGet.mock.calls[0]?.[0]).toBe('/documents?type=IN&q=250012');
  });

  it('a CN row opens its credit note', async () => {
    const cn = doc({ id: '4b1f9f1b-1f5c-4b65-8e1f-2b3c4d5e6f70', code: 'CN', number: '7001' });
    api.apiGet.mockResolvedValue(docs([cn]));
    const x = line({ code: 'CN', number: '7001', debit: '0.00', credit: '500.00' });
    expect(m.ledgerRowOpens(x, true)).toBe(true);
    expect(await ls.lookUpLedgerDocument(x)).toEqual({ doc: cn });
    expect(api.apiGet.mock.calls[0]?.[0]).toBe('/documents?type=CN&q=7001');
  });

  it('a GR row opens too; RCT, JE and rows with no code stay plain', () => {
    expect(m.ledgerRowOpens(line({ code: 'GR' }), true)).toBe(true);
    for (const code of ['RCT', 'JE', null] as const)
      expect(m.ledgerRowOpens(line({ code }), true), String(code)).toBe(false);
  });

  it('a tappable row is a 44pt button with a subtle chevron; a press calls back', () => {
    const onOpen = vi.fn();
    const tree = render(ls.LedgerRowView, { row: lineRow(line()), onMore: vi.fn(), onOpen });
    const btn = all(tree).find((e) => e.props['accessibilityRole'] === 'button');
    expect(btn?.props['accessibilityLabel']).toBe('Open IN 250012');
    expect(flatten(btn?.props['style'] as never)['minHeight']).toBeGreaterThanOrEqual(44);
    expect(all(tree).some((e) => e.type === 'Path')).toBe(true); // the chevron
    press(btn);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('a role without the document detail (no documents.pdf) sees plain rows, no chevron', () => {
    for (const r of Role.options) {
      const may = PERMS(r);
      expect(m.ledgerRowOpens(line(), may), r).toBe(may);
    }
    expect(m.ledgerRowOpens(line(), false)).toBe(false);
    const tree = render(ls.LedgerRowView, { row: lineRow(line()), onMore: vi.fn() });
    expect(all(tree).some((e) => e.props['accessibilityRole'] === 'button')).toBe(false);
    expect(all(tree).some((e) => e.type === 'Path')).toBe(false);
    // the screen hands the row a press only through ledgerRowOpens(line, mayDetail)
    expect(src('account/LedgerScreen.tsx')).toMatch(/ledgerRowOpens\(row\.line, mayDetail\)/);
    expect(src('Home.tsx')).toMatch(/mayDetail=\{can\(me\.role, 'documents\.pdf'\)\}/);
  });

  it('a document not in the portal says so in the row, not as an error', async () => {
    api.apiGet.mockResolvedValue(docs([]));
    expect(await ls.lookUpLedgerDocument(line({ number: '190001' }))).toEqual({
      note: 'Details not available for this document',
    });
    api.apiGet.mockRejectedValueOnce(new client.ApiError('not_found', 404));
    expect(await ls.lookUpLedgerDocument(line())).toEqual({
      note: 'Details not available for this document',
    });
    // a number the search cannot carry is not sent at all
    expect(await ls.lookUpLedgerDocument(line({ number: 'A B' }))).toEqual({
      note: 'Details not available for this document',
    });
    const tree = render(ls.LedgerRowView, {
      row: lineRow(line()),
      onMore: vi.fn(),
      onOpen: vi.fn(),
      note: m.LEDGER_DOC_MISSING,
    });
    expect(textOf(tree)).toContain('Details not available for this document');
    expect(textOf(tree)).not.toMatch(/error|could not/i);
  });

  it('Back from the document returns to the ledger kept mounted (same scroll position)', () => {
    const s = src('account/LedgerScreen.tsx');
    expect(s).toMatch(/onBack=\{\(\) => setDoc\(null\)\}/);
    expect(s).toMatch(/backLabel="Ledger"/);
    // Ruling 388: the ledger is the stack's bottom layer, kept mounted under the document.
    expect(s).toMatch(
      /<StackView\s+onBack=\{\(\) => setDoc\(null\)\}\s+layers=\{\[[\s\S]*?key: 'list'/,
    );
  });
});

describe('the You page (Ruling 348)', () => {
  it('the 2x2 tiles: icon, title and a live line; a hidden one closes the grid up (Ruling 371)', () => {
    const onPick = vi.fn();
    const tree = render(ac.YouGrid, {
      items: m.youButtons('owner', true),
      onPick,
      subs: { outstanding: '₹18,25,662.00 Dr' },
      alert: { outstanding: true },
    });
    const btns = all(tree).filter((e) => e.type === 'Pressable');
    expect(btns.map((b) => String(b.props['accessibilityLabel']))).toEqual([
      'Your Orders, Status and history',
      'Outstanding, ₹18,25,662.00 Dr',
      "Ledger, This year's statement",
      'Documents, Invoices, credit notes, returns',
      'Wish List, Saved to buy later',
    ]);
    for (const b of btns) {
      const st = flatten(
        (b.props['style'] as (x: { pressed: boolean }) => never)({ pressed: false }),
      );
      expect(st['minHeight']).toBeGreaterThanOrEqual(44);
      expect(st['borderRadius']).toBeGreaterThanOrEqual(12);
    }
    const due = all(tree).find((e) => e.type === 'Text' && textOf(e) === '₹18,25,662.00 Dr');
    expect(JSON.stringify(due?.props['style'])).toContain('#B42318');
    press(btns[2]);
    expect(onPick).toHaveBeenLastCalledWith('ledger');
    const viewer = render(ac.YouGrid, { items: m.youButtons('viewer', false), onPick });
    expect(
      all(viewer)
        .filter((e) => e.type === 'Pressable')
        .map((e) => String(e.props['accessibilityLabel']).split(',')[0]),
    ).toEqual(['Outstanding', 'Documents', 'Wish List']);
  });

  it('Your Orders rail: number, date and state; nothing at all when there are no orders', () => {
    const onOpen = vi.fn();
    const onAll = vi.fn();
    expect(rail.OrdersRailView({ items: [], onOpen, onAll })).toBeNull();
    const o = {
      id: '5c2a0a2c-2a6d-4c76-9f2a-3c4d5e6f7081',
      ref: 'MG-0A1B2C3D',
      state: 'approved' as const,
      stateAt: '2026-11-20T05:00:00.000Z',
      createdAt: '2026-11-19T05:00:00.000Z',
      units: 2,
      lineCount: 1,
      totalInclGst: '1000.00',
      placedBy: 'Asha',
      photos: [],
    };
    const tree = render(rail.OrdersRailView, { items: [o], onOpen, onAll });
    const t = textOf(tree);
    expect(t).toContain('MG-0A1B2C3D');
    expect(t).toContain('19-11-2026');
    expect(t).toContain('Approved');
    press(all(tree).find((e) => e.props['accessibilityLabel'] === 'Order MG-0A1B2C3D'));
    expect(onOpen).toHaveBeenCalledWith(o.id);
  });

  it('the Outstanding card shows the total and what is overdue; a tap opens Outstanding', () => {
    const onPress = vi.fn();
    const tree = render(ac.OutstandingCardView, {
      total: '25000.00',
      overdue: '4000.00',
      onPress,
    });
    expect(textOf(tree)).toContain('₹25,000.00');
    expect(textOf(tree)).toContain('Overdue ₹4,000.00');
    press(all(tree).find((e) => e.props['accessibilityRole'] === 'link'));
    expect(onPress).toHaveBeenCalled();
    expect(
      textOf(render(ac.OutstandingCardView, { total: '0.00', overdue: '0.00', onPress })),
    ).toContain('Nothing overdue');
  });

  it('Recent invoices: invoices only, with the delivery chip; nothing when none', () => {
    const onOpen = vi.fn();
    const onAll = vi.fn();
    expect(ac.RecentInvoicesView({ items: [doc({ code: 'CN' })], onOpen, onAll })).toBeNull();
    const inv = doc();
    const tree = render(ac.RecentInvoicesView, {
      items: [inv, doc({ code: 'CN' })],
      onOpen,
      onAll,
    });
    expect(textOf(tree)).toContain('250012');
    expect(
      all(tree).filter((e) => e.props['accessibilityLabel'] === 'Open IN 250012'),
    ).toHaveLength(1);
    press(all(tree).find((e) => e.props['accessibilityLabel'] === 'Open IN 250012'));
    expect(onOpen).toHaveBeenCalledWith(inv);
    expect(src('account/AccountScreen.tsx')).toMatch(/<DeliveryChip delivery=\{x\.delivery\} \/>/);
  });

  it('hello names the firm, never a role; no stock words', () => {
    const s = src('account/AccountScreen.tsx');
    expect(s).toMatch(/Hello, \{me\.firm\.name\}/);
    expect(s).not.toMatch(/ROLE_NAME|me\.role\]/);
    expect(s).not.toMatch(/\bstock\b|availab/i);
  });

  it('every link to Outstanding, Ledger or Documents opens that page over the You tab', () => {
    const h = src('Home.tsx');
    // go('outstanding' | 'ledger' | 'documents') sets the page and the You tab
    expect(h).toMatch(/const pg = youPageOf\(x\);[\s\S]*?setPage\(pg\);\s+setTab\('account'\);/);
    // a page the role lacks goes Home
    expect(h).toMatch(/if \(!pages\.includes\(pg\)\) \{\s+setPage\(null\);\s+setTab\('home'\);/);
    // Find document and a document notice: Documents searched, over You
    expect(h).toMatch(
      /setDocQuery\(\(d\) => \(\{ n: d\.n \+ 1, q: n, open: null \}\)\);\s+setPage\('documents'\);\s+setTab\('account'\);/,
    );
    // a ledger notice
    expect(h).toMatch(/l\.page === 'ledger'\) go\('ledger'\)/);
    // Android Back closes the page first
    expect(h).toMatch(/if \(page !== null\) \{\s+setPage\(null\);\s+return true;/);
    // the open page is protected under its own name
    expect(h).toMatch(/tab === 'account' && page !== null \? page : tab/);
  });
});

describe('the Amazon-style top (Ruling 350)', () => {
  const ship = (lines: string[], isDefault = true) => ({
    id: '6d3b1b3d-3b7e-4d87-8a3b-4d5e6f708192',
    name: 'Main',
    lines,
    isDefault,
  });

  it('Deliver to the firm, with the city and PIN of the default ship-to when there is one', () => {
    expect(top.deliverToLabel('Shah Traders', null)).toBe('Deliver to Shah Traders');
    expect(top.deliverToLabel('Shah Traders', ship(['12 Relief Road', 'Ahmedabad 380009']))).toBe(
      'Deliver to Shah Traders – Ahmedabad 380009',
    );
    expect(top.deliverToLabel('Shah Traders', ship(['12 Relief Road']))).toBe(
      'Deliver to Shah Traders',
    );
    expect(top.cityPinOf(['Navrangpura,', 'Ahmedabad - 380009,'])).toBe('Ahmedabad - 380009');
    expect(top.defaultShipTo([ship(['a'], false), { ...ship(['b']), id: 'x' }])?.lines).toEqual([
      'b',
    ]);
    expect(top.defaultShipTo([])).toBeNull();
  });

  it('the row opens the firm switcher only for 2+ firms (a 44pt button), else is plain text', () => {
    const onPress = vi.fn();
    const tree = render(top.DeliverToRow, { label: 'Deliver to Shah Traders', onPress });
    const btn = all(tree).find((e) => e.props['accessibilityRole'] === 'button');
    expect(btn?.props['accessibilityLabel']).toBe('Deliver to Shah Traders. Switch firm');
    expect(flatten(btn?.props['style'] as never)['minHeight']).toBeGreaterThanOrEqual(44);
    press(btn);
    expect(onPress).toHaveBeenCalled();
    const plain = render(top.DeliverToRow, { label: 'Deliver to Shah Traders' });
    expect(all(plain).some((e) => e.props['accessibilityRole'] === 'button')).toBe(false);
  });

  it('no logo band in the app: the logo is on the You page foot only', () => {
    expect(src('Home.tsx')).not.toMatch(/mygronext-lockup|<Image/);
    expect(src('account/AccountScreen.tsx')).toMatch(/mygronext-lockup-light\.png/);
  });

  it('summary cards: each only with data; nothing at all without any', () => {
    const cb = { onOutstanding: vi.fn(), onDeliveries: vi.fn(), onOrders: vi.fn() };
    expect(
      top.SummaryCardsView({ s: { outstanding: null, deliveries: null, orders: null }, ...cb }),
    ).toBeNull();
    const tree = render(top.SummaryCardsView, {
      s: {
        outstanding: { total: '25000.00', overdue: '4000.00' },
        deliveries: { out: 2, onTheWay: 1 },
        orders: { waiting: 3 },
      },
      ...cb,
    });
    const cards = all(tree).filter((e) => e.props['accessibilityRole'] === 'link');
    expect(cards.map((c) => c.props['accessibilityLabel'])).toEqual([
      'Outstanding, ₹25,000.00 Dr, ₹4,000.00 overdue',
      'Deliveries, 2 out for delivery, 1 dispatched',
      'Your orders, 3 awaiting approval, Received by GroNext',
    ]);
    for (const c of cards)
      expect(flatten(c.props['style'] as never)['minHeight']).toBeGreaterThanOrEqual(44);
    press(cards[0]);
    press(cards[1]);
    press(cards[2]);
    expect(cb.onOutstanding).toHaveBeenCalled();
    expect(cb.onDeliveries).toHaveBeenCalled();
    expect(cb.onOrders).toHaveBeenCalled();
    // a zero balance hides the Outstanding card
    const zero = render(top.SummaryCardsView, {
      s: {
        outstanding: { total: '0.00', overdue: '0.00' },
        deliveries: null,
        orders: { waiting: 1 },
      },
      ...cb,
    });
    expect(all(zero).filter((e) => e.props['accessibilityRole'] === 'link')).toHaveLength(1);
  });

  it('deliveries and waiting orders are counted from the data; no promised day, no stock', () => {
    const d = (state: 'dispatched' | 'out_for_delivery' | 'delivered') =>
      doc({
        delivery: {
          state,
          dispatchedOn: null,
          outForDeliveryOn: null,
          deliveredOn: null,
          lrNumber: null,
          lrDate: null,
          transporter: null,
          ownVehicle: false,
          vehicleNumber: null,
          ewayBillNumber: null,
          ewayBillDate: null,
        },
      });
    expect(top.deliveriesOf([d('out_for_delivery'), d('dispatched'), d('delivered')])).toEqual({
      out: 1,
      onTheWay: 1,
    });
    expect(top.deliveriesOf([d('delivered')])).toBeNull();
    expect(top.deliveriesOf([{ ...d('dispatched'), cancelled: true }])).toBeNull();
    const o = (state: 'received' | 'approved') => ({ state }) as never;
    expect(top.waitingOf([o('received'), o('approved'), o('received')])).toEqual({ waiting: 2 });
    expect(top.waitingOf([o('approved')])).toBeNull();
    const words = src('home/TopBar.tsx');
    expect(words).not.toMatch(/\beta\b|expected|estimat|promise|arriv|\bstock\b|availab/i);
    expect(words).not.toMatch(/owner|purchaser|viewer|accounts role/i);
  });
});

describe('Outstanding rows open their document (Ruling 385)', () => {
  const item = (over: Record<string, unknown> = {}) =>
    ({
      id: '5f1e2d3c-4b5a-4968-8776-000000000001',
      kind: 'document',
      code: 'IN',
      number: '105067',
      postedOn: '2026-10-28',
      dueOn: '2026-12-12',
      overdueDays: null,
      amount: '271800.00',
      open: '271800.00',
      cheque: null,
      ...over,
    }) as never;
  const badge = { tone: 'neutral', text: 'Due' } as never;

  it('an IN row opens its invoice: found by type and number, the row a 44pt button', async () => {
    const inv = doc({ number: '105067' });
    api.apiGet.mockResolvedValue(docs([doc({ number: '1050670' }), inv]));
    expect(m.openItemOpens(item(), true)).toBe(true);
    expect(await lu.lookUpDocument(item())).toEqual({ doc: inv });
    expect(api.apiGet.mock.calls[0]?.[0]).toBe('/documents?type=IN&q=105067');
    const onOpen = vi.fn();
    const tree = render(os.OpenItemRow, { item: item(), badge, onOpen });
    const btn = all(tree).find((e) => e.props['accessibilityRole'] === 'button');
    expect(btn?.props['accessibilityLabel']).toBe('Open IN 105067');
    expect(flatten(btn?.props['style'] as never)['minHeight']).toBeGreaterThanOrEqual(44);
    expect(all(tree).some((e) => e.type === 'Path')).toBe(true); // the chevron
    press(btn);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('a CN row opens its credit note', async () => {
    const cn = doc({ id: '4b1f9f1b-1f5c-4b65-8e1f-2b3c4d5e6f70', code: 'CN', number: '7001' });
    api.apiGet.mockResolvedValue(docs([cn]));
    const x = item({ code: 'CN', number: '7001', amount: '-500.00', open: '-500.00' });
    expect(m.openItemOpens(x, true)).toBe(true);
    expect(await lu.lookUpDocument(x)).toEqual({ doc: cn });
    expect(api.apiGet.mock.calls[0]?.[0]).toBe('/documents?type=CN&q=7001');
  });

  it("a viewer's rows and a cheque row stay plain: no button, no chevron", () => {
    for (const r of Role.options) expect(m.openItemOpens(item(), PERMS(r)), r).toBe(PERMS(r));
    const cheque = item({
      kind: 'cheque',
      code: 'RCT',
      number: '88',
      cheque: { number: '004512', bank: 'Test Bank', date: '2026-11-22' },
    });
    expect(m.openItemOpens(cheque, true)).toBe(false);
    const tree = render(os.OpenItemRow, { item: cheque, badge });
    expect(all(tree).some((e) => e.props['accessibilityRole'] === 'button')).toBe(false);
    // the screen hands the row a press only through openItemOpens(i, mayDetail)
    expect(src('account/OutstandingScreen.tsx')).toMatch(/openItemOpens\(i, mayDetail\)/);
    expect(src('account/HomeScreen.tsx')).toMatch(/openItemOpens\(i, mayDetail\)/);
    expect(src('Home.tsx')).toMatch(
      /<OutstandingScreen[\s\S]*?mayDetail=\{can\(me\.role, 'documents\.pdf'\)\}/,
    );
  });

  it('a document not in myGroNext says so in the row, not as an error', async () => {
    api.apiGet.mockResolvedValue(docs([]));
    expect(await lu.lookUpDocument(item({ number: '190001' }))).toEqual({
      note: 'Details not available for this document',
    });
    const tree = render(os.OpenItemRow, {
      item: item(),
      badge,
      onOpen: vi.fn(),
      note: 'Details not available for this document',
    });
    expect(textOf(tree)).toContain('Details not available for this document');
  });

  it('the screen stays mounted under the document, so Back keeps the scroll', () => {
    // Ruling 388: the list is the stack's bottom layer (StackView keeps every layer mounted).
    for (const f of ['account/OutstandingScreen.tsx', 'account/HomeScreen.tsx'])
      expect(src(f)).toMatch(
        /<StackView\s+onBack=\{\(\) => setDoc\(null\)\}\s+layers=\{\[[\s\S]*?key: 'list'/,
      );
  });

  it('a Home open bill with the detail opens it; without, it links to Outstanding', () => {
    const onOpen = vi.fn();
    const onPress = vi.fn();
    const open = all(render(hs.DueCard, { item: item(), today: '2026-11-23', onPress, onOpen }));
    const card = open.find((e) => e.props['accessibilityRole'] === 'button');
    expect(card?.props['accessibilityLabel']).toBe('Open IN 105067');
    press(card);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
    const plain = all(render(hs.DueCard, { item: item(), today: '2026-11-23', onPress }));
    press(plain.find((e) => e.props['accessibilityRole'] === 'link'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
