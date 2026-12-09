import { describe, expect, it } from 'vitest';
import {
  CATEGORY_OF,
  FeedScheme,
  NOTIFICATION_PERMISSION,
  REWARD_PENDING_TEXT,
  SchemeCartHintRequest,
  SchemePopup,
  SchemesFeed,
  notificationText,
  parseSchemePopupId,
  popupWords,
  pushText,
  pushTextProblem,
  rewardStatusText,
  schemeDaysLeft,
  schemeForbiddenKeysIn,
  schemeGoal,
  shortItemName,
  schemeHeadline,
  schemeMilestone,
  schemePopupId,
  schemeRupees,
  schemeTextProblem,
  slabLabel,
  slabReward,
  schemeRewardValue,
  productSchemeLines,
  supportText,
  type FeedSchemeSlab,
  type SchemeFacts,
  type SchemeSlabFacts,
} from '../src/index.js';

const rawSlab = (o: Partial<FeedSchemeSlab> = {}) => ({ ...o });
const feedOf = (o: Record<string, unknown> = {}) => ({
  v: 1,
  generated_at: '2026-12-03T18:00:00Z',
  schemes: [
    {
      code: 'SCH-2026-0042',
      title: 'Toshiba front load: buy 6, get 1 free',
      kind: 'buy_x_get_y',
      status: 'active',
      brand: 'TOSHIBA',
      category: 'CE',
      valid_from: '2026-12-01',
      valid_to: '2026-12-31',
      terms: ['Counts by order date'],
      letter_url: null,
      items: ['I0005513'],
      slabs: [
        {
          from_qty: 6,
          to_qty: null,
          from_value: null,
          support_per_unit: null,
          block_size: 6,
          free_qty: 1,
          free_item_code: 'I0005513',
          free_item_name: '32" TV',
          reward_options: ['cn', 'free', 'trip'],
          cn_amount: 12000,
          reward_text: '1 free 32" TV or ₹12,000 CN',
        },
      ],
      limit: { scope: 'none', qty: null },
    },
  ],
  progress: [
    {
      card_code: 'C00123',
      scheme_code: 'SCH-2026-0042',
      units: 14,
      value: 812000,
      current_slab: 1,
      next_gap_units: 4,
      next_gap_value: null,
      blocks_done: 2,
      blocks_waiting_choice: 1,
      earned_amount: 24000,
      on_hold_amount: 0,
      adjusted_amount: 0,
      reward_choice: null,
      settled: false,
      updated_at: '2026-12-03T17:59:00Z',
      lines: [{ date: '2026-12-02', doc: 'IN 12345', units: 4, effect: 'counted', amount: null }],
    },
  ],
  ...o,
});

const slab = (o: Partial<SchemeSlabFacts> = {}): SchemeSlabFacts => ({
  fromQty: null,
  toQty: null,
  fromValue: null,
  supportPerUnit: null,
  blockSize: null,
  freeQty: null,
  freeItemName: null,
  rewardText: null,
  cnAmount: null,
  ...o,
});
const buy6: SchemeFacts = {
  kind: 'buy_x_get_y',
  limit: { scope: 'none', qty: null },
  slabs: [slab({ blockSize: 6, freeQty: 1, freeItemName: '32" TV' })],
};
const P = (o: Partial<Parameters<typeof schemeGoal>[1]> = {}) => ({
  units: 0,
  value: 0,
  blocksDone: 0,
  currentSlab: null,
  nextGapUnits: null,
  nextGapValue: null,
  ...o,
});

describe('the schemes feed contract (v1)', () => {
  it('accepts the contract document exactly as written and fills the optional fields', () => {
    const f = SchemesFeed.parse(feedOf());
    expect(f.schemes[0]?.limit).toEqual({ scope: 'none', qty: null, counts: 'units' });
    const slimmer = feedOf();
    delete (slimmer.schemes[0] as Record<string, unknown>)['limit'];
    delete (slimmer.schemes[0] as Record<string, unknown>)['terms'];
    (slimmer.schemes[0] as Record<string, unknown>)['slabs'] = [{ support_per_unit: 1000 }];
    (slimmer.schemes[0] as Record<string, unknown>)['kind'] = 'price_support';
    const p = SchemesFeed.parse(slimmer);
    expect(p.schemes[0]?.slabs[0]).toMatchObject({ support_per_unit: 1000, block_size: null });
    expect(p.schemes[0]?.terms).toEqual([]);
  });

  it('is strict: an unknown field anywhere, a wrong version or a bad kind fails', () => {
    expect(SchemesFeed.safeParse(feedOf({ extra: 1 })).success).toBe(false);
    expect(SchemesFeed.safeParse(feedOf({ v: 2 })).success).toBe(false);
    const bad = feedOf();
    (bad.schemes[0] as Record<string, unknown>)['kind'] = 'mystery';
    expect(SchemesFeed.safeParse(bad).success).toBe(false);
    const bad2 = feedOf();
    (bad2.progress[0] as Record<string, unknown>)['nlc'] = 5;
    expect(SchemesFeed.safeParse(bad2).success).toBe(false);
    const bad3 = feedOf();
    (bad3.schemes[0]!.slabs[0] as Record<string, unknown>)['surprise'] = 1;
    expect(SchemesFeed.safeParse(bad3).success).toBe(false);
  });

  it('each kind needs its own slab figures; valid_to cannot precede valid_from', () => {
    const one = (o: Record<string, unknown>) =>
      FeedScheme.safeParse({ ...feedOf().schemes[0], ...o });
    expect(one({ slabs: [] }).success).toBe(false);
    expect(one({ limit: { scope: 'per_partner', qty: 3, counts: 'orders' } }).success).toBe(true);
    expect(one({ limit: { scope: 'per_partner', qty: 3 } }).data?.limit.counts).toBe('units');
    expect(one({ limit: { scope: 'per_partner', qty: 3, counts: 'days' } }).success).toBe(false);
    expect(one({ slabs: [rawSlab({ block_size: 5, cn_amount: 3000 })] }).success).toBe(true);
    expect(one({ slabs: [rawSlab({ block_size: 5 })] }).success).toBe(false);
    expect(one({ kind: 'price_support', slabs: [rawSlab({ support_per_unit: 0 })] }).success).toBe(
      false,
    );
    expect(one({ kind: 'target_slab', slabs: [rawSlab({ reward_text: 'x' })] }).success).toBe(
      false,
    );
    expect(one({ kind: 'target_slab', slabs: [rawSlab({ from_value: 1000 })] }).success).toBe(true);
    expect(one({ valid_to: '2026-11-30' }).success).toBe(false);
    expect(one({ items: Array.from({ length: 2001 }, (_, i) => `I${i}`) }).success).toBe(false);
    expect(one({ code: 'a'.repeat(41) }).success).toBe(false);
    expect(one({ letter_url: 'javascript:alert(1)' }).success).toBe(false);
    expect(one({ letter_url: '/letters/x.pdf' }).success).toBe(true);
    // review 09-12 (web L3): never protocol-relative, never another site
    for (const bad of [
      '//evil.example/x.pdf',
      '/\\evil.example/x.pdf',
      'https:///x.pdf',
      'https://evil.example/x.pdf',
      'https://gronext.in.evil.example/x.pdf',
      'https://user@xcelerate.gronext.in/x.pdf',
      'http://xcelerate.gronext.in/x.pdf',
    ])
      expect(one({ letter_url: bad }).success, bad).toBe(false);
    for (const ok of ['https://gronext.in/l.pdf', 'https://xcelerate.gronext.in/files/l.pdf'])
      expect(one({ letter_url: ok }).success, ok).toBe(true);
  });

  it('forbidden keys: NLC, cost, funding, deviations, internal title, approver, credit limit, stock; but not the scheme quantities', () => {
    expect(schemeForbiddenKeysIn(feedOf())).toEqual([]);
    for (const k of [
      'nlc',
      'nlc_cost',
      'unit_cost',
      'brand_funding',
      'deviation',
      'internal_title',
      'approver',
      'approved_by',
      'credit_limit',
      'stock',
      'warehouse',
      'available',
    ])
      expect(schemeForbiddenKeysIn({ schemes: [{ [k]: 1 }] }), k).toEqual([`schemes.0.${k}`]);
  });

  it('text check: links, e-mail, phone numbers, markup and NLC are refused; "scheme" and rupees are fine', () => {
    for (const t of [
      'See https://x.test',
      'a@b.co',
      'Call 9876543210',
      '<b>x</b>',
      'NLC less 1000',
      ' ',
    ])
      expect(schemeTextProblem(t), t).not.toBeNull();
    for (const t of ['New scheme for you', 'Special support ₹1,000 / unit', 'Buy 6, get 1 free'])
      expect(schemeTextProblem(t), t).toBeNull();
  });

  it('a date range in a term is a date, not a phone number (the whole scheme was dropped)', () => {
    for (const t of [
      'Valid on bills dated 01-12-2026 - 31-12-2026',
      'From 01.12.2026 to 31.12.2026',
      'Bills 1/12/2026 - 31/12/2026 count',
      'Period 01-12-26 - 31-12-26',
      'मिक्सर: 5 खरीदें, 1 मुफ़्त / મિક્સર: 5 ખરીદો',
    ])
      expect(schemeTextProblem(t), t).toBeNull();
    // a real number next to a date is still refused
    expect(schemeTextProblem('01-12-2026: call 98765 43210')).toBe('phone');
  });
});

describe('the partner words', () => {
  it('rupees and support text', () => {
    expect(schemeRupees(1000)).toBe('₹1,000');
    expect(schemeRupees(1234567)).toBe('₹12,34,567');
    expect(schemeRupees(99.5)).toBe('₹99.50');
    expect(supportText(1000)).toBe('Special support ₹1,000 / unit');
    expect(supportText(1000)).not.toMatch(/nlc/i);
  });

  it('the reward is "to be confirmed by GroNext team" until GroNext chose it', () => {
    const base = {
      rewardChoice: null,
      blocksDone: 0,
      blocksWaitingChoice: 0,
      earnedAmount: 0,
    } as const;
    expect(rewardStatusText(base)).toBeNull();
    expect(rewardStatusText({ ...base, blocksDone: 1 })).toBe(REWARD_PENDING_TEXT);
    expect(rewardStatusText({ ...base, blocksWaitingChoice: 1 })).toBe(
      'Reward: to be confirmed by GroNext team',
    );
    expect(rewardStatusText({ ...base, blocksDone: 1, rewardChoice: 'cn' })).toBe(
      'Reward: Credit note',
    );
    expect(rewardStatusText({ ...base, blocksDone: 1, rewardChoice: 'trip' })).toBe('Reward: Trip');
  });

  it('headlines and slab labels', () => {
    expect(schemeHeadline(buy6)).toBe('Buy 6, get 1 free');
    expect(
      schemeHeadline({
        kind: 'price_support',
        limit: buy6.limit,
        slabs: [slab({ supportPerUnit: 1000 })],
      }),
    ).toBe('Special support ₹1,000 / unit');
    expect(
      schemeHeadline({
        kind: 'price_support',
        limit: buy6.limit,
        slabs: [
          slab({ fromQty: 5, supportPerUnit: 500 }),
          slab({ fromQty: 10, supportPerUnit: 900 }),
        ],
      }),
    ).toBe('Special support up to ₹900 / unit');
    expect(
      slabLabel('target_slab', slab({ fromValue: 500000, rewardText: '₹10,000 credit note' })),
    ).toBe('₹5,00,000 and above: ₹10,000 credit note');
    expect(slabLabel('price_support', slab({ fromQty: 10, toQty: 19, supportPerUnit: 900 }))).toBe(
      '10-19 units: Special support ₹900 / unit',
    );
  });

  it('a zero amount is no amount: never "₹0 credit note" or "earn ₹0 CN"', () => {
    expect(slabReward('target_slab', slab({ fromQty: 5, cnAmount: 0 }))).toBe('a reward');
    expect(slabLabel('target_slab', slab({ fromQty: 5, cnAmount: 0 }))).toBe('5+ units: a reward');
    expect(slabReward('target_slab', slab({ fromQty: 5, cnAmount: 2000 }))).toBe(
      '₹2,000 credit note',
    );
    expect(slabLabel('buy_x_get_y', slab({ blockSize: 3, cnAmount: 0 }))).not.toMatch(/₹0/);
    expect(
      schemeHeadline({
        kind: 'target_slab',
        limit: buy6.limit,
        slabs: [slab({ fromQty: 5, cnAmount: 0 })],
      }),
    ).not.toMatch(/₹0/);
  });

  it('days left counts whole days from IST today', () => {
    expect(schemeDaysLeft('2026-12-05', '2026-12-03')).toBe(2);
    expect(schemeDaysLeft('2026-12-03', '2026-12-03')).toBe(0);
    expect(schemeDaysLeft('2026-12-01', '2026-12-03')).toBe(-2);
  });
});

describe('the achieved cycle of a Buy X get Y (ruling 07-12-2026)', () => {
  const buy10: SchemeFacts = {
    kind: 'buy_x_get_y',
    limit: { scope: 'none', qty: null },
    slabs: [slab({ blockSize: 10, freeQty: 1, freeItemName: '170L', cnAmount: 10000 })],
  };
  it('10 bought, 1 reward earned: no "Add 10 more for 1 free"; achieved, then the next block', () => {
    const g = schemeGoal(buy10, P({ units: 10, blocksDone: 1, nextGapUnits: 10 }));
    expect(g.text).toBe('1 reward earned. Add 10 more for the next 1 free');
    expect(g.text).not.toMatch(/^Add 10 more for 1 free/);
    expect(g.fraction).toBe(1);
    expect(g.gapUnits).toBe(10);
  });
  it('settled: the cycle reads settled and nothing is left to chase', () => {
    const g = schemeGoal(buy10, P({ units: 10, blocksDone: 1, nextGapUnits: 10, settled: true }));
    expect(g).toMatchObject({ text: 'Reward settled', gapUnits: null, fraction: 1 });
  });
  it('no next block sent by Sales Connect (the scheme does not repeat): achieved only', () => {
    const g = schemeGoal(buy10, P({ units: 10, blocksDone: 1, nextGapUnits: null }));
    expect(g).toMatchObject({ text: '1 reward earned', gapUnits: null, fraction: 1 });
  });
  it('unchanged: nothing earned yet, a block half-filled, or a cart on top', () => {
    expect(schemeGoal(buy10, P({ units: 0 })).text).toBe('Add 10 more for 1 free');
    expect(schemeGoal(buy10, P({ units: 13, blocksDone: 1, nextGapUnits: 7 })).text).toBe(
      'Add 7 more for 1 free',
    );
    expect(
      schemeGoal(buy10, P({ units: 10, blocksDone: 1, nextGapUnits: 10 }), { units: 3, value: 0 })
        .text,
    ).toBe('Add 7 more for 1 free');
  });
});

describe('reward value and the product page lines (ruling 07-12-2026)', () => {
  it('the biggest rupee figure a scheme names: support per unit, CN per block or slab; none is 0', () => {
    expect(schemeRewardValue(buy6)).toBe(0);
    expect(
      schemeRewardValue({ ...buy6, slabs: [slab({ blockSize: 10, freeQty: 1, cnAmount: 10000 })] }),
    ).toBe(10000);
    expect(
      schemeRewardValue({
        kind: 'price_support',
        limit: buy6.limit,
        slabs: [
          slab({ fromQty: 1, supportPerUnit: 200 }),
          slab({ fromQty: 25, supportPerUnit: 500 }),
        ],
      }),
    ).toBe(500);
    expect(
      schemeRewardValue({
        kind: 'target_slab',
        limit: buy6.limit,
        slabs: [slab({ fromQty: 10, cnAmount: 5000 }), slab({ fromQty: 40, cnAmount: 30000 })],
      }),
    ).toBe(30000);
  });
  it('two lines at most, and "+N more schemes" for the rest', () => {
    const c = (code: string) => ({ code });
    expect(productSchemeLines([c('A')])).toEqual({ shown: [c('A')], more: null });
    expect(productSchemeLines([c('A'), c('B'), c('C')])).toEqual({
      shown: [c('A'), c('B')],
      more: '+1 more scheme',
    });
    expect(productSchemeLines([c('A'), c('B'), c('C'), c('D')]).more).toBe('+2 more schemes');
  });
});

describe('schemeGoal: what is left, with the cart', () => {
  it('buy X get Y: "Add 4 more for 1 free" from the feed gap, then with a cart', () => {
    const p = P({ units: 14, blocksDone: 2, nextGapUnits: 4 });
    expect(schemeGoal(buy6, p)).toMatchObject({
      gapUnits: 4,
      text: 'Add 4 more for 1 free',
      earnsNow: null,
      fraction: 2 / 6,
    });
    expect(schemeGoal(buy6, p, { units: 2, value: 0 })).toMatchObject({
      gapUnits: 2,
      text: 'Add 2 more for 1 free',
      blocksFromCart: 0,
    });
    const done = schemeGoal(buy6, p, { units: 4, value: 0 });
    expect(done).toMatchObject({
      blocksFromCart: 1,
      earnsNow: 'Your cart earns 1 free 32" TV',
      gapUnits: 6,
    });
    expect(done.text).toBe(
      'Your cart earns 1 free 32" TV (4 in cart + 2 already counted). Add 6 more for the next 1 free',
    );
    // the owner's case: 6 in the cart, 2 already counted: 1 free earned, 4 more for the next
    const six = schemeGoal(buy6, P({ units: 2, nextGapUnits: 4 }), { units: 6, value: 0 });
    expect(six).toMatchObject({ blocksFromCart: 1, gapUnits: 4, fraction: 2 / 6 });
    expect(six.text).toBe(
      'Your cart earns 1 free 32" TV (6 in cart + 2 already counted). Add 4 more for the next 1 free',
    );
    // the short title and the counting note (the cart banner and the chip use these)
    expect(six.title).toBe('1 free earned \u00b7 add 4 more for the next');
    expect(shortItemName('LED TV 43" Full HD Smart')).toBe('LED TV');
    expect(shortItemName('Washing Machine 7kg')).toBe('Washing Machine');
    expect(shortItemName('32" TV')).toBe('');
    expect(six.note).toBe('8 counted (2 from earlier bills)');
    expect(schemeGoal(buy6, P({ units: 2, nextGapUnits: 4 }), { units: 2, value: 0 }).title).toBe(
      'Add 2 more for 1 free',
    );
    // nothing carried over: a plain cart of 6 earns 1 free and needs 6 more, no brackets
    const clean = schemeGoal(buy6, P({ units: 0 }), { units: 6, value: 0 });
    expect(clean.text).toBe('Your cart earns 1 free 32" TV. Add 6 more for the next 1 free');
    const two = schemeGoal(buy6, p, { units: 11, value: 0 });
    expect(two).toMatchObject({ blocksFromCart: 2, gapUnits: 5 });
  });

  it('buy X get Y without a feed gap works it out; the scheme limit is not applied (the terms say it)', () => {
    expect(schemeGoal(buy6, P({ units: 8 })).gapUnits).toBe(4);
    expect(schemeGoal(buy6, P({ units: 0 })).gapUnits).toBe(6);
    const lim: SchemeFacts = { ...buy6, limit: { scope: 'per_partner', qty: 2 } };
    // the limit is never applied: a next block Sales Connect sent is offered (ruling 07-12-2026:
    // after the achieved cycle it reads as earned first)
    expect(schemeGoal(lim, P({ units: 12, blocksDone: 2, nextGapUnits: 6 })).text).toBe(
      '2 rewards earned. Add 6 more for the next 1 free',
    );
    expect(schemeGoal(lim, P({ units: 13, blocksDone: 2 })).text).toBe('Add 5 more for 1 free');
  });

  it('a Buy X get Y that pays CN only (no free piece) reads in rupees', () => {
    const cn: SchemeFacts = {
      kind: 'buy_x_get_y',
      limit: buy6.limit,
      slabs: [slab({ blockSize: 5, cnAmount: 3000 })],
    };
    expect(schemeHeadline(cn)).toBe('Buy 5, earn ₹3,000 CN');
    expect(schemeGoal(cn, P({ units: 3, nextGapUnits: 2 })).text).toBe('Add 2 more for ₹3,000 CN');
    expect(schemeGoal(cn, P({ units: 3, nextGapUnits: 2 }), { units: 7, value: 0 }).text).toBe(
      'Your cart earns ₹6,000 CN (7 in cart + 3 already counted). Add 5 more for the next ₹3,000 CN',
    );
  });

  const slabsByValue: SchemeFacts = {
    kind: 'target_slab',
    limit: { scope: 'none', qty: null },
    slabs: [
      slab({ fromValue: 500000, rewardText: '₹10,000 credit note' }),
      slab({ fromValue: 1000000, rewardText: '₹25,000 credit note' }),
    ],
  };
  it('target slab by value: "₹X more to the next slab", the cart counts', () => {
    const p = P({ units: 7, value: 612000, currentSlab: 1, nextGapValue: 388000 });
    const g = schemeGoal(slabsByValue, p);
    expect(g).toMatchObject({ gapValue: 388000, gapUnits: null });
    expect(g.text).toBe('₹3,88,000 more to the next slab: ₹25,000 credit note');
    expect(g.fraction).toBeCloseTo(0.612);
    const c = schemeGoal(slabsByValue, p, { units: 2, value: 400000 });
    expect(c.earnsNow).toBe('Your cart reaches the ₹25,000 credit note slab');
    expect(c.text).toBe('Your cart reaches the ₹25,000 credit note slab');
    expect(schemeGoal(slabsByValue, P({ value: 1200000 }))).toMatchObject({
      fraction: 1,
      text: 'Top slab reached',
    });
  });

  it('target slab by units; price support with volume slabs; flat price support has no bar', () => {
    const byUnits: SchemeFacts = {
      kind: 'target_slab',
      limit: buy6.limit,
      slabs: [
        slab({ fromQty: 10, rewardText: '₹12,000 credit note' }),
        slab({ fromQty: 20, rewardText: 'A trip' }),
      ],
    };
    expect(schemeGoal(byUnits, P({ units: 18, nextGapUnits: 2 }))).toMatchObject({
      gapUnits: 2,
      text: 'Add 2 more for the next slab: A trip',
    });
    expect(schemeGoal(byUnits, P({ units: 18 }), { units: 5, value: 0 }).earnsNow).toContain(
      'A trip',
    );
    const vol: SchemeFacts = {
      kind: 'price_support',
      limit: buy6.limit,
      slabs: [
        slab({ fromQty: 5, supportPerUnit: 500 }),
        slab({ fromQty: 10, supportPerUnit: 900 }),
      ],
    };
    expect(schemeGoal(vol, P({ units: 6 })).text).toBe(
      'Add 4 more for the next slab: Special support ₹900 / unit',
    );
    const flat: SchemeFacts = {
      kind: 'price_support',
      limit: buy6.limit,
      slabs: [slab({ supportPerUnit: 1000 })],
    };
    expect(schemeGoal(flat, P())).toMatchObject({ fraction: null, text: null, earnsNow: null });
    expect(schemeGoal(flat, P(), { units: 3, value: 0 }).earnsNow).toBe(
      'Special support ₹1,000 / unit on 3 in your cart',
    );
  });

  it('a scheme without usable slab figures says nothing (never made up)', () => {
    expect(
      schemeGoal({ kind: 'buy_x_get_y', limit: buy6.limit, slabs: [slab()] }, P()).text,
    ).toBeNull();
    expect(schemeGoal({ kind: 'target_slab', limit: buy6.limit, slabs: [] }, P()).text).toBeNull();
  });
});

describe('pop-up ids and words', () => {
  it('an id is the scheme code and the kind; bad ids do not parse', () => {
    expect(schemePopupId('SCH-1', 'm2')).toBe('SCH-1~m2');
    expect(parseSchemePopupId('SCH-1~m2')).toEqual({ code: 'SCH-1', seenKind: 'm2' });
    expect(parseSchemePopupId('SCH-1~e20261203')).toEqual({ code: 'SCH-1', seenKind: 'e20261203' });
    expect(parseSchemePopupId('SCH-1~intro')?.seenKind).toBe('intro');
    for (const bad of ['SCH-1', 'SCH-1~', 'SCH-1~x', '~intro', 'a b~intro', 'SCH-1~m', 'SCH-1~e1'])
      expect(parseSchemePopupId(bad), bad).toBeNull();
    expect(
      SchemePopup.safeParse({
        id: 'SCH-1~intro',
        kind: 'intro',
        schemeCode: 'SCH-1',
        schemeTitle: 'x',
        title: 'x',
        body: 'y',
        link: { page: 'scheme', code: 'SCH-1' },
      }).success,
    ).toBe(true);
  });

  it('milestone is blocks done for buy X get Y, else the slab reached', () => {
    expect(schemeMilestone('buy_x_get_y', { blocksDone: 3, currentSlab: 1 })).toBe(3);
    expect(schemeMilestone('target_slab', { blocksDone: 3, currentSlab: 2 })).toBe(2);
    expect(schemeMilestone('target_slab', { blocksDone: 0, currentSlab: null })).toBe(0);
  });

  it('words for the three pop-ups', () => {
    const o = {
      title: 'LED TV: buy 6, get 1 free',
      validTo: '2026-12-15',
      daysLeft: 2,
      gapText: 'Add 2 more for 1 free',
      milestone: 1,
      schemeKind: 'buy_x_get_y' as const,
      reward: REWARD_PENDING_TEXT,
    };
    expect(popupWords('intro', o)).toEqual({
      title: 'New scheme for you',
      body: 'LED TV: buy 6, get 1 free. Valid till 15-12-2026.',
    });
    expect(popupWords('milestone', o).title).toBe('Reward reached');
    expect(popupWords('milestone', o).body).toBe(
      `LED TV: buy 6, get 1 free. ${REWARD_PENDING_TEXT}.`,
    );
    expect(popupWords('milestone', { ...o, schemeKind: 'target_slab' }).title).toBe('Slab reached');
    expect(popupWords('ending_soon', o)).toEqual({
      title: 'Scheme ends in 2 days',
      body: 'LED TV: buy 6, get 1 free. Add 2 more for 1 free.',
    });
    expect(popupWords('ending_soon', { ...o, daysLeft: 1 }).title).toBe('Scheme ends in 1 day');
    expect(popupWords('ending_soon', { ...o, daysLeft: 0 }).title).toBe('Scheme ends today');
  });

  it('cart hint request: optional lines, strict', () => {
    expect(SchemeCartHintRequest.safeParse({}).success).toBe(true);
    expect(
      SchemeCartHintRequest.safeParse({ lines: [{ itemCode: 'I-1', units: 2 }] }).success,
    ).toBe(true);
    expect(
      SchemeCartHintRequest.safeParse({ lines: [{ itemCode: 'I-1', units: 0 }] }).success,
    ).toBe(false);
    expect(SchemeCartHintRequest.safeParse({ lines: [], x: 1 }).success).toBe(false);
  });
});

describe('scheme notices', () => {
  it('one fixed title per event and the scheme title as the body (the push only without a figure), no amount of its own', () => {
    for (const [event, title] of [
      ['new', 'New scheme for you'],
      ['reward', 'Reward reached'],
      ['confirmed', 'Reward confirmed by GroNext'],
      ['ending', 'Scheme ending soon'],
    ] as const) {
      const f = {
        kind: 'scheme' as const,
        schemeEvent: event,
        name: ' LED TV: buy 6, get 1 free ',
      };
      expect(notificationText(f)).toEqual({ title, body: 'LED TV: buy 6, get 1 free' });
      // push review 09-12 (finding 4): the title holds figures, so the push shows a fixed text
      expect(pushText(f)).toEqual({ title, body: 'A scheme update for your store.' });
      expect(pushText({ ...f, name: 'LED TV festive scheme' })).toEqual({
        title,
        body: 'LED TV festive scheme',
      });
      expect(pushTextProblem(f)).toBeNull();
    }
    expect(pushTextProblem({ kind: 'scheme', schemeEvent: null, name: 'x' })).toBe('event');
    expect(pushTextProblem({ kind: 'scheme', schemeEvent: 'new', name: ' ' })).toBe('name');
    expect(pushTextProblem({ kind: 'scheme', schemeEvent: 'new', name: 'x'.repeat(130) })).toBe(
      'length',
    );
    expect(
      pushTextProblem({ kind: 'scheme', schemeEvent: 'new', name: 'x', amount: '100.00' }),
    ).toBe('amount');
    expect(CATEGORY_OF.scheme).toBe('schemes');
    expect(NOTIFICATION_PERMISSION.scheme).toBe('catalogue.price');
  });
});
