// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BANNED_ORDER_WORDS, type Me, type Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { App } from '../src/App';
import { hrefOf } from '../src/account/Notifications';
import { FIRM_A, PH, PID, apiError, fakeApi, me, ok } from './helpers/fake-api';

// Ruling 405: "Help with this order". Synthetic firms, products and words only.

vi.mock('../src/orders/photo', () => ({
  shrinkPhoto: vi.fn(async (f: File) => {
    if (f.name === 'bad.jpg') throw new Error('unreadable');
    return {
      upload: { contentType: 'image/jpeg', data: '/9j/4AAQ' },
      previewUrl: `blob:test/${f.name}`,
    };
  }),
}));

const NOW = new Date('2026-11-23T06:00:00.000Z');
const AS_OF = '2026-11-23T05:45:00.000Z';
const OID = '3d000000-0000-4000-8000-000000000001';
const IID = '5c000000-0000-4000-8000-000000000001';

let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  f = fakeApi();
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const ON = { deliveries: false, messages: false, ordering: true };
const as = (role: Role, ordering = true): Me =>
  me({ role, firms: [{ ...FIRM_A, role }], features: { ...ON, ordering } });

async function open(hash: string, m: Me = as('owner')) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(m)], 'GET /cart': [ok({ data: emptyCart, asOf: AS_OF })] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}
const emptyCart = { lines: [], units: 0, totalInclGst: '0.00', ready: false, saved: [] };
const visible = () => document.body.textContent ?? '';
const bodies = (method: string, path: string): unknown[] =>
  (globalThis.fetch as unknown as Mock).mock.calls
    .filter(
      ([u, i]) =>
        ((i as RequestInit | undefined)?.method ?? 'GET') === method && u === `/v1${path}`,
    )
    .map(([, i]) => JSON.parse(String((i as RequestInit).body ?? '{}')));

const detail = (over: Record<string, unknown> = {}) => ({
  id: OID,
  ref: 'MG-3D000000',
  state: 'delivered',
  stateAt: '2026-11-22T05:50:00.000Z',
  createdAt: '2026-11-21T05:50:00.000Z',
  units: 2,
  lineCount: 1,
  totalInclGst: '109980.00',
  placedBy: 'Partner One',
  photos: [{ id: PH(1) }],
  lines: [
    {
      lineNo: 1,
      productId: PID(1),
      itemName: 'Nimbus Book 1 i5 16GB 512GB',
      brand: 'Nimbus',
      units: 2,
      unitPriceInclGst: '54990.00',
      lineTotalInclGst: '109980.00',
      bundle: null,
      outcome: 'accepted',
      approvedUnits: null,
      approvedUnitPriceInclGst: null,
    },
  ],
  shipTo: { name: 'Godown', lines: ['Plot 4, Estate Lane', 'Ahmedabad 380015'] },
  remarks: null,
  partnerRef: null,
  invoices: [],
  requests: [],
  canRequest: false,
  history: [{ state: 'received', at: '2026-11-21T05:50:00.000Z' }],
  ...over,
});

const issue = (over: Record<string, unknown> = {}) => ({
  id: IID,
  ref: 'PH-5C000000',
  orderId: OID,
  orderRef: 'MG-3D000000',
  type: 'damaged_item',
  note: 'One box was torn',
  photoCount: 2,
  status: 'open',
  handover: 'received',
  raisedBy: 'Partner One',
  createdAt: '2026-11-23T05:00:00.000Z',
  updatedAt: '2026-11-23T05:00:00.000Z',
  replies: [],
  ...over,
});
const issues = (...items: unknown[]) => ok({ data: { items }, asOf: AS_OF });

describe('help with this order (Ruling 405)', () => {
  it('asks: a type is needed; the note and photos go; the new request shows with its reference', async () => {
    f.api({
      [`GET /orders/${OID}`]: [ok({ data: detail(), asOf: AS_OF })],
      [`GET /orders/${OID}/issues`]: [issues()],
      [`POST /orders/${OID}/issues`]: [ok({ data: issue({ handover: 'sending' }) }, 201)],
    });
    const user = await open(`#order/${OID}`);
    await user.click(await screen.findByRole('button', { name: 'Get help with this order' }));
    const form = within(screen.getByRole('group', { name: 'What is the problem?' }));
    expect(form.getAllByRole('radio').map((r) => r.closest('label')?.textContent)).toEqual([
      'Missing item',
      'Damaged item',
      'Wrong item',
      'Delivery delay',
      'Invoice / price question',
      'Other',
    ]);
    expect(visible()).toContain('This is not a return request.');
    await user.click(screen.getByRole('button', { name: 'Send to GroNext' }));
    expect(await screen.findByText('Choose what the problem is.')).toBeInTheDocument();
    expect(bodies('POST', `/orders/${OID}/issues`)).toHaveLength(0);

    await user.click(form.getByRole('radio', { name: 'Damaged item' }));
    await user.type(screen.getByLabelText('Tell us more (optional)'), 'One box was torn');
    await user.upload(screen.getByLabelText('Add photos'), [
      new File(['a'], 'a.jpg', { type: 'image/jpeg' }),
      new File(['b'], 'b.jpg', { type: 'image/jpeg' }),
    ]);
    expect(await screen.findByAltText('Photo 2')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send to GroNext' }));
    await waitFor(() =>
      expect(bodies('POST', `/orders/${OID}/issues`)).toEqual([
        {
          type: 'damaged_item',
          note: 'One box was torn',
          photos: [
            { contentType: 'image/jpeg', data: '/9j/4AAQ' },
            { contentType: 'image/jpeg', data: '/9j/4AAQ' },
          ],
        },
      ]),
    );
    expect(await screen.findByText(/Sent\. Your reference is PH-5C000000\./)).toBeInTheDocument();
    expect(visible()).toContain('Sending to GroNext.');
    expect(visible()).not.toMatch(BANNED_ORDER_WORDS);
  });

  it('at most 4 photos; one that cannot be read is refused with the shared words', async () => {
    f.api({
      [`GET /orders/${OID}`]: [ok({ data: detail(), asOf: AS_OF })],
      [`GET /orders/${OID}/issues`]: [issues()],
    });
    const user = await open(`#order/${OID}`);
    await user.click(await screen.findByRole('button', { name: 'Get help with this order' }));
    await user.upload(
      screen.getByLabelText('Add photos'),
      ['1', '2', '3', '4', '5'].map((n) => new File([n], `${n}.jpg`, { type: 'image/jpeg' })),
    );
    expect(await screen.findByText('Add at most 4 photos.')).toBeInTheDocument();
    expect(await screen.findByAltText('Photo 4')).toBeInTheDocument();
    expect(screen.queryByLabelText('Add photos')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Remove photo 1' }));
    await user.upload(screen.getByLabelText('Add photos'), [
      new File(['x'], 'bad.jpg', { type: 'image/jpeg' }),
    ]);
    expect(await screen.findByText(/One of the photos could not be used/)).toBeInTheDocument();
  });

  it("an API refusal shows the shared words (the firm's limit)", async () => {
    f.api({
      [`GET /orders/${OID}`]: [ok({ data: detail(), asOf: AS_OF })],
      [`GET /orders/${OID}/issues`]: [issues()],
      [`POST /orders/${OID}/issues`]: [apiError(429, 'issue_limit')],
    });
    const user = await open(`#order/${OID}`);
    await user.click(await screen.findByRole('button', { name: 'Get help with this order' }));
    await user.click(screen.getByRole('radio', { name: 'Other' }));
    await user.click(screen.getByRole('button', { name: 'Send to GroNext' }));
    expect(
      await screen.findByText(/as many requests for help as we can take for now/),
    ).toBeInTheDocument();
  });

  it('shows status and only the replies GroNext sent; not received asks to call', async () => {
    f.api({
      [`GET /orders/${OID}`]: [ok({ data: detail(), asOf: AS_OF })],
      [`GET /orders/${OID}/issues`]: [
        issues(
          issue({
            status: 'closed',
            replies: [{ text: 'A replacement goes out today.', at: '2026-11-23T05:30:00.000Z' }],
          }),
          issue({
            id: '5c000000-0000-4000-8000-000000000002',
            ref: 'PH-5C000002',
            type: 'wrong_item',
            note: null,
            photoCount: 0,
            handover: 'not_received',
          }),
        ),
      ],
    });
    await open(`#order/${OID}`);
    expect(await screen.findByText('A replacement goes out today.')).toBeInTheDocument();
    expect(visible()).toContain('Closed');
    expect(visible()).toContain('GroNext replied');
    expect(visible()).toContain('2 photos');
    expect(visible()).toContain('Not received by GroNext. Please call your GroNext team.');
    expect(screen.getByRole('button', { name: 'Ask about something else' })).toBeInTheDocument();
  });

  it('an order GroNext never received offers no help form', async () => {
    f.api({
      [`GET /orders/${OID}`]: [ok({ data: detail({ state: 'not_sent' }), asOf: AS_OF })],
      [`GET /orders/${OID}/issues`]: [issues()],
    });
    await open(`#order/${OID}`);
    await screen.findByText(/did not receive this order request/);
    expect(screen.queryByRole('button', { name: 'Get help with this order' })).toBeNull();
  });

  it('Account lists the requests for help with their order, for Owner and Purchaser only', async () => {
    f.api({ 'GET /order-issues': [issues(issue())], 'GET /account/outstanding': [] });
    await open('#account', as('purchaser'));
    expect(await screen.findByRole('heading', { name: 'Help with orders' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'MG-3D000000' })).toHaveAttribute(
      'href',
      `#order/${OID}`,
    );
    cleanup();
    for (const role of ['accounts', 'viewer'] as const) {
      f = fakeApi();
      await open('#account', as(role));
      expect(screen.queryByRole('heading', { name: 'Help with orders' })).toBeNull();
      expect(f.sent('GET', '/order-issues')).toHaveLength(0);
      cleanup();
    }
  });

  it('an issue notice opens the order', () => {
    expect(hrefOf({ page: 'order', id: OID })).toBe(`#order/${OID}`);
  });
});
