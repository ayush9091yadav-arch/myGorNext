// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { BANNED_ORDER_WORDS, deliveryDraft, type Me, type Role } from '@mygronext/shared';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { App } from '../src/App';
import { FIRM_A, PH, PID, apiError, fakeApi, me, ok } from './helpers/fake-api';

// Ruling 402: delivery or self-pickup at checkout, and the order shows it. Synthetic data only.
const NOW = new Date('2026-11-23T03:30:00.000Z'); // Mon 23 Nov, 09:00 IST
const AS_OF = '2026-11-23T03:20:00.000Z';
const OID = '3d000000-0000-4000-8000-000000000001';
const SHIP = '4e000000-0000-4000-8000-000000000001';
const HASH = 'c'.repeat(64);

let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  f = fakeApi();
  deliveryDraft.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const as = (role: Role): Me =>
  me({
    role,
    firms: [{ ...FIRM_A, role }],
    features: { deliveries: true, messages: false, ordering: true },
  });
async function open(hash: string) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(as('owner'))] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}
const bodies = (method: string, path: string): unknown[] =>
  (globalThis.fetch as unknown as Mock).mock.calls
    .filter(
      ([u, i]) =>
        ((i as RequestInit | undefined)?.method ?? 'GET') === method && u === `/v1${path}`,
    )
    .map(([, i]) => JSON.parse(String((i as RequestInit).body ?? '{}')));
const visible = () => document.body.textContent ?? '';

const line = {
  id: '6f000000-0000-4000-8000-000000000001',
  product: {
    id: PID(1),
    name: 'Nimbus Book 1',
    brand: 'Nimbus',
    model: 'NB-1',
    category: 'IT',
    photo: { id: PH(1) },
  },
  units: 1,
  unitPriceInclGst: '54990.00',
  lineTotalInclGst: '54990.00',
  priceWas: null,
  bundle: null,
  problem: null,
};
const cart = ok({
  data: { lines: [line], units: 1, totalInclGst: '54990.00', ready: true },
  asOf: AS_OF,
});
const shipTo = ok({
  data: { items: [{ id: SHIP, name: 'Ship To', lines: ['12 Market Road'], isDefault: true }] },
  asOf: AS_OF,
});
const options = ok({
  data: {
    branches: [
      { code: 'SRT', name: 'Surat' },
      { code: 'AHM', name: 'Ahmedabad' },
      { code: 'BARODA', name: 'Baroda' },
    ],
    days: [
      { date: '2026-11-23', slots: [{ code: '12-14', label: '12–2 PM' }] },
      {
        date: '2026-11-25',
        slots: [
          { code: '10-12', label: '10 AM–12 PM' },
          { code: '12-14', label: '12–2 PM' },
        ],
      },
    ],
  },
  asOf: AS_OF,
});
const pickupView = {
  branch: 'SRT',
  branchName: 'Surat',
  date: '2026-11-25',
  slot: '12-14',
  slotLabel: '12–2 PM',
  collector: { name: 'Ramesh', phone: '9876543210', vehicle: null },
};
const review = ok({
  data: {
    lines: [line],
    units: 1,
    totalInclGst: '54990.00',
    fulfilment: 'pickup',
    shipTo: null,
    pickup: pickupView,
    remarks: null,
    partnerRef: null,
    payloadHash: HASH,
  },
  asOf: AS_OF,
});
const detail = (over: Record<string, unknown> = {}) => ({
  id: OID,
  ref: 'MG-3D000000',
  state: 'received',
  stateAt: '2026-11-23T03:25:00.000Z',
  createdAt: '2026-11-23T03:25:00.000Z',
  units: 1,
  lineCount: 1,
  totalInclGst: '54990.00',
  placedBy: 'Partner One',
  fulfilment: 'pickup',
  photos: [],
  lines: [
    {
      lineNo: 1,
      productId: PID(1),
      itemName: 'Nimbus Book 1',
      brand: 'Nimbus',
      units: 1,
      unitPriceInclGst: '54990.00',
      lineTotalInclGst: '54990.00',
      bundle: null,
      outcome: 'pending',
      approvedUnits: null,
      approvedUnitPriceInclGst: null,
    },
  ],
  shipTo: null,
  pickup: { ...pickupView, state: 'booked', stateAt: null },
  remarks: null,
  partnerRef: null,
  invoices: [],
  requests: [],
  canRequest: true,
  history: [{ state: 'received', at: '2026-11-23T03:25:00.000Z' }],
  ...over,
});

describe('#checkout: How do you want it? (Ruling 402)', () => {
  it('delivery is the default and sends the ship-to as before', async () => {
    f.api({
      'GET /cart': [cart],
      'GET /orders/ship-to': [shipTo],
      'POST /orders/review': [apiError(400, 'cart_empty')],
    });
    const user = await open('#checkout');
    expect(await screen.findByRole('radio', { name: /Delivery to my shop/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /I'll collect/ })).not.toBeChecked();
    // the section heading is the same as the review's other blocks, and names the group
    const heading = screen.getByRole('heading', { level: 2, name: 'How do you want it?' });
    expect(heading).toHaveClass('sec-title');
    const group = screen.getByRole('radiogroup', { name: 'How do you want it?' });
    expect(screen.getByRole('group', { name: 'How do you want it?' })).toContainElement(group);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(bodies('POST', '/orders/review')).toEqual([{ shipToId: SHIP }]);
    expect(bodies('GET', '/orders/pickup-options')).toEqual([]);
  });

  it('owner 27-11: back to delivery, the collect message goes and Continue goes on', async () => {
    f.api({
      'GET /cart': [cart],
      'GET /orders/ship-to': [shipTo],
      'GET /orders/pickup-options': [options],
      'POST /orders/review': [review],
    });
    const user = await open('#checkout');
    await user.click(await screen.findByRole('radio', { name: /I'll collect/ }));
    await user.click(await screen.findByRole('radio', { name: 'Surat branch' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose a branch, a day and a time');
    await user.click(screen.getByRole('radio', { name: /Delivery to my shop/ }));
    expect(screen.queryByText(/Choose a branch, a day and a time/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(bodies('POST', '/orders/review')).toEqual([{ shipToId: SHIP }]);
  });

  it("I'll collect: branch, day chip, slot, who collects; review shows it; send carries it", async () => {
    f.api({
      'GET /cart': [cart],
      'GET /orders/ship-to': [shipTo],
      'GET /orders/pickup-options': [options],
      'POST /orders/review': [review],
      'POST /orders': [ok({ data: detail(), asOf: AS_OF }, 201)],
      [`GET /orders/${OID}`]: [ok({ data: detail(), asOf: AS_OF })],
    });
    const user = await open('#checkout');
    await user.click(await screen.findByRole('radio', { name: /I'll collect/ }));
    await user.click(await screen.findByRole('radio', { name: 'Surat branch' }));
    // nothing chosen yet for the day: Continue names what is missing
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Choose a branch, a day and a time to collect your order.',
    );
    const days = within(screen.getByRole('radiogroup', { name: 'Day' }));
    expect(days.getByRole('radio', { name: /Today/ })).toBeInTheDocument();
    await user.click(days.getByRole('radio', { name: /Wed\s*25 Nov/ }));
    await user.click(screen.getByRole('radio', { name: '12–2 PM' }));
    await user.click(screen.getByText('Who will collect? (optional)'));
    await user.type(screen.getByLabelText('Name'), 'Ramesh');
    await user.type(screen.getByLabelText('Mobile number'), '98765 43210');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(
      await screen.findByText('Self-pickup · Surat branch · Wed 25 Nov, 12–2 PM'),
    ).toBeInTheDocument();
    expect(screen.getByText('Ramesh · 98765 43210')).toBeInTheDocument();
    expect(bodies('POST', '/orders/review').at(-1)).toEqual({
      fulfilment: 'pickup',
      pickup: {
        branch: 'SRT',
        date: '2026-11-25',
        slot: '12-14',
        collector: { name: 'Ramesh', phone: '9876543210' },
      },
    });
    expect(visible()).not.toMatch(BANNED_ORDER_WORDS);
    await user.click(screen.getByRole('button', { name: 'Send order request' }));
    expect(await screen.findByRole('heading', { name: 'Order request sent' })).toBeInTheDocument();
    expect(bodies('POST', '/orders')).toEqual([
      {
        fulfilment: 'pickup',
        pickup: {
          branch: 'SRT',
          date: '2026-11-25',
          slot: '12-14',
          collector: { name: 'Ramesh', phone: '9876543210' },
        },
        payloadHash: HASH,
        firmId: FIRM_A.id,
      },
    ]);
    expect(
      screen.getByText('Self-pickup · Surat branch · Wed 25 Nov, 12–2 PM'),
    ).toBeInTheDocument();
    // the draft is cleared once the order went
    expect(deliveryDraft.get(FIRM_A.id).fulfilment).toBe('delivery');
  });

  it('a bad mobile number for who collects is stopped before the review', async () => {
    f.api({
      'GET /cart': [cart],
      'GET /orders/ship-to': [shipTo],
      'GET /orders/pickup-options': [options],
    });
    const user = await open('#checkout');
    await user.click(await screen.findByRole('radio', { name: /I'll collect/ }));
    await user.click(await screen.findByRole('radio', { name: 'Baroda branch' }));
    await user.click(screen.getByRole('radio', { name: /Today/ }));
    await user.click(screen.getByRole('radio', { name: '12–2 PM' }));
    await user.click(screen.getByText('Who will collect? (optional)'));
    await user.type(screen.getByLabelText('Mobile number'), '12345');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/10-digit mobile number/);
    expect(bodies('POST', '/orders/review')).toEqual([]);
  });
});

describe('#checkout: the "How do you want it?" option cards', () => {
  it('two plain radio rows, each a title and one line of help, no icon (owner 27-11); the chosen one is marked', async () => {
    f.api({
      'GET /cart': [cart],
      'GET /orders/ship-to': [shipTo],
      'GET /orders/pickup-options': [options],
    });
    const user = await open('#checkout');
    const group = within(await screen.findByRole('radiogroup', { name: 'How do you want it?' }));
    const radios = group.getAllByRole('radio');
    expect(radios).toHaveLength(2);
    const card = (r: HTMLElement) => r.closest('label')!;
    const [delivery, collect] = radios as [HTMLElement, HTMLElement];
    expect(card(delivery)).toHaveTextContent('Delivery to my shopGroNext delivers to your address');
    expect(card(collect)).toHaveTextContent("I'll collectPick it up at a GroNext branch");
    for (const r of radios) {
      expect(card(r).querySelector('svg')).toBeNull();
      expect(r).toHaveClass('how-radio');
    }
    expect(card(delivery)).toHaveClass('how-on');
    expect(card(collect)).not.toHaveClass('how-on');
    // the addresses sit under the cards while delivering
    expect(screen.getByText('Deliver to')).toBeInTheDocument();

    // the keyboard moves the choice like any radio group
    delivery.focus();
    await user.keyboard('{ArrowRight}');
    expect(collect).toBeChecked();
    expect(card(collect)).toHaveClass('how-on');
    expect(card(delivery)).not.toHaveClass('how-on');
    // the branch list under it, the same radio cards
    const branch = await screen.findByRole('radio', { name: 'Surat branch' });
    expect(branch).toHaveClass('how-radio');
    expect(screen.queryByText('Deliver to')).toBeNull();
    await user.click(branch);
    expect(branch.closest('label')).toHaveClass('ship-on');
  });
});

describe('#order/<id>: the pickup and Ready for pickup (Ruling 402)', () => {
  it('shows the pickup line, who collects, and Ready for pickup with its step; no approval detail', async () => {
    const ready = detail({
      state: 'ready_for_pickup',
      pickup: { ...pickupView, state: 'ready', stateAt: '2026-11-24T06:00:00.000Z' },
      history: [
        { state: 'received', at: '2026-11-23T03:25:00.000Z' },
        { state: 'approved', at: '2026-11-23T05:00:00.000Z' },
        { state: 'billed', at: '2026-11-24T05:00:00.000Z' },
        { state: 'ready_for_pickup', at: '2026-11-24T06:00:00.000Z' },
      ],
    });
    f.api({ 'GET /cart': [cart], [`GET /orders/${OID}`]: [ok({ data: ready, asOf: AS_OF })] });
    await open(`#order/${OID}`);
    expect(await screen.findAllByText('Ready for pickup')).not.toHaveLength(0);
    expect(
      screen.getAllByText('Self-pickup · Surat branch · Wed 25 Nov, 12–2 PM').length,
    ).toBeGreaterThan(0);
    expect(screen.getByText('Collect from')).toBeInTheDocument();
    expect(screen.getByText('Collected')).toBeInTheDocument(); // the step still to come
    expect(screen.queryByText('Delivered')).toBeNull();
    expect(visible()).not.toMatch(/approval|approver|credit/i);
    expect(visible()).not.toMatch(BANNED_ORDER_WORDS);
  });

  it('a delivery order shows its address in the summary (Amazon-v2: "Delivery address")', async () => {
    const d = detail({
      fulfilment: 'delivery',
      pickup: null,
      shipTo: { name: 'Godown', lines: ['Plot 4, Estate Lane'] },
    });
    f.api({ 'GET /cart': [cart], [`GET /orders/${OID}`]: [ok({ data: d, asOf: AS_OF })] });
    await open(`#order/${OID}`);
    const sum = await screen.findByRole('region', { name: 'Order summary' });
    expect(within(sum).getByRole('heading', { name: 'Delivery address' })).toBeInTheDocument();
    expect(within(sum).getByText('Godown')).toBeInTheDocument();
    expect(within(sum).getByText('Plot 4, Estate Lane')).toBeInTheDocument();
  });
});
