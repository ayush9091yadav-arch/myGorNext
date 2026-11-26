import { describe, expect, it } from 'vitest';
import {
  DEV_DESK_LINES,
  FIRM_SEARCH_MIN,
  Me,
  ROLE_LABEL,
  SWITCH_FAILED,
  SWITCH_NONE,
  SWITCH_SEARCH,
  SWITCH_TITLE,
  SWITCHING,
  SWITCH_TOAST_MS,
  UNKNOWN_DEVICE,
  askPriceLine,
  deviceName,
  firmLineLabel,
  firmMatches,
  firmRows,
  partnerCountText,
  switchConfirmText,
  switchedText,
  type Team,
  type TeamCard,
} from '../src/index.js';

// Ruling 433 (review P2). Synthetic data only.

const desk = (cats: TeamCard['categories'], phone: string): TeamCard => ({
  categories: cats,
  name: cats[0] === 'IT' ? 'GroNext IT desk' : 'GroNext CE & SDA desk',
  named: false,
  line: { label: cats[0] === 'IT' ? 'IT line' : 'CE & SDA line', phone },
});
const it_ = desk(['IT'], DEV_DESK_LINES.it);
const ce = desk(['CE', 'SDA'], DEV_DESK_LINES.ce_sda);
const team = (home: TeamCard[]): Team => ({
  territory: null,
  home,
  byCategory: { IT: it_, CE: ce, SDA: ce },
});

describe('askPriceLine (review point 30)', () => {
  it("calls the product's category line", () => {
    expect(askPriceLine(team([it_, ce]), 'IT')?.phone).toBe(DEV_DESK_LINES.it);
    expect(askPriceLine(team([it_, ce]), 'SDA')?.phone).toBe(DEV_DESK_LINES.ce_sda);
    expect(askPriceLine(team([it_, ce]), 'CE')?.label).toBe('CE & SDA line');
  });

  it("other categories: the firm's one line only when every card shares it, else none", () => {
    expect(askPriceLine(team([it_, ce]), 'OTHER')).toBeNull();
    expect(askPriceLine(team([it_, ce]), undefined)).toBeNull();
    const one = desk(['IT'], DEV_DESK_LINES.it);
    expect(askPriceLine(team([one]), 'OTHER')?.phone).toBe(DEV_DESK_LINES.it);
  });

  it('no team read: no line (never a made-up number)', () => {
    expect(askPriceLine(undefined, 'IT')).toBeNull();
  });
});

describe('deviceName (review point 61)', () => {
  const at = '2026-11-24T12:07:00.000Z'; // 17:37 IST
  it('a named device keeps its label, with its date too', () => {
    expect(deviceName({ label: 'Chrome on Windows', kind: 'browser', createdAt: at })).toBe(
      'Chrome on Windows, since 24-11-2026',
    );
  });
  it('"Unknown device" reads Phone app or Browser, since the first sign-in date (IST)', () => {
    expect(deviceName({ label: UNKNOWN_DEVICE, kind: 'app', createdAt: at })).toBe(
      'Phone app, since 24-11-2026',
    );
    expect(deviceName({ label: UNKNOWN_DEVICE, kind: 'browser', createdAt: at })).toBe(
      'Browser, since 24-11-2026',
    );
    expect(
      deviceName({ label: UNKNOWN_DEVICE, kind: 'browser', createdAt: '2026-11-23T19:00:00.000Z' }),
    ).toBe('Browser, since 24-11-2026');
  });
  it('an older API (no kind) keeps the label and adds the date', () => {
    expect(deviceName({ label: UNKNOWN_DEVICE, createdAt: at })).toBe(
      'Unknown device, since 24-11-2026',
    );
  });
});

describe('Switch firm (Ruling 433, point 81)', () => {
  const firms = [
    { id: 'z', name: 'Zenith Systems', code: 'C-DEV-0002' },
    { id: 'm', name: 'Mehta Infotech', code: 'C-DEV-0001', city: 'Surat' },
    { id: 'a', name: 'alpha Peripherals' },
  ];

  it('"Ordering for:" where the firm decides the order, "Showing:" on the orders, Outstanding and Documents', () => {
    for (const p of ['home', 'cart', 'checkout']) expect(firmLineLabel(p)).toBe('Ordering for:');
    for (const p of ['orders', 'order', 'ordered', 'outstanding', 'documents'])
      expect(firmLineLabel(p)).toBe('Showing:');
    // ordering off: nothing is ordered, so it only shows
    expect(firmLineLabel('home', false)).toBe('Showing:');
  });

  it('rows: the current firm first, the rest A to Z; the sub line only from what was sent', () => {
    const rows = firmRows(firms, 'z');
    expect(rows.map((r) => r.id)).toEqual(['z', 'a', 'm']);
    expect(rows[0]).toMatchObject({ current: true, sub: 'C-DEV-0002' });
    expect(rows[1]).toMatchObject({ current: false, sub: '' });
    expect(rows[2]?.sub).toBe('Surat · C-DEV-0001');
  });

  it('search by name, city or code; six firms bring the box', () => {
    const rows = firmRows(firms, 'z');
    expect(rows.filter((r) => firmMatches(r, 'surat')).map((r) => r.id)).toEqual(['m']);
    expect(rows.filter((r) => firmMatches(r, 'c-dev-0002')).map((r) => r.id)).toEqual(['z']);
    expect(rows.filter((r) => firmMatches(r, '  ')).length).toBe(3);
    expect(FIRM_SEARCH_MIN).toBe(6);
  });

  it('the question, the toast and the failure, in plain words', () => {
    expect(switchConfirmText(3, 'Mehta Infotech', 'Zenith Systems')).toBe(
      'Your cart has 3 items for Mehta Infotech. They stay saved for that Business Partner. Switch to Zenith Systems?',
    );
    expect(switchConfirmText(1, 'A', 'B')).toBe(
      'Your cart has 1 item for A. It stays saved for that Business Partner. Switch to B?',
    );
    expect(switchedText('Zenith Systems')).toBe('Now ordering for Zenith Systems');
    expect(switchedText('Zenith Systems', false)).toBe('Now showing Zenith Systems');
    expect(SWITCH_FAILED).toBe('Could not switch the Business Partner. Try again.');
    expect(SWITCH_TOAST_MS).toBe(4000);
  });

  it('Ruling 446: "Business Partner" words, never "firm"; the role as a badge when /me sent it', () => {
    expect(SWITCH_TITLE).toBe('Switch Business Partner');
    expect(SWITCH_SEARCH).toBe('Search your Business Partners');
    expect(SWITCH_NONE).toBe('No Business Partner matches.');
    expect(SWITCHING).toBe('Switching…');
    expect(partnerCountText(5)).toBe('You can work for 5 Business Partners.');
    for (const x of [SWITCH_TITLE, SWITCH_SEARCH, SWITCH_NONE, SWITCH_FAILED, partnerCountText(2)])
      expect(x).not.toMatch(/firm/i);
    expect(switchConfirmText(2, 'A', 'B')).not.toMatch(/firm/i);
    const rows = firmRows(
      [
        { id: 'o', name: 'Own Co', role: 'owner' as const },
        { id: 'p', name: 'Purchase Co', role: 'purchaser' as const },
        { id: 'n', name: 'No Role Co' },
      ],
      'o',
    );
    expect(rows.map((r) => r.role)).toEqual(['Owner', '', 'Purchaser']);
    expect(ROLE_LABEL).toEqual({
      owner: 'Owner',
      accounts: 'Accounts',
      purchaser: 'Purchaser',
      viewer: 'Viewer',
    });
  });

  it('/me firms may carry code and city; an older API without them still parses', () => {
    const base = {
      displayName: 'Test Person',
      mobileLast4: '0001',
      firm: {
        id: '00000000-0000-4000-8000-000000000001',
        name: 'Mehta Infotech',
        code: 'C-DEV-0001',
      },
      role: 'owner',
      newDevice: null,
      features: { deliveries: false, messages: false, ordering: false },
    };
    const f = { id: '00000000-0000-4000-8000-000000000001', name: 'Mehta Infotech', role: 'owner' };
    expect(Me.safeParse({ ...base, firms: [f] }).success).toBe(true);
    expect(
      Me.safeParse({ ...base, firms: [{ ...f, code: 'C-DEV-0001', city: 'Surat' }] }).success,
    ).toBe(true);
  });
});
