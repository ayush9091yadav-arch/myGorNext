import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { AccountDeletionRequest } from '@mygronext/shared';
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

const d = await import('../src/account/DeleteAccountScreen');
const ac = await import('../src/account/AccountScreen');
const shared = await import('@mygronext/shared');

const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');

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
const textOf = (node: unknown): string => {
  const parts: string[] = [];
  const go = (n: unknown) => {
    if (typeof n === 'string' || typeof n === 'number') parts.push(String(n));
    else if (Array.isArray(n)) n.forEach(go);
    else if (n && typeof n === 'object' && 'props' in n) go((n as El).props.children);
  };
  go(node);
  return parts.join('|');
};
const render = (c: unknown, props: object): unknown =>
  expand(createElement(c as never, props as never) as ReactElement);
const buttons = (tree: unknown) =>
  all(tree)
    .filter((e) => e.type === 'Pressable')
    .map((e) => textOf(e));

const request = (over: Partial<AccountDeletionRequest> = {}): AccountDeletionRequest => ({
  id: '5c2a0a2c-2a6d-4c76-9f2a-3c4d5e6f7081',
  ref: 'AD-5C2A0A2C',
  status: 'requested',
  cancelling: false,
  handover: 'received',
  reason: null,
  unseen: false,
  createdAt: '2026-12-01T06:00:00.000Z',
  statusAt: '2026-12-01T06:00:00.000Z',
  ...over,
});
const status = (r: AccountDeletionRequest, over: object = {}) =>
  render(d.DeletionStatusView, {
    request: r,
    busy: false,
    error: '',
    onCancel: vi.fn(),
    onAskAgain: vi.fn(),
    ...over,
  });

describe('Delete my account on the phone (Ruling 501)', () => {
  it('the form says what is deleted, what is kept and how long it takes', () => {
    const tree = render(d.DeletionForm, {
      note: '',
      onNote: vi.fn(),
      error: '',
      busy: false,
      onContinue: vi.fn(),
    });
    const said = textOf(tree);
    for (const w of [
      'Delete my account',
      'What is deleted',
      'login, mobile number and name',
      'devices and settings',
      'cart, wish list and saved searches',
      'notifications',
      'What is kept',
      "Your store's orders, invoices, payments and documents",
      'Former user',
      'Usually done within 30 days.',
      'keep using the app while the request waits',
      'Why are you leaving? (optional)',
    ])
      expect(said, w).toContain(w);
    expect(buttons(tree)).toContain('Continue');
    // the optional note is plain text with the contract's limit
    const input = all(tree).find((e) => e.type === 'TextInput');
    expect(input?.props['maxLength']).toBe(500);
  });

  it('Continue is wired and shows the error as an alert', () => {
    const onContinue = vi.fn();
    const tree = render(d.DeletionForm, {
      note: 'x',
      onNote: vi.fn(),
      error: 'Not sent. Please try again in a minute.',
      busy: false,
      onContinue,
    });
    const go = all(tree).find((e) => e.type === 'Pressable' && textOf(e) === 'Continue');
    (go?.props['onPress'] as () => void)();
    expect(onContinue).toHaveBeenCalledOnce();
    expect(all(tree).some((e) => e.props['accessibilityRole'] === 'alert')).toBe(true);
  });

  it('the code step asks for an 8-digit one-time code, digits only', () => {
    const onCode = vi.fn();
    const tree = render(d.DeletionCode, {
      code: '',
      onCode,
      error: '',
      busy: false,
      onConfirm: vi.fn(),
      onResend: vi.fn(),
      onBack: vi.fn(),
      resendLeft: 30,
    });
    const input = all(tree).find((e) => e.type === 'TextInput');
    expect(input?.props).toMatchObject({
      keyboardType: 'number-pad',
      textContentType: 'oneTimeCode',
      maxLength: 8,
    });
    (input?.props['onChangeText'] as (v: string) => void)('12ab 34-5678 9');
    expect(onCode).toHaveBeenCalledWith('12345678');
    expect(textOf(tree)).toContain('code to your mobile number');
    expect(buttons(tree)).toContain('Delete my account');
    expect(buttons(tree).join('')).toContain('Send a new code in 30 s');
  });

  it('Requested shows Cancel; Being reviewed too; neither offers Ask again', () => {
    for (const st of ['requested', 'in_review'] as const) {
      const tree = status(request({ status: st }));
      const label = st === 'requested' ? 'Requested' : 'Being reviewed';
      expect(textOf(tree)).toContain(label);
      expect(textOf(tree)).toContain('Usually done within 30 days.');
      expect(buttons(tree)).toContain('Cancel this request');
      expect(buttons(tree)).not.toContain('Ask again');
    }
  });

  it('Cancel is wired and shows Cancelling afterwards, with no second Cancel', () => {
    const onCancel = vi.fn();
    const tree = status(request(), { onCancel });
    const b = all(tree).find((e) => e.type === 'Pressable' && textOf(e) === 'Cancel this request');
    (b?.props['onPress'] as () => void)();
    expect(onCancel).toHaveBeenCalledOnce();
    const after = status(request({ cancelling: true }));
    expect(textOf(after)).toContain('Cancelling');
    expect(buttons(after)).not.toContain('Cancel this request');
  });

  it('Rejected shows the reason as plain text and Ask again', () => {
    const onAskAgain = vi.fn();
    const tree = status(
      request({ status: 'rejected', reason: '<b>Open</b> invoices remain', unseen: true }),
      { onAskAgain },
    );
    expect(textOf(tree)).toContain('Rejected');
    expect(textOf(tree)).toContain('<b>Open</b> invoices remain');
    const text = all(tree).find((e) => textOf(e) === '<b>Open</b> invoices remain');
    expect(text?.type).toBe('Text');
    const b = all(tree).find((e) => e.type === 'Pressable' && textOf(e).includes('Ask again'));
    (b?.props['onPress'] as () => void)();
    expect(onAskAgain).toHaveBeenCalledOnce();
    expect(buttons(tree)).not.toContain('Cancel this request');
  });

  it('Approved offers nothing to press; Cancelled and "not received" offer Ask again', () => {
    const approved = status(request({ status: 'approved' }));
    expect(textOf(approved)).toContain('Approved');
    expect(buttons(approved)).toEqual([]);
    expect(buttons(status(request({ status: 'cancelled' })))).toContain('Ask again');
    const lost = status(request({ handover: 'not_received' }));
    expect(textOf(lost)).toContain('Not received by GroNext. Please call your salesperson.');
    expect(buttons(lost)).toContain('Ask again');
    expect(buttons(lost)).not.toContain('Cancel this request');
  });

  it('while it is still sending, the person is told it goes as soon as GroNext can take it', () => {
    const tree = status(request({ handover: 'sending' }));
    expect(textOf(tree)).toContain('Sending to GroNext');
    expect(buttons(tree)).toContain('Cancel this request');
  });

  it('the You page has the row, above Log out, and Home opens it under the Account tab', () => {
    const row = render(ac.DeleteAccountRow, { note: 'Being reviewed', onPress: vi.fn() });
    expect(textOf(row)).toContain('Delete my account');
    expect(textOf(row)).toContain('Being reviewed');
    const s = src('account/AccountScreen.tsx');
    expect(s.indexOf('<DeleteAccountRow')).toBeGreaterThan(0);
    expect(s.indexOf('<DeleteAccountRow')).toBeLessThan(s.indexOf('onPress={onLogout}'));
    const home = src('Home.tsx');
    expect(home).toContain('onDeleteAccount={openDeleteAccount}');
    expect(home).toContain("key: 'delete'");
  });

  it('the screen never touches the screenshot block (protect.ts is as it was)', () => {
    const s = src('account/DeleteAccountScreen.tsx') + src('account/AccountScreen.tsx');
    expect(s).not.toMatch(/security\/protect/);
  });

  it('the row note follows the state, and a rejection is a notice until it is opened', () => {
    const n = shared.deletionRowNote;
    expect(n(null)).toBeNull();
    expect(n(request({ status: 'cancelled' }))).toBeNull();
    expect(n(request())).toBe('Requested');
    expect(n(request({ status: 'in_review' }))).toBe('Being reviewed');
    expect(n(request({ cancelling: true }))).toBe('Cancelling');
    expect(n(request({ handover: 'not_received' }))).toBe('Not received by GroNext');
    expect(n(request({ status: 'rejected', reason: 'x', unseen: true }))).toBe(
      'GroNext has replied to your request',
    );
    expect(n(request({ status: 'rejected', reason: 'x' }))).toBe('Rejected');
  });
});
