// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEV_DESK_LINES, resolveTeam, type Me, type Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import {
  FIRM_A,
  FIRM_B,
  OID,
  apiError,
  catOffer,
  catProduct,
  fakeApi,
  held,
  me,
  ok,
} from './helpers/fake-api';

// Your GroNext team and Report a problem (plan 9, rulings 139-150). Every name, number and
// report here is synthetic.

const NOW = new Date('2026-11-20T06:00:00.000Z'); // 11:30 IST
const AS_OF = '2026-11-20T05:45:00.000Z';

let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  f = fakeApi();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const as = (role: Role): Me => me({ role, firms: [{ ...FIRM_A, role }] });

const named = () =>
  ok({
    data: resolveTeam(
      {
        territory: 'Sample West',
        buys: ['IT', 'CE'],
        salesPerson: 'Asha Sample',
        owners: { IT: 'Ravi Sample', CE: null, SDA: null },
      },
      DEV_DESK_LINES,
    ),
    asOf: AS_OF,
  });
const desks = () => ok({ data: resolveTeam(null, DEV_DESK_LINES), asOf: AS_OF });

const ISSUE = (n: number, over: Record<string, unknown> = {}) => ({
  id: `3d000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  ref: `PP-3D000000`,
  type: 'ledger_mismatch',
  text: 'The ledger shows IN 2001 twice.',
  status: 'open',
  createdAt: '2026-11-19T05:00:00.000Z',
  updatedAt: '2026-11-19T05:00:00.000Z',
  ...over,
});
const issues = (items: unknown[]) => ok({ data: { items }, asOf: NOW.toISOString() });

async function open(hash: string, m: Me = me()) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(m)] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

const team = () => screen.getByRole('complementary', { name: 'Your GroNext team' });
const telLinks = () =>
  [...document.querySelectorAll('a[href^="tel:"]')].map((a) => a.getAttribute('href'));
const DESK_TELS = [`tel:${DEV_DESK_LINES.it}`, `tel:${DEV_DESK_LINES.ce_sda}`];
const GENERAL_TEL = 'tel:+910000000000';

describe('team card on Home', () => {
  it('names per category, the territory, desk lines only, and Report a problem', async () => {
    f.api({ 'GET /team': [named()] });
    await open('');
    await screen.findByText('Ravi Sample');
    const t = within(team());
    expect(t.getByText('Territory: Sample West')).toBeInTheDocument();
    const rows = t.getAllByRole('listitem').map((li) => li.textContent);
    expect(rows).toEqual([
      expect.stringMatching(/^ITRavi SampleIT line \+91 00000 00101Call$/),
      expect.stringMatching(/^CEAsha SampleCE & SDA line \+91 00000 00102Call$/),
      expect.stringMatching(/^SDAGroNext CE & SDA deskCE & SDA line \+91 00000 00102Call$/),
    ]);
    expect(t.getByRole('link', { name: 'Call Ravi Sample, IT line' })).toHaveAttribute(
      'href',
      `tel:${DEV_DESK_LINES.it}`,
    );
    expect(t.getByRole('link', { name: 'Report a problem' })).toHaveAttribute('href', '#report');
    // every number on the card is a desk line: never a personal mobile, never WhatsApp
    for (const a of team().querySelectorAll('a[href^="tel:"]'))
      expect(DESK_TELS).toContain(a.getAttribute('href'));
    expect(team().textContent).not.toMatch(/whatsapp|dealer|coming soon|not assigned/i);
    expect(document.querySelector('a[href*="wa.me"], a[href*="whatsapp"]')).toBeNull();
  });

  it('desks only: IT, then one CE & SDA card; never empty', async () => {
    f.api({ 'GET /team': [desks()] });
    await open('');
    await screen.findByText('GroNext IT desk');
    const t = within(team());
    expect(t.getByText('GroNext CE & SDA desk')).toBeInTheDocument();
    expect(t.getAllByRole('listitem')).toHaveLength(2);
    expect(t.queryByText(/Territory/)).toBeNull();
  });

  it('until the team read answers, or when it fails, the general help card stands in', async () => {
    const h = held(desks());
    f.api({ 'GET /team': [h.reply] });
    await open('');
    await screen.findByRole('complementary', { name: 'Your GroNext team' });
    await waitFor(() => expect(f.sent('GET', '/account/summary').length).toBeGreaterThan(0));
    expect(within(team()).getByRole('link', { name: /Need help\?/ })).toHaveAttribute(
      'href',
      GENERAL_TEL,
    );
    h.release();
    expect(await screen.findByText('GroNext IT desk')).toBeInTheDocument();
    cleanup();
    f.api({ 'GET /team': [apiError(500, 'internal')] });
    await open('');
    await waitFor(() => expect(f.sent('GET', '/team').length).toBeGreaterThan(1));
    await waitFor(() =>
      expect(within(team()).queryByRole('link', { name: /Need help\?/ })).not.toBeNull(),
    );
    const t2 = within(team());
    expect(t2.getByRole('link', { name: /Need help\?/ })).toBeInTheDocument();
    expect(t2.getByRole('link', { name: 'Report a problem' })).toBeInTheDocument();
  });

  it('every role sees the team card', async () => {
    for (const role of ['owner', 'accounts', 'purchaser', 'viewer'] as const) {
      f.api({ 'GET /team': [named()] });
      await open('', as(role));
      expect(await screen.findByText('Ravi Sample')).toBeInTheDocument();
      cleanup();
    }
  });

  it('a firm switch drops the team card (Ruling 138)', async () => {
    const two = me({
      firms: [
        { ...FIRM_A, role: 'owner' },
        { ...FIRM_B, role: 'owner' },
      ],
    });
    f.api({ 'GET /team': [named()] });
    const user = await open('', two);
    expect(await screen.findByText('Ravi Sample')).toBeInTheDocument();
    const b = held(desks());
    f.api({
      'POST /me/firm': [ok({ firm: FIRM_B, role: 'owner' })],
      'GET /me': [ok({ ...two, firm: { ...FIRM_B, code: 'C-DEV-0002' } })],
      'GET /team': [b.reply],
    });
    await user.click(screen.getAllByRole('button', { name: /Switch Business Partner$/ })[0]!);
    await user.click(screen.getByRole('button', { name: (n) => n.startsWith(`${FIRM_B.name},`) }));
    await waitFor(() => expect(screen.getByRole('banner')).toHaveTextContent(FIRM_B.name));
    expect(screen.queryByText('Ravi Sample')).toBeNull();
    b.release();
    expect(await screen.findByText('GroNext IT desk')).toBeInTheDocument();
    expect(screen.queryByText('Ravi Sample')).toBeNull();
  });
});

describe('team card on product and offer pages', () => {
  const PRODUCT = '7b000000-0000-4000-8000-000000000001';

  it("a product shows its category's card with the desk line", async () => {
    f.api({ [`GET /catalogue/products/${PRODUCT}`]: [catProduct()], 'GET /team': [named()] });
    await open(`#product/${PRODUCT}`);
    // The first product page of this file: two reads, and slow when every suite runs at once.
    const link = await screen.findByRole(
      'link',
      { name: /Need details\? Call Ravi Sample/ },
      { timeout: 5000 },
    );
    expect(link).toHaveAttribute('href', `tel:${DEV_DESK_LINES.it}`);
    expect(link).toHaveTextContent('IT line +91 00000 00101');
  });

  it('a product in Other keeps the general help card', async () => {
    f.api({
      [`GET /catalogue/products/${PRODUCT}`]: [catProduct({ category: 'OTHER' })],
      'GET /team': [named()],
    });
    await open(`#product/${PRODUCT}`);
    const link = await screen.findByRole('link', { name: /Need details\? Call your GroNext team/ });
    expect(link).toHaveAttribute('href', GENERAL_TEL);
  });

  it("an offer shows its category's card (SDA not bought: the desk)", async () => {
    f.api({
      [`GET /catalogue/offers/${OID(1)}`]: [catOffer({ category: 'SDA' })],
      'GET /team': [named()],
    });
    await open(`#offer/${OID(1)}`);
    const link = await screen.findByRole('link', {
      name: /Questions on this offer\? Call GroNext CE & SDA desk/,
    });
    expect(link).toHaveAttribute('href', `tel:${DEV_DESK_LINES.ce_sda}`);
  });
});

describe('Report a problem', () => {
  it('Account links to it; the page sits under the Account tab', async () => {
    f.api({ 'GET /issues': [issues([])] });
    const user = await open('#account');
    await user.click(await screen.findByRole('link', { name: 'Report a problem' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Report a problem' }),
    ).toBeInTheDocument();
    const nav = within(screen.getByRole('navigation', { name: 'Main' }));
    expect(nav.getByRole('link', { name: 'You' })).toHaveAttribute('aria-current', 'page');
    expect(
      await screen.findByText('You have not reported a problem in the last 6 months.'),
    ).toBeInTheDocument();
  });

  it('sends type and text only, then lists it with its status and reply line', async () => {
    const sent = ISSUE(2, {
      type: 'other',
      text: 'Please call me about\nthe last bill.',
      ref: 'PP-3D000000',
    });
    f.api({
      'GET /issues': [issues([]), issues([sent])],
      'POST /issues': [ok({ data: sent }, 201)],
    });
    const user = await open('#report');
    await screen.findByText('You have not reported a problem in the last 6 months.');
    await user.selectOptions(screen.getByLabelText('What is it about?'), 'other');
    await user.type(screen.getByLabelText('What happened?'), 'Please call me about the last bill.');
    await user.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Sent. Your reference is PP-3D000000. We reply within 1 working day.',
    );
    const body = JSON.parse(
      (vi.mocked(fetch).mock.calls.find((c) => (c[1] as RequestInit)?.method === 'POST')?.[1]
        ?.body as string) ?? '{}',
    );
    expect(body).toEqual({ type: 'other', text: 'Please call me about the last bill.' });
    const list = within(screen.getByRole('region', { name: 'Your reports' }));
    expect(await list.findByText('Open')).toBeInTheDocument();
    expect(list.getByText('We reply within 1 working day')).toBeInTheDocument();
    expect(list.getByText(/PP-3D000000, sent 19-11-2026/)).toBeInTheDocument();
  });

  it('text is shown as text, never as HTML', async () => {
    f.api({
      'GET /issues': [
        issues([
          ISSUE(3, { text: '<img src=x onerror=alert(1)> <b>bold</b> line', status: 'resolved' }),
        ]),
      ],
    });
    await open('#report');
    expect(
      await screen.findByText('<img src=x onerror=alert(1)> <b>bold</b> line'),
    ).toBeInTheDocument();
    expect(document.querySelector('.report-text img, .report-text b')).toBeNull();
    // resolved: no reply line
    expect(screen.queryByText('We reply within 1 working day')).toBeNull();
    expect(screen.getByText('Resolved')).toBeInTheDocument();
  });

  it('statuses and the privacy line; no countdown', async () => {
    f.api({
      'GET /issues': [
        issues([
          ISSUE(4, { type: 'privacy', text: 'Please send a copy of my data.' }),
          ISSUE(5, { status: 'in_progress', updatedAt: '2026-11-20T04:00:00.000Z' }),
        ]),
      ],
    });
    await open('#report');
    expect(await screen.findByText('Acknowledged within 1 working day')).toBeInTheDocument();
    expect(screen.getByText('In progress')).toBeInTheDocument();
    expect(screen.getByText(/updated 20-11-2026/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/hours? left|\d+h \d+m|overdue by/i);
  });

  it('asks for a type and 10 characters before sending; shows the limit answer', async () => {
    f.api({ 'GET /issues': [issues([])], 'POST /issues': [apiError(429, 'issue_limit')] });
    const user = await open('#report');
    await user.click(await screen.findByRole('button', { name: 'Send report' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose what the problem is about.');
    await user.selectOptions(screen.getByLabelText('What is it about?'), 'delivery');
    await user.type(screen.getByLabelText('What happened?'), 'late');
    await user.click(screen.getByRole('button', { name: 'Send report' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Write at least 10 characters');
    expect(f.sent('POST', '/issues')).toHaveLength(0);
    await user.type(screen.getByLabelText('What happened?'), ' by two days');
    await user.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You have sent as many reports as we can take for now. Please call your GroNext team.',
    );
  });

  it('every role may report; copy never says dealer, WhatsApp or coming soon', async () => {
    for (const role of ['owner', 'accounts', 'purchaser', 'viewer'] as const) {
      f.api({ 'GET /issues': [issues([])] });
      await open('#report', as(role));
      expect(await screen.findByRole('button', { name: 'Send report' })).toBeInTheDocument();
      const text = document.body.textContent ?? '';
      expect(text).not.toMatch(/dealer|whatsapp|coming soon|pay now|credit limit|scheme/i);
      // the only numbers to call are the configured lines
      for (const href of telLinks()) expect([...DESK_TELS, GENERAL_TEL]).toContain(href);
      cleanup();
    }
  });
});
