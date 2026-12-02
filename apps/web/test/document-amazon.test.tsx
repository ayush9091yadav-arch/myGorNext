// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEV_DESK_LINES, resolveTeam, type Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import {
  catHome,
  catProduct,
  catSimilar,
  card,
  fakeApi,
  me,
  ok,
  PID,
  type Reply,
} from './helpers/fake-api';
import '../src/styles/tokens.css';
import '../src/styles/base.css';

// Owner 27-11-2026 ("this ??? look at amazon"): the document detail as Amazon's Order Details.
// Synthetic firm, items and figures only.

const NOW = new Date('2026-11-27T06:00:00.000Z');
const FRESH = '2026-11-27T05:45:00.000Z';
const BASE = '/documents?from=2026-04-01&to=2026-11-27';
const DOC = '5f1e2d3c-4b5a-4968-8776-000000000001';

const delivered = {
  state: 'delivered',
  dispatchedOn: '2026-11-19',
  outForDeliveryOn: null,
  deliveredOn: '2026-11-21',
  lrNumber: '5911',
  lrDate: '2026-11-19',
  transporter: 'Mark Express Pvt Ltd',
  ownVehicle: false,
  vehicleNumber: null,
  ewayBillNumber: null,
  ewayBillDate: null,
};
const row = (over: Record<string, unknown> = {}) => ({
  id: DOC,
  code: 'IN',
  number: '105529',
  date: '2026-11-18',
  dueOn: '2026-11-21',
  total: '11800.00',
  cancelled: false,
  status: 'overdue',
  pdf: true,
  delivery: delivered,
  ...over,
});
const line = (over: Record<string, unknown> = {}) => ({
  name: 'Synth TV 43',
  itemCode: 'TV-43',
  model: 'ST-43X',
  productId: PID(1),
  photoId: null,
  units: '2',
  rate: '4000.00',
  discountPct: '0',
  taxable: '8000.00',
  gstPct: '18',
  gstAmount: '1440.00',
  lineTotal: '9440.00',
  ...over,
});
const detail = (r = row()) =>
  ok({
    data: {
      document: r,
      lines: [line()],
      totals: {
        taxable: '10000.00',
        discount: '0.00',
        otherCharges: '0.00',
        cgst: '900.00',
        sgst: '900.00',
        igst: '0.00',
        roundOff: '0.00',
        total: '11800.00',
      },
      shipTo: { lines: ['Plot 9, GIDC', 'SURAT – 394221'], source: 'document' },
      related: [],
    },
    asOf: FRESH,
  });
const team = () => ok({ data: resolveTeam(null, DEV_DESK_LINES), asOf: FRESH });

let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  f = fakeApi();
  window.history.replaceState(null, '', '/#documents');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

async function openDoc(role: Role, routes: Record<string, Reply[]> = {}, ordering = false) {
  f.api({
    'GET /me': [
      ok(
        me({
          role,
          firms: [{ ...me().firms[0]!, role }],
          features: { deliveries: false, messages: false, ordering },
        }),
      ),
    ],
    [`GET ${BASE}`]: [ok({ data: { items: [row()], nextCursor: null }, asOf: FRESH })],
    [`GET /documents/${DOC}`]: [detail()],
    'GET /team': [team()],
    ...routes,
  });
  render(<App />);
  const table = await screen.findByRole('table', { name: /Documents/ });
  const user = userEvent.setup();
  await user.click(within(table).getByRole('button', { name: 'Open IN 105529' }));
  await screen.findByText('Invoice no. 105529');
  return user;
}

describe('document detail like Amazon Order Details (owner 27-11)', () => {
  it('breadcrumb, "Invoice details", the dated | number line and the teal Invoice menu', async () => {
    const user = await openDoc('owner');
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(crumbs).getByRole('button', { name: 'Documents' })).toBeInTheDocument();
    expect(crumbs.querySelector('[aria-current="page"]')).toHaveTextContent('Invoice 105529');
    expect(screen.getByRole('heading', { level: 1, name: 'Invoice details' })).toBeInTheDocument();
    expect(screen.getByText('Invoice dated 18-11-2026')).toBeInTheDocument();
    const menu = document.querySelector('.dd-inv') as HTMLDetailsElement;
    expect(menu.querySelector('summary')).toHaveTextContent('Invoice');
    expect(
      within(menu)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['View PDF', 'Download PDF']); // Share only where the browser can share a file
    await user.click(within(menu).getByRole('button', { name: 'View PDF' }));
    expect(screen.getByRole('region', { name: 'Invoice 105529 PDF' })).toBeInTheDocument();
    // the first crumb goes back to the list
    await user.click(within(crumbs).getByRole('button', { name: 'Documents' }));
    await screen.findByRole('table', { name: /Documents/ });
  });

  it('box 1: Delivered to, Payment as words (no chip), the summary ending in Grand total', async () => {
    await openDoc('owner', {
      'GET /account/outstanding': [
        ok({
          data: {
            overdue: '5000.00',
            dueIn7: '0.00',
            dueLater: '0.00',
            chequesInHand: '0.00',
            total: '5000.00',
            items: [
              {
                id: '5f1e2d3c-4b5a-4968-8776-00000000a001',
                kind: 'document',
                code: 'IN',
                number: '105529',
                postedOn: '2026-11-18',
                dueOn: '2026-11-21',
                overdueDays: 6,
                amount: '11800.00',
                open: '5000.00',
                cheque: null,
              },
            ],
          },
          asOf: FRESH,
        }),
      ],
    });
    const pay = screen.getByRole('region', { name: 'Payment' });
    expect(await within(pay).findByText('Overdue by 6 days')).toHaveClass('is-overdue');
    expect(pay).toHaveTextContent('Due on21-11-2026');
    expect(pay).toHaveTextContent('Still due₹5,000.00');
    // the amount is the summary's Grand total, not repeated here
    expect(pay).not.toHaveTextContent('Invoice amount');
    expect(within(pay).getByRole('link', { name: 'See Outstanding' })).toHaveAttribute(
      'href',
      '#outstanding',
    );
    const sum = screen.getByRole('region', { name: 'Invoice summary' });
    expect(sum).toHaveTextContent(
      'Taxable value₹10,000.00CGST₹900.00SGST₹900.00Grand total₹11,800.00',
    );
    expect(screen.getByRole('region', { name: 'Delivered to' })).toHaveTextContent('Plot 9, GIDC');
  });

  it('box 2: the stage reached as the heading, one line, the tracker always shown (owner 28-11)', async () => {
    await openDoc('owner');
    expect(screen.getByRole('heading', { name: 'Delivered 21 November' })).toBeInTheDocument();
    expect(screen.getByText('Handed over by Mark Express Pvt Ltd · LR 5911')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Delivery progress' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Track delivery' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Hide tracking' })).toBeNull();
  });

  it('the pills: PDF together, Need help? with Report and the desk; never "Go to cart" (owner 28-11)', async () => {
    // the TV is CE: only the CE & SDA desk is offered
    await openDoc('owner', {
      [`GET /catalogue/products/${PID(1)}`]: [catProduct({ category: 'CE' })],
    });
    const pills = screen.getByRole('complementary', { name: 'Actions' });
    await within(pills).findByRole('link', { name: /Call GroNext CE & SDA desk/ });
    expect(
      within(pills)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['View PDF', 'Download PDF', 'Report a problem with this invoice']);
    const pdf = pills.querySelector('.dd-pdf2') as HTMLElement;
    expect(
      within(pdf)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['View PDF', 'Download PDF']);
    const help = pills.querySelector('.dd-help') as HTMLElement;
    expect(within(help).getByRole('heading', { name: 'Need help?' })).toBeInTheDocument();
    expect(
      within(help).getByRole('button', { name: 'Report a problem with this invoice' }),
    ).toBeInTheDocument();
    expect(within(pills).queryByRole('link', { name: /IT desk/ })).toBeNull();
    expect(within(pills).queryByText('Go to cart')).toBeNull();
  });

  it('bands under the page from the catalogue: Buy it again, Related, New launches', async () => {
    await openDoc('owner', {
      'GET /catalogue/home': [
        catHome({ boughtBefore: [card(3)], newLaunches: [card(4, { isNew: true })] }),
      ],
      [`GET /catalogue/products/${PID(1)}/similar`]: [catSimilar([card(5), card(1)])],
    });
    expect(await screen.findByRole('region', { name: 'Buy it again' })).toBeInTheDocument();
    const rel = await screen.findByRole('region', { name: 'Related to items in this invoice' });
    // the invoice's own item is not suggested back
    expect(within(rel).getByText(/Nimbus Book 5/)).toBeInTheDocument();
    expect(within(rel).queryByText(/Nimbus Book 1 /)).toBeNull();
    expect(await screen.findByRole('region', { name: 'New launches' })).toBeInTheDocument();
  });

  it('a phone: Delivered to and the summary are rows that open; Payment stays open', async () => {
    const user = await openDoc('owner');
    // jsdom has no matchMedia: the phone layout
    const toRow = screen.getByRole('button', { name: /Delivered to/ });
    expect(toRow).toHaveAttribute('aria-expanded', 'false');
    expect(toRow).toHaveTextContent(me().firms[0]!.name);
    const body = document.getElementById(toRow.getAttribute('aria-controls') ?? '');
    expect(body).toHaveAttribute('hidden');
    await user.click(toRow);
    expect(toRow).toHaveAttribute('aria-expanded', 'true');
    expect(body).not.toHaveAttribute('hidden');
    expect(screen.getByRole('button', { name: /Invoice summary/ })).toHaveTextContent(
      'Grand total ₹11,800.00',
    );
    expect(screen.queryByRole('button', { name: /^Payment/ })).toBeNull();
  });
});
