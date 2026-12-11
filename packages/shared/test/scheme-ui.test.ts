import { describe, expect, it } from 'vitest';
import {
  ClientUsageEvent,
  clientSubjectOk,
  NOTIFICATIONS_OFF_WORDS,
  PUSH_ASK_WORDS,
  SCHEME_WORDS,
  SchemeCard,
  cartHintFor,
  createPopupGate,
  daysLeftText,
  homeSchemes,
  ledgerLineLabel,
  ledgerLineView,
  maySeeSchemes,
  noticeDestination,
  popupSeenPath,
  promptPlan,
  schemeCardView,
  schemeCompactView,
  schemeEarnedText,
  schemeUrgent,
  type NotificationLink,
  type SchemeCartHint,
} from '../src/index.js';

const progress = {
  units: 14,
  value: 812000,
  blocksDone: 2,
  blocksWaitingChoice: 1,
  currentSlab: 1,
  fraction: 0.3333,
  nextGapUnits: 4,
  nextGapValue: null,
  gapText: 'Add 4 more for 1 free',
  earnedAmount: 12000,
  onHoldAmount: 0,
  adjustedAmount: 0,
  rewardChoice: null,
  rewardText: 'Reward: to be confirmed by GroNext team',
  settled: false,
  updatedAt: '2026-12-04T06:00:00.000Z',
} as const;
const card = (o: Partial<SchemeCard> = {}): SchemeCard =>
  SchemeCard.parse({
    code: 'SCH-DEV-002',
    title: 'LED TV: buy 6, get 1 free',
    kind: 'buy_x_get_y',
    status: 'active',
    brand: null,
    category: 'CE',
    validFrom: '2026-11-19',
    validTo: '2026-12-19',
    daysLeft: 15,
    headline: 'Buy 6, get 1 free',
    progress,
    ...o,
  });

describe('Schemes screens: the words around the server words (owner 04-12-2026)', () => {
  it('days left: a count, the last day, ended; a paused scheme has no clock', () => {
    expect(daysLeftText(15, 'active')).toBe('15 days left');
    expect(daysLeftText(1, 'active')).toBe('1 day left');
    expect(daysLeftText(0, 'active')).toBe('Last day');
    expect(daysLeftText(null, 'ended')).toBe('Ended');
    expect(daysLeftText(4, 'paused')).toBeNull();
    expect(schemeUrgent({ daysLeft: 3, status: 'active' })).toBe(true);
    expect(schemeUrgent({ daysLeft: 4, status: 'active' })).toBe(false);
    expect(schemeUrgent({ daysLeft: 1, status: 'paused' })).toBe(false);
  });

  it('a card carries the title, headline, the bar, the next step, earned and the reward status as given', () => {
    const v = schemeCardView(card());
    expect(v).toMatchObject({
      title: 'LED TV: buy 6, get 1 free',
      headline: 'Buy 6, get 1 free',
      validity: 'Valid till 19-12-2026',
      daysLeft: '15 days left',
      bar: 0.3333,
      gap: 'Add 4 more for 1 free',
      // H3: an estimate until GroNext confirms; the reward line is not repeated under it
      earned: 'Estimated ₹12,000 (to be confirmed by GroNext team)',
      reward: null,
      pill: null,
    });
    const confirmed = schemeCardView(
      card({ progress: { ...progress, rewardChoice: 'cn', rewardText: 'Reward: Credit note' } }),
    );
    expect(confirmed).toMatchObject({ earned: 'Earned ₹12,000', reward: 'Reward: Credit note' });
    expect(v.label).toContain('Add 4 more for 1 free');
  });

  it('a paused scheme has a pill and no bar or next step; an ended one says Ended', () => {
    const paused = schemeCardView(card({ status: 'paused' }));
    expect(paused).toMatchObject({ pill: 'Paused', bar: null, gap: null, daysLeft: null });
    const ended = schemeCardView(card({ status: 'ended', daysLeft: null, validTo: '2026-11-30' }));
    expect(ended).toMatchObject({ pill: 'Ended', validity: 'Ended 30-11-2026', daysLeft: 'Ended' });
  });

  it('price support reads "Special support ₹1,000 / unit" with no bar; no NLC, stock or credit limit words', () => {
    const v = schemeCardView(
      card({
        kind: 'price_support',
        headline: 'Special support ₹1,000 / unit',
        progress: { ...progress, fraction: null, gapText: null, rewardText: null, earnedAmount: 0 },
      }),
    );
    expect(v.headline).toBe('Special support ₹1,000 / unit');
    expect(v.bar).toBeNull();
    const all = [
      ...Object.values(SCHEME_WORDS),
      ...Object.values(PUSH_ASK_WORDS),
      ...Object.values(NOTIFICATIONS_OFF_WORDS),
      v.label,
    ].join(' | ');
    expect(all).not.toMatch(/\bnlc\b|\bstock\b|credit limit|\bfirm\b|portal|dealer/i);
  });

  it('earned is the credit note net of returns taken back; on hold when only that', () => {
    expect(schemeEarnedText({ earnedAmount: 12000, adjustedAmount: 4000, onHoldAmount: 0 })).toBe(
      'Estimated ₹8,000 (to be confirmed by GroNext team)',
    );
    expect(
      schemeEarnedText({
        earnedAmount: 12000,
        adjustedAmount: 4000,
        onHoldAmount: 0,
        rewardChoice: 'cn',
      }),
    ).toBe('Earned ₹8,000');
    expect(schemeEarnedText({ earnedAmount: 0, adjustedAmount: 0, onHoldAmount: 500 })).toBe(
      '₹500 on hold',
    );
    expect(schemeEarnedText({ earnedAmount: 0, adjustedAmount: 0, onHoldAmount: 0 })).toBeNull();
  });

  it('Home shows the first three of the active ones, never an ended one', () => {
    const cards = ['A', 'B', 'C', 'D'].map((c) => card({ code: c }));
    expect(homeSchemes(cards).map((c) => c.code)).toEqual(['A', 'B', 'C']);
    expect(
      homeSchemes([card({ status: 'ended' }), card({ code: 'X' })]).map((c) => c.code),
    ).toEqual(['X']);
  });

  it('the tracking line names every effect: counted, returned, free piece, earned, adjusted', () => {
    const base = { date: '2026-12-02', doc: 'IN 20088', units: 3, amount: null };
    expect(ledgerLineView({ ...base, effect: 'counted', effectLabel: 'Counted' })).toEqual({
      date: '02-12-2026',
      doc: 'IN 20088',
      label: 'Counted',
      units: '+3 units',
      amount: null,
      tone: 'plus',
    });
    expect(
      ledgerLineView({
        ...base,
        doc: 'GR 3012',
        units: 1,
        effect: 'returned',
        effectLabel: 'Returned',
      }),
    ).toMatchObject({ units: '-1 unit', tone: 'minus' });
    expect(
      ledgerLineView({
        ...base,
        doc: 'CN 77',
        units: 0,
        amount: 4000,
        effect: 'adjusted',
        effectLabel: 'Adjusted for return',
      }),
    ).toMatchObject({ units: null, amount: '₹4,000', tone: 'minus' });
    expect(ledgerLineLabel({ ...base, effect: 'free_piece', effectLabel: 'Free piece' })).toBe(
      '02-12-2026, IN 20088, Free piece, +3 units',
    );
  });

  it('the cart banner is the hint this cart earns now, else the nearest to its reward; none without a hint', () => {
    const h = (o: Partial<SchemeCartHint>): SchemeCartHint => ({
      schemeCode: 'A',
      title: 'A',
      kind: 'buy_x_get_y',
      text: 'Add 2 more for 1 free',
      earnsNow: null,
      fraction: 0.5,
      gapUnits: 2,
      gapValue: null,
      cartUnits: 2,
      ...o,
    });
    expect(cartHintFor([])).toBeNull();
    expect(
      cartHintFor([h({ schemeCode: 'A' }), h({ schemeCode: 'B', fraction: 0.8 })])?.schemeCode,
    ).toBe('B');
    expect(
      cartHintFor([
        h({ schemeCode: 'A', fraction: 0.9 }),
        h({ schemeCode: 'B', earnsNow: 'x', fraction: 0.1 }),
      ])?.schemeCode,
    ).toBe('B');
  });

  it('only owner and purchaser see schemes (the figures are money)', () => {
    expect(maySeeSchemes('owner')).toBe(true);
    expect(maySeeSchemes('purchaser')).toBe(true);
    expect(maySeeSchemes('accounts')).toBe(false);
    expect(maySeeSchemes('viewer')).toBe(false);
  });
});

describe('one prompt per app open (owner 04-12-2026)', () => {
  it('the gate gives the turn once and never again until a new open', () => {
    const g = createPopupGate();
    expect(g.used()).toBe(false);
    expect(g.claim()).toBe(true);
    expect(g.claim()).toBe(false);
    expect(g.claim()).toBe(false);
    expect(g.used()).toBe(true);
    g.reset();
    expect(g.claim()).toBe(true);
  });

  it('the explainer comes first; a scheme pop-up never follows it in the same open', () => {
    expect(promptPlan({ pushAskDue: true, maySchemes: true })).toBe('push_ask');
    expect(promptPlan({ pushAskDue: false, maySchemes: true })).toBe('scheme_popup');
    expect(promptPlan({ pushAskDue: false, maySchemes: false })).toBe('none');
    expect(promptPlan({ pushAskDue: true, maySchemes: false })).toBe('push_ask');
  });

  it('the seen call carries the opaque id, URL-encoded as given', () => {
    expect(popupSeenPath('SCH-DEV-002~m1')).toBe('/schemes/popups/SCH-DEV-002~m1/seen');
    expect(popupSeenPath('a b~intro')).toBe('/schemes/popups/a%20b~intro/seen');
  });
});

describe('where a tapped notice goes (scheme and broadcast kinds)', () => {
  const may = { shop: true, schemes: true, letters: true };
  const to = (l: NotificationLink, m = may) => noticeDestination(l, m);
  const ID = '6f1c2b8e-1d2a-4c3b-9a8e-0b1c2d3e4f50';
  it('home, product, brand, scheme and letter open their page', () => {
    expect(to({ page: 'home' })).toEqual({ to: 'home' });
    expect(to({ page: 'product', id: ID })).toEqual({ to: 'product', id: ID });
    expect(to({ page: 'brand', slug: 'hp' })).toEqual({ to: 'brand', slug: 'hp' });
    expect(to({ page: 'scheme', code: 'SCH-1' })).toEqual({ to: 'scheme', code: 'SCH-1' });
    expect(to({ page: 'letter', id: ID })).toEqual({ to: 'letter', id: ID });
  });
  it('a page this role may not open is Home', () => {
    expect(to({ page: 'scheme', code: 'X' }, { ...may, schemes: false })).toEqual({ to: 'home' });
    expect(to({ page: 'letter', id: ID }, { ...may, letters: false })).toEqual({ to: 'home' });
    expect(to({ page: 'brand', slug: 'hp' }, { ...may, shop: false })).toEqual({ to: 'home' });
    expect(to({ page: 'product', id: ID }, { ...may, shop: false })).toEqual({ to: 'home' });
  });
  it('the older links keep their pages', () => {
    expect(to({ page: 'documents', number: 'IN 1' })).toEqual({ to: 'documents', number: 'IN 1' });
    expect(to({ page: 'outstanding' })).toEqual({ to: 'outstanding' });
  });
});

describe('scheme usage events (04-12-2026)', () => {
  const ok = (e: unknown) => {
    const p = ClientUsageEvent.safeParse(e);
    return p.success && clientSubjectOk(p.data);
  };
  it('scheme_view carries the scheme code; scheme_progress_view has no subject; join stays reserved', () => {
    expect(ok({ kind: 'scheme_view', subjectId: 'SCH-2026-0042' })).toBe(true);
    expect(ok({ kind: 'scheme_view' })).toBe(false);
    expect(ok({ kind: 'scheme_view', subjectId: 'a b' })).toBe(false);
    expect(ok({ kind: 'scheme_progress_view' })).toBe(true);
    expect(ok({ kind: 'scheme_progress_view', subjectId: 'SCH-1' })).toBe(false);
    expect(ok({ kind: 'scheme_join' })).toBe(false);
  });
});

describe("Home's compact scheme card (owner 11-12-2026)", () => {
  it('units: "14 / 18", the gap as said; the tag red only on the last day; no estimate on Home', () => {
    const v = schemeCompactView(card());
    expect(v).toMatchObject({
      title: 'LED TV: buy 6, get 1 free',
      count: '14 / 18',
      next: 'Add 4 more for 1 free',
      tag: '15 days left',
      lastDay: false,
    });
    expect(JSON.stringify(v)).not.toMatch(/Estimated|to be confirmed|Reach the target/);
    expect(schemeCompactView(card({ daysLeft: 0 }))).toMatchObject({
      tag: 'Last day',
      lastDay: true,
    });
    expect(schemeCompactView(card({ daysLeft: 3 })).lastDay).toBe(false);
  });

  it('a slab: "N more → reward" with credit note as CN; value schemes count in rupees', () => {
    const slab = card({
      progress: {
        ...progress,
        units: 18,
        nextGapUnits: 2,
        gapText: 'Add 2 more for the next slab: A trip or ₹30,000 credit note',
      },
    });
    expect(schemeCompactView(slab)).toMatchObject({
      count: '18 / 20',
      next: '2 more → A trip or ₹30,000 CN',
    });
    const value = card({
      progress: {
        ...progress,
        units: 0,
        value: 112000,
        nextGapUnits: null,
        nextGapValue: 388000,
        gapText: '₹3,88,000 more to the next slab: ₹25,000 credit note',
      },
    });
    expect(schemeCompactView(value)).toMatchObject({
      count: '₹1,12,000 / ₹5,00,000',
      next: '₹3,88,000 more → ₹25,000 CN',
    });
  });

  it('a paused scheme: no count, no next step, no tag', () => {
    expect(schemeCompactView(card({ status: 'paused' }))).toMatchObject({
      count: null,
      next: null,
      tag: null,
    });
  });
});
