// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEV_DESK_LINES, resolveTeam, type Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { fakeApi, me, ok, type Reply } from './helpers/fake-api';
import '../src/styles/tokens.css';
import '../src/styles/base.css';

// Lets a test make the download helper itself throw (try/finally around it).
const throwOnDownload = vi.hoisted(() => ({ on: false }));
vi.mock('../src/account/download', async (orig) => {
  const real = await orig<typeof import('../src/account/download')>();
  return {
    ...real,
    downloadPdf: (...a: Parameters<typeof real.downloadPdf>) =>
      throwOnDownload.on ? Promise.reject(new Error('boom')) : real.downloadPdf(...a),
  };
});

const NOW = new Date('2026-11-20T06:00:00.000Z');
const FRESH = '2026-11-20T05:45:00.000Z';
const BASE = '/documents?from=2026-04-01&to=2026-11-20';

let n = 0;
const row = (over: Record<string, unknown> = {}) => {
  n += 1;
  return {
    id: `5f1e2d3c-4b5a-4968-8776-${String(n).padStart(12, '0')}`,
    code: 'IN',
    number: String(1000 + n),
    date: '2026-10-03',
    dueOn: '2026-11-02',
    total: '11800.00',
    cancelled: false,
    status: 'overdue',
    pdf: true,
    ...over,
  };
};
/** The document rows of the table (month headings left out). */
const docRows = (table: HTMLElement) =>
  within(table)
    .getAllByRole('row')
    .filter((r) => r.classList.contains('row'));
const page = (items: unknown[], nextCursor: string | null = null) =>
  ok({ data: { items, nextCursor }, asOf: FRESH });

let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  n = 0;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  f = fakeApi();
  window.history.replaceState(null, '', '/#documents');
});
afterEach(() => {
  throwOnDownload.on = false;
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

async function open(role: Role, routes: Record<string, Reply[]>, ordering = false) {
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
    ...routes,
  });
  render(<App />);
  await screen.findByRole('heading', { name: 'Documents' });
  return userEvent.setup();
}

describe('documents', () => {
  it('lists documents with their columns', async () => {
    await open('purchaser', {
      [`GET ${BASE}`]: [
        page([
          row({ number: '1234' }),
          row({
            code: 'CN',
            number: '77',
            dueOn: null,
            total: '-1000.00',
            cancelled: true,
            status: 'cancelled',
          }),
          row({ number: '1300', pdf: false }),
        ]),
      ],
    });
    const table = await screen.findByRole('table', { name: /Documents/ });
    expect(
      within(table.querySelector('thead') as HTMLElement)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
      // Ruling 433 (review point 50): Document first, as Outstanding
    ).toEqual(['Document', 'Date', 'Due date', 'Status', 'Total (incl. GST)', 'PDF']);
    // one month heading: its count and the invoices' total (the cancelled CN left out)
    const groups = within(table)
      .getAllByRole('row')
      .filter((r) => r.classList.contains('grp'));
    expect(groups).toHaveLength(1);
    expect(groups[0]).toHaveTextContent(/^October 2026/);
    expect(groups[0]).toHaveTextContent('3 documents, invoices ₹23,600.00');
    const rows = docRows(table);
    expect(rows[0]).toHaveTextContent('Overdue');
    expect(rows[0]).toHaveTextContent('03-10-2026');
    expect(rows[0]).toHaveTextContent('IN 1234');
    expect(rows[0]).toHaveTextContent('02-11-2026');
    expect(rows[0]).toHaveTextContent('₹11,800.00');
    expect(
      within(rows[0] as HTMLElement).getByRole('button', { name: 'Download PDF of IN 1234' }),
    ).toBeInTheDocument();
    expect(rows[1]).toHaveTextContent('CN 77');
    expect(rows[1]).toHaveTextContent('Cancelled');
    expect(within(rows[2] as HTMLElement).queryByRole('button', { name: /PDF/ })).toBeNull();
    expect(rows[2]).toHaveTextContent('PDF not available yet');
    expect(document.body.textContent).not.toMatch(/credit limit|available credit|stock|dealer/i);
  });

  it('documents filter and search build the query', async () => {
    const user = await open('owner', {
      [`GET ${BASE}`]: [page([row()])],
      [`GET /documents?type=CN&from=2026-04-01&to=2026-11-20`]: [page([row({ code: 'CN' })])],
      [`GET /documents?type=CN&from=2026-04-01&to=2026-11-20&q=77`]: [page([])],
    });
    await screen.findByRole('table', { name: /Documents/ });
    const types = screen.getByRole('navigation', { name: 'Document type' });
    expect(
      within(types)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual(['All documents', 'Invoices (IN)', 'Credit notes (CN)', 'Goods returns (GR)']);
    // phone labels are the codes; the full name stays the accessible name
    expect(
      within(types)
        .getAllByRole('button')
        .map((b) => b.querySelector('.tr-short')?.textContent),
    ).toEqual(['All', 'IN', 'CN', 'GR']);
    expect(within(types).getByRole('button', { name: 'All documents' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(within(types).getByRole('button', { name: 'Credit notes (CN)' }));
    await waitFor(() =>
      expect(f.sent('GET', '/documents?type=CN&from=2026-04-01&to=2026-11-20')).toHaveLength(1),
    );
    await user.type(screen.getByRole('searchbox', { name: 'Search by number' }), '77');
    // Debounced: one request for the whole word, none for "7".
    await waitFor(() =>
      expect(f.sent('GET', '/documents?type=CN&from=2026-04-01&to=2026-11-20&q=77')).toHaveLength(
        1,
      ),
    );
    expect(f.sent('GET', '/documents?type=CN&from=2026-04-01&to=2026-11-20&q=7')).toHaveLength(0);
    expect(await screen.findByText('No documents found')).toBeInTheDocument();
  });

  it('viewer sees no PDF button', async () => {
    await open('viewer', { [`GET ${BASE}`]: [page([row(), row({ pdf: false })])] });
    const table = await screen.findByRole('table', { name: /Documents/ });
    expect(within(table).queryByRole('button', { name: /PDF/ })).toBeNull();
    expect(within(table).queryByText(/PDF/)).toBeNull();
    // Ruling 346: the number still opens the document (its summary and delivery).
    expect(within(table).getAllByRole('button', { name: /^Open / }).length).toBeGreaterThan(0);
  });

  it('load more appends the next page', async () => {
    const user = await open('owner', {
      [`GET ${BASE}`]: [page([row(), row()], 'c-2')],
      [`GET ${BASE}&cursor=c-2`]: [page([row({ number: '9001' })], null)],
    });
    const table = await screen.findByRole('table', { name: /Documents/ });
    expect(docRows(table)).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(docRows(table)).toHaveLength(3));
    expect(docRows(table)[2]).toHaveTextContent('IN 9001');
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('a document PDF over the limit says so', async () => {
    const r = row({ number: '1234' });
    const user = await open('owner', {
      [`GET ${BASE}`]: [page([r])],
      [`GET /documents/${r.id}/pdf`]: [
        { status: 429, body: { error: { code: 'rate_limited', message: 'x', requestId: 'r' } } },
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Download PDF of IN 1234' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many downloads. Try again later.',
    );
  });

  it('a row without a PDF keeps the amount column and says so on line 2', async () => {
    await open('owner', { [`GET ${BASE}`]: [page([row(), row({ number: '1300', pdf: false })])] });
    const table = await screen.findByRole('table', { name: /Documents/ });
    const [withPdf, without] = docRows(table);
    expect(withPdf?.className).not.toContain('no-file');
    expect(without?.className).toContain('no-file');
    const cells = within(without as HTMLElement).getAllByRole('cell');
    expect(cells.at(-1)).toHaveTextContent('PDF not available yet');
    expect(cells.at(-2)).toHaveTextContent('₹11,800.00');
  });

  it('a count line shows when a type or a search narrows the list', async () => {
    const user = await open('owner', {
      [`GET ${BASE}`]: [page([row(), row()])],
      [`GET /documents?type=IN&from=2026-04-01&to=2026-11-20`]: [page([row(), row()], 'c-9')],
      [`GET /documents?type=GR&from=2026-04-01&to=2026-11-20`]: [page([row({ code: 'GR' })])],
    });
    await screen.findByRole('table', { name: /Documents/ });
    expect(screen.queryByRole('status')).toBeNull();
    const types = screen.getByRole('navigation', { name: 'Document type' });
    await user.click(within(types).getByRole('button', { name: 'Invoices (IN)' }));
    expect(await screen.findByText('2 documents shown, more to load')).toBeInTheDocument();
    await user.click(within(types).getByRole('button', { name: 'Goods returns (GR)' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/^1 document$/));
  });

  it('the search clear button empties the search', async () => {
    const user = await open('owner', {
      [`GET ${BASE}`]: [page([row()]), page([row()])],
      [`GET ${BASE}&q=12`]: [page([])],
    });
    await screen.findByRole('table', { name: /Documents/ });
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
    const box = screen.getByRole('searchbox', { name: 'Search by number' });
    await user.type(box, '12');
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(box).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
  });

  it('a download that throws never leaves the PDF buttons busy', async () => {
    const r = row({ number: '1234' });
    const user = await open('owner', { [`GET ${BASE}`]: [page([r])] });
    throwOnDownload.on = true;
    const btn = await screen.findByRole('button', { name: 'Download PDF of IN 1234' });
    await user.click(btn);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The PDF could not be downloaded. Try again.',
    );
    expect(btn).not.toBeDisabled();
    expect(btn).not.toHaveAttribute('aria-busy');
  });

  it('status chips filter invoices and show their counts (decision 90)', async () => {
    const user = await open('owner', {
      [`GET ${BASE}`]: [page([row(), row({ status: 'paid' })])],
      [`GET ${BASE}&status=overdue`]: [page([row()])],
      [`GET /documents/summary?from=2026-04-01&to=2026-11-20`]: [
        ok({
          data: {
            from: '2026-04-01',
            to: '2026-11-20',
            byType: {
              IN: { count: 2, total: '23600.00' },
              CN: { count: 1, total: '-1000.00' },
              GR: { count: 0, total: '0.00' },
            },
            byStatus: { paid: 1, part_paid: 0, due: 0, overdue: 1, credit: 1, cancelled: 0 },
          },
          asOf: FRESH,
        }),
      ],
    });
    const table = await screen.findByRole('table', { name: /Documents/ });
    expect(docRows(table)[1]).toHaveTextContent('Paid');
    const chips = screen.getByRole('group', { name: 'Status' });
    expect(
      within(chips)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Any status', 'Paid1', 'Part paid0', 'Due0', 'Overdue1']);
    // the type rail carries each type's count and total
    const types = screen.getByRole('navigation', { name: 'Document type' });
    expect(within(types).getByRole('button', { name: 'Invoices (IN)' })).toHaveTextContent(
      '₹23,600.00',
    );
    await user.click(within(chips).getByRole('button', { name: /^Overdue/ }));
    await waitFor(() => expect(f.sent('GET', `${BASE}&status=overdue`)).toHaveLength(1));
    // credit notes and returns have no status: the chips go
    await user.click(within(types).getByRole('button', { name: 'Credit notes (CN)' }));
    expect(screen.queryByRole('group', { name: 'Status' })).toBeNull();
  });

  it('never shows an open balance on a document (Ruling 80)', async () => {
    await open('owner', {
      [`GET ${BASE}`]: [page([row({ status: 'part_paid', dueOn: '2026-12-30' })])],
    });
    const table = await screen.findByRole('table', { name: /Documents/ });
    expect(docRows(table)[0]).toHaveTextContent('Part paid');
    expect(document.body.textContent).not.toMatch(/balance|open amount/i);
  });
});

describe('document detail and delivery on the invoice (Rulings 345, 346)', () => {
  const delivery = {
    state: 'delivered',
    dispatchedOn: '2026-10-04',
    outForDeliveryOn: null,
    deliveredOn: '2026-10-06',
    lrNumber: 'LR-77',
    lrDate: '2026-10-04',
    transporter: 'Mark Express Pvt Ltd',
    ownVehicle: false,
    vehicleNumber: null,
    ewayBillNumber: '602223636020',
    ewayBillDate: '2026-10-03',
  };

  it('a row shows the delivery chip; opening it shows the timeline, dispatch details, lines and totals', async () => {
    const r = row({ number: '1234', delivery });
    const user = await open('purchaser', {
      [`GET ${BASE}`]: [page([r])],
      [`GET /documents/${r.id}`]: [
        ok({
          data: {
            document: r,
            lines: [
              {
                name: 'Synth TV 43',
                itemCode: 'TV-43',
                model: 'ST-43X',
                productId: '00000000-0000-4000-8000-000000000001',
                units: '2',
                rate: '4000.00',
                discountPct: '0',
                taxable: '8000.00',
                gstPct: '18',
                gstAmount: '1440.00',
                lineTotal: '9440.00',
              },
            ],
            totals: {
              taxable: '10000.00',
              discount: '0.00',
              otherCharges: '0.01',
              cgst: '900.00',
              sgst: '900.00',
              igst: '0.00',
              roundOff: '-0.01',
              total: '11800.00',
            },
          },
          asOf: FRESH,
        }),
      ],
    });
    const table = await screen.findByRole('table', { name: /Documents/ });
    expect(within(table).getByText('Delivered 06-10')).toBeInTheDocument();
    await user.click(within(table).getByRole('button', { name: 'Open IN 1234' }));
    await screen.findByText('Invoice no. 1234');
    expect(await screen.findByText('Synth TV 43')).toHaveAttribute(
      'href',
      '#product/00000000-0000-4000-8000-000000000001',
    );
    // the tracker opens from "Track delivery" (owner 27-11, Amazon's Track package)
    expect(screen.queryByText('Dispatch details')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Track delivery' }));
    const body = document.body.textContent ?? '';
    for (const w of [
      'Invoiced',
      'Dispatched',
      'Delivered',
      'Dispatch details',
      'Mark Express Pvt Ltd',
      'LR-77',
      '602223636020',
      '2 × ₹4,000.00',
      'Model ST-43X · TV-43',
      'Taxable value',
      'CGST',
      'SGST',
      '₹11,800.00',
    ])
      expect(body).toContain(w);
    // A charge under ₹1 sits inside the round-off: 0.01 - 0.01 = 0, so neither line shows.
    expect(body).not.toMatch(/Other charges|Round-off|IGST/);
    expect(body).not.toMatch(/expected|arriv|estimat|stock|warehouse|serial/i);
    await user.click(screen.getByRole('button', { name: 'Documents' }));
    await screen.findByRole('table', { name: /Documents/ });
  });

  it('a viewer opens the summary and delivery but never asks for the lines', async () => {
    const r = row({ number: '1234', delivery, pdf: false });
    const user = await open('viewer', { [`GET ${BASE}`]: [page([r])] });
    const table = await screen.findByRole('table', { name: /Documents/ });
    await user.click(within(table).getByRole('button', { name: 'Open IN 1234' }));
    expect(await screen.findByText(/Handed over by Mark Express Pvt Ltd/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Track delivery' }));
    expect(screen.getByText('Mark Express Pvt Ltd')).toBeInTheDocument();
    expect(f.sent('GET', `/documents/${r.id}`)).toHaveLength(0);
  });
});

describe('rich document detail (Ruling 351)', () => {
  const PID = '00000000-0000-4000-8000-000000000001';
  const PHOTO = '00000000-0000-4000-8000-0000000000a1';
  const PID2 = '00000000-0000-4000-8000-000000000002';
  const delivered = {
    state: 'delivered',
    dispatchedOn: '2026-10-04',
    outForDeliveryOn: null,
    deliveredOn: '2026-10-06',
    lrNumber: null,
    lrDate: null,
    transporter: null,
    ownVehicle: false,
    vehicleNumber: null,
    ewayBillNumber: null,
    ewayBillDate: null,
  };
  const lineOf = (over: Record<string, unknown> = {}) => ({
    name: 'Synth TV 43',
    itemCode: 'TV-43',
    model: 'ST-43X',
    productId: PID,
    photoId: PHOTO,
    units: '2',
    rate: '4000.00',
    discountPct: '0',
    taxable: '8000.00',
    gstPct: '18',
    gstAmount: '1440.00',
    lineTotal: '9440.00',
    ...over,
  });
  const detail = (r: ReturnType<typeof row>, over: Record<string, unknown> = {}) =>
    ok({
      data: {
        document: r,
        lines: [
          lineOf(),
          lineOf({
            name: 'Old Fan',
            itemCode: 'FAN-1',
            model: null,
            productId: null,
            photoId: null,
          }),
        ],
        totals: null,
        shipTo: { lines: ['Plot 9, GIDC', 'SURAT – 394221'], source: 'document' },
        related: [
          {
            id: '5f1e2d3c-4b5a-4968-8776-00000000c001',
            code: 'CN',
            number: '9001',
            date: '2026-10-20',
            total: '1180.00',
            cancelled: false,
          },
        ],
        ...over,
      },
      asOf: FRESH,
    });
  const outstanding = (number: string) =>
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
            number,
            postedOn: '2026-10-03',
            dueOn: '2026-11-02',
            overdueDays: 18,
            amount: '11800.00',
            open: '5000.00',
            cheque: null,
          },
        ],
      },
      asOf: FRESH,
    });
  const team = () => ok({ data: resolveTeam(null, DEV_DESK_LINES), asOf: FRESH });

  it('status headline and bar, delivered to, payment from Outstanding, photo rows, actions, related', async () => {
    const r = row({ number: '1234', delivery: delivered, status: 'part_paid' });
    const user = await open('owner', {
      [`GET ${BASE}`]: [page([r])],
      [`GET /documents/${r.id}`]: [detail(r)],
      'GET /account/outstanding': [outstanding('1234')],
      'GET /team': [team()],
    });
    const table = await screen.findByRole('table', { name: /Documents/ });
    await user.click(within(table).getByRole('button', { name: 'Open IN 1234' }));
    expect(await screen.findByRole('heading', { name: 'Delivered 6 October' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Track delivery' }));
    const bar = screen.getByRole('list', { name: 'Delivery progress' });
    expect(
      within(bar)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      'Invoiced03-10-2026',
      'Dispatched04-10-2026',
      'Out for delivery',
      'Delivered06-10-2026',
    ]);
    // Only a delivered day and a dispatched day: the dispatch facts block shows just the latter.
    expect(screen.getByText('Dispatched on')).toBeInTheDocument();
    expect(screen.queryByText('Delivered on')).toBeNull();
    const to = await screen.findByRole('region', { name: 'Delivered to' });
    expect(to).toHaveTextContent('Plot 9, GIDC');
    const pay = await screen.findByRole('region', { name: 'Payment' });
    await waitFor(() => expect(pay).toHaveTextContent('Still due₹5,000.00'));
    expect(pay).toHaveTextContent('Overdue by 18 days');
    expect(pay.querySelector('.badge')).toBeNull();
    // Photo thumbnail from the catalogue; a placeholder for an item not in it.
    const imgs = document.querySelectorAll('.dd-thumb img');
    expect(imgs).toHaveLength(1);
    expect(imgs[0]?.getAttribute('src')).toContain(`/catalogue/photos/${PHOTO}?size=thumb`);
    // Ordering off: no Buy it again.
    expect(screen.queryByRole('button', { name: /^Buy/ })).toBeNull();
    const actions = screen.getByRole('complementary', { name: 'Actions' });
    expect(within(actions).getByRole('button', { name: 'Download PDF' })).toBeInTheDocument();
    expect(within(actions).getByRole('link', { name: /Call GroNext IT desk/ })).toHaveAttribute(
      'href',
      `tel:${DEV_DESK_LINES.it}`,
    );
    const body = document.body.textContent ?? '';
    expect(body).not.toMatch(/expected|arriv|estimat|stock|warehouse|serial|owner/i);
    // Related: the credit note opens over the invoice; Back returns to it.
    f.api({
      'GET /documents/5f1e2d3c-4b5a-4968-8776-00000000c001': [
        detail(
          row({
            id: '5f1e2d3c-4b5a-4968-8776-00000000c001',
            code: 'CN',
            number: '9001',
            status: 'credit',
            dueOn: null,
          }),
          { related: [] },
        ),
      ],
    });
    await user.click(screen.getByRole('button', { name: /Credit note 9001/ }));
    await screen.findByText('Credit note no. 9001');
    await user.click(screen.getByRole('button', { name: 'Invoice 1234' }));
    await screen.findByText('Invoice no. 1234');
  });

  it('Ruling 401: View PDF opens the PDF on the page in the file viewer; Download stays', async () => {
    const r = row({ number: '1234', delivery: delivered, status: 'part_paid' });
    const user = await open('owner', {
      [`GET ${BASE}`]: [page([r])],
      [`GET /documents/${r.id}`]: [detail(r)],
      'GET /account/outstanding': [outstanding('1234')],
      'GET /team': [team()],
    });
    const table = await screen.findByRole('table', { name: /Documents/ });
    await user.click(within(table).getByRole('button', { name: 'Open IN 1234' }));
    await screen.findByText('Invoice no. 1234');
    expect(document.querySelector('iframe')).toBeNull();
    const views = screen.getAllByRole('button', { name: 'View PDF' });
    expect(views.length).toBeGreaterThan(0);
    await user.click(views[0] as HTMLElement);
    const viewer = screen.getByRole('region', { name: 'Invoice 1234 PDF' });
    const frame = viewer.querySelector('iframe');
    expect(frame?.getAttribute('src')).toBe(`/v1/documents/${r.id}/pdf?as=view`);
    expect(frame?.getAttribute('title')).toBe('Invoice 1234 PDF');
    expect(within(viewer).getByRole('button', { name: 'Download' })).toBeInTheDocument();
    const actions = screen.getByRole('complementary', { name: 'Actions' });
    expect(within(actions).getByRole('button', { name: 'Download PDF' })).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Hide PDF' })[0] as HTMLElement);
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('report a problem opens with the document named; Back returns to the document', async () => {
    const r = row({ number: '1234', delivery: delivered });
    const user = await open('accounts', {
      [`GET ${BASE}`]: [page([r])],
      [`GET /documents/${r.id}`]: [detail(r)],
      'GET /issues': [ok({ data: { items: [] }, asOf: FRESH })],
    });
    const table = await screen.findByRole('table', { name: /Documents/ });
    await user.click(within(table).getByRole('button', { name: 'Open IN 1234' }));
    await user.click(
      await screen.findByRole('button', { name: 'Report a problem with this invoice' }),
    );
    expect(await screen.findByRole('textbox', { name: 'What happened?' })).toHaveValue(
      'Invoice 1234 dated 03-10-2026: ',
    );
    await user.click(screen.getByRole('button', { name: 'Invoice 1234' }));
    await screen.findByText('Invoice no. 1234');
  });

  it('buy it again: only for a role that may order, only items in the catalogue', async () => {
    const r = row({ number: '1234' });
    const cart = ok({
      data: {
        lines: [
          {
            id: '00000000-0000-4000-8000-0000000000c1',
            product: {
              id: PID,
              name: 'Synth TV 43',
              brand: 'Synth',
              model: 'ST-43X',
              category: 'CE',
              photo: null,
            },
            units: 2,
            unitPriceInclGst: '4720.00',
            lineTotalInclGst: '9440.00',
            priceWas: null,
            bundle: null,
            problem: null,
          },
        ],
        units: 2,
        totalInclGst: '9440.00',
        ready: true,
        saved: [],
      },
      asOf: FRESH,
    });
    const user = await open(
      'purchaser',
      {
        [`GET ${BASE}`]: [page([r])],
        [`GET /documents/${r.id}`]: [detail(r)],
        'POST /cart/lines': [cart],
      },
      true,
    );
    const table = await screen.findByRole('table', { name: /Documents/ });
    await user.click(within(table).getByRole('button', { name: 'Open IN 1234' }));
    const buy = await screen.findAllByRole('button', { name: /^Buy .*again/ });
    // One line is in the catalogue: its own button, and no "Buy all".
    expect(buy.map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual([
      'Buy Synth TV 43 again',
    ]);
    await user.click(buy[0]!);
    expect(await screen.findByText(/2 in your cart/)).toBeInTheDocument();
    expect(f.sent('POST', '/cart/lines')).toHaveLength(1);
  });

  it('Ruling 406: Buy all again is one server call for the invoice, with the summary', async () => {
    const r = row({ number: '1234' });
    const two = detail(r, {
      lines: [lineOf(), lineOf({ name: 'Synth TV 55', productId: PID2 })],
    });
    const user = await open(
      'owner',
      {
        [`GET ${BASE}`]: [page([r])],
        [`GET /documents/${r.id}`]: [two],
        'POST /cart/buy-again': [
          ok({
            data: {
              lines: [],
              saved: [],
              units: 0,
              totalInclGst: '0.00',
              ready: false,
              added: 1,
              skipped: 1,
            },
            asOf: FRESH,
          }),
        ],
      },
      true,
    );
    const table = await screen.findByRole('table', { name: /Documents/ });
    await user.click(within(table).getByRole('button', { name: 'Open IN 1234' }));
    // each line keeps its own Buy it again
    expect(
      await screen.findByRole('button', { name: 'Buy Synth TV 55 again' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Buy all 2 again' }));
    expect(await screen.findByText('1 item added · 1 no longer listed')).toBeInTheDocument();
    const sent = (
      globalThis.fetch as unknown as { mock: { calls: [string, RequestInit?][] } }
    ).mock.calls
      .filter(([u, i]) => u === '/v1/cart/buy-again' && i?.method === 'POST')
      .map(([, i]) => JSON.parse(String(i?.body)));
    expect(sent).toEqual([{ documentId: r.id }]);
    expect(f.sent('POST', '/cart/lines')).toHaveLength(0);
  });

  it('Ruling 406: accounts never sees Buy again on an invoice', async () => {
    const r = row({ number: '1234' });
    const user = await open(
      'accounts',
      {
        [`GET ${BASE}`]: [page([r])],
        [`GET /documents/${r.id}`]: [
          detail(r, { lines: [lineOf(), lineOf({ name: 'Synth TV 55', productId: PID2 })] }),
        ],
      },
      true,
    );
    const table = await screen.findByRole('table', { name: /Documents/ });
    await user.click(within(table).getByRole('button', { name: 'Open IN 1234' }));
    await screen.findByText('Synth TV 55');
    expect(screen.queryByRole('button', { name: /^Buy/ })).toBeNull();
  });

  it.each([
    ['GR', 'Pickup address'],
    ['CN', 'Your address'],
  ] as const)('the address box on a %s is "%s" (owner 23-11-2026)', async (code, title) => {
    const r = row({ code, status: 'credit', dueOn: null });
    const user = await open('owner', {
      [`GET ${BASE}`]: [page([r])],
      [`GET /documents/${r.id}`]: [detail(r, { related: [] })],
      'GET /account/outstanding': [outstanding('1234')],
      'GET /team': [team()],
    });
    const table = await screen.findByRole('table', { name: /Documents/ });
    await user.click(within(table).getByRole('button', { name: `Open ${code} ${r.number}` }));
    const box = await screen.findByRole('region', { name: title });
    expect(box).toHaveTextContent('Plot 9, GIDC');
    expect(screen.queryByRole('region', { name: 'Delivered to' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Your delivery address' })).toBeNull();
  });

  it('a viewer sees status and payment, never items, address or related documents', async () => {
    const r = row({ number: '1234', delivery: delivered, pdf: false });
    const user = await open('viewer', {
      [`GET ${BASE}`]: [page([r])],
      'GET /account/outstanding': [outstanding('1234')],
    });
    const table = await screen.findByRole('table', { name: /Documents/ });
    await user.click(within(table).getByRole('button', { name: 'Open IN 1234' }));
    expect(await screen.findByRole('heading', { name: 'Delivered 6 October' })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Payment' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Delivered to' })).toBeNull();
    expect(screen.queryByText('Related documents')).toBeNull();
    expect(f.sent('GET', `/documents/${r.id}`)).toHaveLength(0);
  });
});
