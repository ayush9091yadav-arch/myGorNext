import { describe, expect, it } from 'vitest';
import {
  blockMeter,
  freeItemProductId,
  ledgerDays,
  rewardBadges,
  rewardCardView,
  schemeCountdown,
  schemeIcon,
  schemeShoppable,
  schemeStats,
  schemeTags,
  schemeTeaser,
  shortRupees,
  slabTrack,
  supportView,
  type SchemeDetail,
  type SchemeLedgerLine,
  type SchemeSlabView,
} from '../src/index.js';

// The scheme page v2 views (owner 04-12-2026). Every code, name and figure is synthetic.

const slab = (o: Partial<SchemeSlabView> = {}): SchemeSlabView => ({
  label: 'Buy 6, get 1 free',
  reward: '1 free 32" TV or ₹12,000 credit note',
  fromUnits: null,
  toUnits: null,
  fromValue: null,
  supportPerUnit: null,
  blockSize: 6,
  freeUnits: 1,
  freeItemName: 'Synth TV 32',
  rewardText: null,
  reached: false,
  ...o,
});
const progress = (o: Partial<SchemeDetail['progress']> = {}): SchemeDetail['progress'] => ({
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
  ...o,
});
const item = (n: number, name: string) => ({
  productId: `00000000-0000-4000-8000-00000000000${n}`,
  code: `I${n}`,
  name,
  brand: 'Synthobrand',
  model: null,
});
const detail = (o: Partial<SchemeDetail> = {}) => ({
  kind: 'buy_x_get_y' as const,
  status: 'active' as const,
  brand: 'Synthobrand',
  category: 'CE' as const,
  daysLeft: 15,
  headline: 'Buy 6, get 1 free',
  slabs: [slab()],
  progress: progress(),
  items: {
    total: 2,
    page: 1,
    pageSize: 24,
    items: [item(1, 'Synth TV 32'), item(2, 'Synth TV 43')],
  },
  ...o,
});
const valueSlabs = [
  slab({
    label: '₹5,00,000 and above',
    reward: '₹10,000 credit note',
    blockSize: null,
    freeUnits: null,
    freeItemName: null,
    fromValue: 500000,
    reached: true,
  }),
  slab({
    label: '₹10,00,000 and above',
    reward: '₹25,000 credit note',
    blockSize: null,
    freeUnits: null,
    freeItemName: null,
    fromValue: 1000000,
  }),
  slab({
    label: '₹20,00,000 and above',
    reward: '₹60,000 credit note',
    blockSize: null,
    freeUnits: null,
    freeItemName: null,
    fromValue: 2000000,
  }),
];

describe('the hero: tags, countdown, icon', () => {
  it('tags the kind, brand and category; icons by what the scheme gives', () => {
    expect(schemeTags(detail())).toEqual([
      'Buy more, get free',
      'Synthobrand',
      'Consumer electronics',
    ]);
    expect(schemeTags(detail({ kind: 'target_slab', brand: null, category: null }))).toEqual([
      'Target scheme',
    ]);
    expect(schemeIcon(detail())).toBe('gift');
    expect(schemeIcon(detail({ slabs: [slab({ freeUnits: null })] }))).toBe('rupee');
    expect(schemeIcon(detail({ kind: 'target_slab' }))).toBe('trophy');
    expect(schemeIcon(detail({ kind: 'price_support' }))).toBe('rupee');
  });

  it('counts down, urgent at 3 days or fewer; paused and ended say so', () => {
    expect(schemeCountdown({ status: 'active', daysLeft: 15 })).toEqual({
      text: '15 days left',
      tone: 'normal',
    });
    expect(schemeCountdown({ status: 'active', daysLeft: 3 })).toEqual({
      text: '3 days left',
      tone: 'urgent',
    });
    expect(schemeCountdown({ status: 'active', daysLeft: 0 })).toEqual({
      text: 'Last day',
      tone: 'urgent',
    });
    expect(schemeCountdown({ status: 'paused', daysLeft: 2 })).toEqual({
      text: 'Paused',
      tone: 'paused',
    });
    expect(schemeCountdown({ status: 'ended', daysLeft: null })).toEqual({
      text: 'Ended',
      tone: 'ended',
    });
  });
});

describe('buy X get Y: the block meter', () => {
  it('the achieved cycle (ruling 07-12-2026): 6 of 6 when a block was just completed, not 0 of 6', () => {
    const m = blockMeter(
      detail({
        progress: progress({ units: 12, blocksDone: 2, blocksWaitingChoice: 0, nextGapUnits: 6 }),
      }),
    )!;
    expect(m).toMatchObject({ filled: 6, fraction: 1, gap: 6, done: 2 });
    expect(m.label).toBe('6 of 6 units in this block. 2 rewards earned');
    // nothing earned yet: an empty block stays empty
    const none = blockMeter(
      detail({
        progress: progress({ units: 0, blocksDone: 0, blocksWaitingChoice: 0, nextGapUnits: 6 }),
      }),
    )!;
    expect(none).toMatchObject({ filled: 0, fraction: 0 });
  });

  it('14 counted in blocks of 6 with 4 to go: 2 of 6 filled, 2 rewards earned', () => {
    const m = blockMeter(detail())!;
    expect(m).toMatchObject({ size: 6, filled: 2, gap: 4, done: 2, cells: 6 });
    expect(m.fraction).toBeCloseTo(2 / 6);
    expect(m.doneText).toBe('2 rewards earned');
    expect(m.label).toBe('2 of 6 units in this block. 2 rewards earned');
  });

  it('without a feed gap it works from the units; a full block starts the next at 0', () => {
    expect(
      blockMeter(detail({ progress: progress({ units: 13, nextGapUnits: null }) })),
    ).toMatchObject({ filled: 1, gap: 5 });
    expect(
      blockMeter(detail({ progress: progress({ units: 12, nextGapUnits: null, blocksDone: 0 }) })),
    ).toMatchObject({ filled: 0, gap: 6, doneText: null });
    // a gap over the block (bad data) is not trusted
    expect(
      blockMeter(detail({ progress: progress({ units: 7, nextGapUnits: 40 }) })),
    ).toMatchObject({ filled: 1, gap: 5 });
  });

  it('a big block is a bar, not cells; other kinds have no meter', () => {
    expect(
      blockMeter(
        detail({
          slabs: [slab({ blockSize: 50 })],
          progress: progress({ units: 60, nextGapUnits: 40 }),
        }),
      ),
    ).toMatchObject({ cells: null, filled: 10 });
    expect(blockMeter(detail({ kind: 'target_slab' }))).toBeNull();
    expect(blockMeter(detail({ slabs: [] }))).toBeNull();
  });

  it('draws at most five reward badges, the rest as +N', () => {
    expect(rewardBadges(0)).toEqual({ shown: 0, more: 0 });
    expect(rewardBadges(3)).toEqual({ shown: 3, more: 0 });
    expect(rewardBadges(8)).toEqual({ shown: 5, more: 3 });
  });
});

describe('target slabs: the track', () => {
  it('by value: stops at their share of the top slab, the store at 6.12 L, ₹3,88,000 to the next', () => {
    const t = slabTrack(
      detail({
        kind: 'target_slab',
        slabs: valueSlabs,
        progress: progress({ value: 612000, units: 7, nextGapValue: 388000, nextGapUnits: null }),
      }),
    )!;
    expect(t.byValue).toBe(true);
    expect(t.stops.map((s) => [s.short, s.pos, s.reached, s.next])).toEqual([
      ['₹5 L', 0.25, true, false],
      ['₹10 L', 0.5, false, true],
      ['₹20 L', 1, false, false],
    ]);
    expect(t.stops[0]!.from).toBe('₹5,00,000 and above');
    expect(t.pos).toBeCloseTo(0.306);
    expect(t.gapText).toBe('₹3,88,000 more');
    expect(t.nextReward).toBe('₹25,000 credit note');
    expect(t.label).toBe('₹6,12,000 counted. ₹3,88,000 more for ₹25,000 credit note');
  });

  it('by units, unsorted slabs; without a feed gap it is worked out; the top says so', () => {
    const slabs = [
      slab({ reward: 'A trip', blockSize: null, freeUnits: null, fromUnits: 20 }),
      slab({
        reward: '₹12,000 credit note',
        blockSize: null,
        freeUnits: null,
        fromUnits: 10,
        toUnits: 19,
      }),
    ];
    const t = slabTrack(
      detail({ kind: 'target_slab', slabs, progress: progress({ units: 18, nextGapUnits: null }) }),
    )!;
    expect(t.byValue).toBe(false);
    expect(t.stops.map((s) => [s.short, s.from])).toEqual([
      ['10 units', '10-19 units'],
      ['20 units', '20+ units'],
    ]);
    expect(t.stops[0]!.from).toBe('10-19 units');
    expect(t.gapText).toBe('2 more units');
    expect(t.pos).toBeCloseTo(0.9);
    const top = slabTrack(
      detail({ kind: 'target_slab', slabs, progress: progress({ units: 26, nextGapUnits: null }) }),
    )!;
    expect(top).toMatchObject({ gap: null, gapText: 'Top slab reached', nextReward: null, pos: 1 });
    expect(
      slabTrack(detail({ kind: 'target_slab', slabs: [slab({ blockSize: null })] })),
    ).toBeNull();
  });

  it('a long ladder (50 slabs) marks only the first, the next and the top on the track, far enough apart to read', () => {
    const slabs = Array.from({ length: 50 }, (_, i) =>
      slab({
        reward: `Special support ₹${100 + i * 20} / unit`,
        blockSize: null,
        freeUnits: null,
        fromUnits: i * 2 + 1,
        toUnits: i * 2 + 2,
        supportPerUnit: 100 + i * 20,
        reached: i < 19,
      }),
    );
    const t = slabTrack(
      detail({ kind: 'price_support', slabs, progress: progress({ units: 37, nextGapUnits: 2 }) }),
    )!;
    expect(t.stops).toHaveLength(50);
    const marked = t.stops.filter((s) => s.mark);
    expect(marked.map((s) => s.short)).toEqual(['1 unit', '39 units', '99 units']);
    for (const [i, a] of marked.entries())
      for (const b of marked.slice(i + 1)) expect(Math.abs(a.pos - b.pos)).toBeGreaterThan(0.1);
    // a short ladder marks every stop, as before
    const three = slabTrack(detail({ kind: 'target_slab', slabs: valueSlabs }))!;
    expect(three.stops.every((s) => s.mark)).toBe(true);
  });

  it('short rupees in lakh and crore', () => {
    expect(shortRupees(500000)).toBe('₹5 L');
    expect(shortRupees(1250000)).toBe('₹12.5 L');
    expect(shortRupees(25000000)).toBe('₹2.5 Cr');
    expect(shortRupees(75000)).toBe('₹75,000');
  });
});

describe('price support', () => {
  const flat = detail({
    kind: 'price_support',
    slabs: [slab({ blockSize: null, freeUnits: null, supportPerUnit: 1000 })],
    progress: progress({
      units: 9,
      blocksDone: 0,
      blocksWaitingChoice: 0,
      earnedAmount: 0,
      rewardText: null,
    }),
  });

  it('₹1,000 on each of 9 units is ₹9,000 on the bills', () => {
    expect(supportView(flat)).toEqual({ perUnit: 1000, best: 1000, total: 9000, units: 9 });
    expect(schemeStats(flat).map((s) => [s.label, s.value])).toEqual([
      ['Units bought', '9 units'],
      ['Support on your bills', '₹9,000'],
    ]);
  });

  it('volume slabs: the reached slab’s support, none below the first', () => {
    const slabs = [
      slab({ blockSize: null, freeUnits: null, supportPerUnit: 500, fromUnits: 5, reached: true }),
      slab({ blockSize: null, freeUnits: null, supportPerUnit: 800, fromUnits: 10 }),
    ];
    expect(
      supportView(detail({ kind: 'price_support', slabs, progress: progress({ units: 7 }) })),
    ).toMatchObject({ perUnit: 500, best: 800, total: 3500 });
    const below = slabs.map((s) => ({ ...s, reached: false }));
    expect(
      supportView(
        detail({ kind: 'price_support', slabs: below, progress: progress({ units: 2 }) }),
      ),
    ).toMatchObject({ perUnit: null, total: null });
  });
});

describe('stat tiles', () => {
  it('buy X get Y: counted, rewards, CN earned, on hold, adjusted (minus), with the net', () => {
    const stats = schemeStats(
      detail({ progress: progress({ onHoldAmount: 2000, adjustedAmount: 4000 }) }),
    );
    expect(stats.map((s) => [s.label, s.value, s.sub, s.tone])).toEqual([
      ['Counted', '14 units', null, 'plain'],
      // H3 (UX review 09-12-2026): not confirmed by GroNext yet, so nothing reads "earned"
      ['Rewards reached', '2', null, 'plain'],
      ['Estimated credit note', '₹12,000', 'Net ₹8,000 (to be confirmed by GroNext team)', 'plus'],
      ['On hold', '₹2,000', null, 'plain'],
      ['Adjusted for returns', '−₹4,000', null, 'minus'],
    ]);
    const confirmed = schemeStats(
      detail({ progress: progress({ rewardChoice: 'cn', adjustedAmount: 4000 }) }),
    );
    expect(confirmed.map((s) => [s.label, s.sub])).toEqual(
      expect.arrayContaining([
        ['Rewards earned', null],
        ['Credit note earned', 'Net ₹8,000'],
      ]),
    );
  });

  it('a value target counts rupees with the units under', () => {
    const s = schemeStats(
      detail({
        kind: 'target_slab',
        slabs: valueSlabs,
        progress: progress({ value: 612000, units: 7, earnedAmount: 0 }),
      }),
    );
    expect(s).toEqual([
      { key: 'value', label: 'Counted', value: '₹6,12,000', sub: '7 units', tone: 'plain' },
    ]);
  });
});

describe('the reward card: GroNext confirms, the store never chooses', () => {
  it('earned and not chosen: to be confirmed, with what each reward is and how many wait', () => {
    expect(rewardCardView(detail())).toEqual({
      status: 'pending',
      pill: 'To be confirmed by GroNext team',
      what: 'Each reward: 1 free 32" TV or ₹12,000 credit note',
      choice: null,
      waiting: '1 reward waiting for GroNext team',
    });
  });

  it('chosen by GroNext, then settled; a target names the slab reached', () => {
    expect(
      rewardCardView(
        detail({ progress: progress({ rewardChoice: 'cn', blocksWaitingChoice: 0 }) }),
      ),
    ).toMatchObject({
      status: 'confirmed',
      pill: 'Confirmed by GroNext team',
      choice: 'Reward: Credit note',
      waiting: null,
    });
    expect(
      rewardCardView(detail({ progress: progress({ rewardChoice: 'free', settled: true }) })),
    ).toMatchObject({
      status: 'settled',
      pill: 'Settled',
      waiting: null,
    });
    expect(
      rewardCardView(
        detail({
          kind: 'target_slab',
          slabs: valueSlabs,
          progress: progress({ value: 612000, blocksDone: 0, blocksWaitingChoice: 0 }),
        }),
      )?.what,
    ).toBe('Slab reached: ₹10,000 credit note');
  });

  it('nothing earned: no card', () => {
    expect(
      rewardCardView(
        detail({ progress: progress({ blocksDone: 0, blocksWaitingChoice: 0, earnedAmount: 0 }) }),
      ),
    ).toBeNull();
  });
});

describe('tracking by date', () => {
  const line = (
    date: string,
    doc: string,
    o: Partial<SchemeLedgerLine> = {},
  ): SchemeLedgerLine => ({
    date,
    doc,
    units: 1,
    effect: 'counted',
    effectLabel: 'Counted',
    amount: null,
    ...o,
  });
  it('newest day first, one group a day, each day in the order given; returns read minus', () => {
    const days = ledgerDays([
      line('2026-12-02', 'IN 1', { units: 3 }),
      line('2026-12-02', 'GR 2', { effect: 'returned', effectLabel: 'Returned' }),
      line('2026-12-01', 'IN 3', {
        units: 0,
        effect: 'earned',
        effectLabel: 'Earned',
        amount: 12000,
      }),
      line('2026-12-03', 'IN 4', { effect: 'free_piece', effectLabel: 'Free piece' }),
      line('2026-12-02', 'IN 5'),
    ]);
    expect(days.map((d) => [d.label, d.lines.map((l) => l.line.doc)])).toEqual([
      ['03-12-2026', ['IN 4']],
      ['02-12-2026', ['IN 1', 'GR 2', 'IN 5']],
      ['01-12-2026', ['IN 3']],
    ]);
    expect(days[1]!.lines[1]!.view).toMatchObject({ units: '-1 unit', tone: 'minus' });
    expect(days[2]!.lines[0]!.view).toMatchObject({ units: null, amount: '₹12,000', tone: 'plus' });
    expect(ledgerDays([])).toEqual([]);
  });
});

describe('what to buy', () => {
  it('the free item’s photo only when one product has its name', () => {
    expect(freeItemProductId(detail())).toBe('00000000-0000-4000-8000-000000000001');
    const two = detail({
      items: {
        total: 2,
        page: 1,
        pageSize: 24,
        items: [item(1, 'Synth TV 32'), item(2, 'synth tv 32 ')],
      },
    });
    expect(freeItemProductId(two)).toBeNull();
    expect(freeItemProductId(detail({ kind: 'target_slab' }))).toBeNull();
  });

  it('shop only a live scheme with products', () => {
    expect(schemeShoppable(detail())).toBe(true);
    expect(schemeShoppable(detail({ status: 'paused' }))).toBe(false);
    expect(schemeShoppable(detail({ items: { total: 0, page: 1, pageSize: 24, items: [] } }))).toBe(
      false,
    );
  });
});

describe('the reward teaser', () => {
  it('says what the scheme gives, in the feed words', () => {
    expect(schemeTeaser(detail())).toBe('Every 6 units: 1 free 32" TV or ₹12,000 credit note');
    expect(schemeTeaser(detail({ kind: 'target_slab', slabs: valueSlabs }))).toBe(
      'Top slab: ₹60,000 credit note',
    );
    expect(schemeTeaser(detail({ kind: 'price_support' }))).toBe('On every unit of 2 products');
    const none = { total: 0, page: 1, pageSize: 24, items: [] };
    expect(
      schemeTeaser(
        detail({ kind: 'price_support', headline: 'Special support ₹1,000 / unit', items: none }),
      ),
    ).toBe('Special support ₹1,000 / unit');
    expect(schemeTeaser(detail({ slabs: [] }))).toBe('Buy 6, get 1 free');
  });
});
