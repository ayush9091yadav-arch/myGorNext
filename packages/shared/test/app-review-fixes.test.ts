import { describe, expect, it } from 'vitest';
import {
  AUDIENCE_LABEL,
  CANT_REACH_TEXT,
  CartAdd,
  ORDER_STATE_LABELS,
  QueryCache,
  boughtName,
  buyAgainOnRow,
  errorReason,
  heroCards,
  notificationText,
  offerTitleShown,
  orderErrorText,
  shortcutsFor,
  topPicks,
  type OrderState,
} from '../src/index.js';

// Deep reviews 09-12-2026 (logic + UX), the shared parts of the fixes. Synthetic data only.

describe('F4: a cart add may carry its own id', () => {
  const productId = '11111111-1111-4111-8111-111111111111';
  it('opId is optional (an older app sends none) and must be a uuid', () => {
    expect(CartAdd.safeParse({ productId, units: 2 }).success).toBe(true);
    expect(
      CartAdd.safeParse({ productId, units: 2, opId: '22222222-2222-4222-8222-222222222222' })
        .success,
    ).toBe(true);
    expect(CartAdd.safeParse({ productId, units: 2, opId: 'x' }).success).toBe(false);
  });
});

describe('F7: a save already writing cannot bring cleared copies back', () => {
  it('the wipe waits for the save, and a save queued after a clear is dropped', async () => {
    const log: string[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((ok) => (release = ok));
    let file: unknown = null;
    const cache = new QueryCache({
      storage: {
        load: async () => null,
        save: async (e) => {
          log.push('save-start');
          await gate;
          file = e;
          log.push('save-end');
        },
        wipe: async () => {
          file = null;
          log.push('wipe');
        },
      },
      persist: () => true,
      saveDelayMs: 1,
    });
    cache.set('/a', { data: 1 });
    const saving = cache.flush();
    await Promise.resolve();
    await Promise.resolve();
    const clearing = cache.clear();
    release();
    await Promise.all([saving, clearing]);
    expect(file).toBeNull();
    expect(log.at(-1)).toBe('wipe');
  });
});

describe('notes: firm_switched and rate_limited have their own words', () => {
  it('neither is "That did not go through"', () => {
    for (const c of ['firm_switched', 'rate_limited'])
      expect(orderErrorText(c)).not.toBe('That did not go through. Try again.');
    expect(orderErrorText('firm_switched')).toMatch(/another store/);
    expect(orderErrorText('rate_limited')).toMatch(/wait a minute/);
  });
});

describe('H2: no answer blames neither the internet nor myGroNext', () => {
  it('one neutral sentence', () => {
    expect(CANT_REACH_TEXT).toBe(
      'myGroNext can’t be reached right now. Check your internet, or try again in a minute.',
    );
    expect(errorReason('network', 'Your orders')).toBe(CANT_REACH_TEXT);
    expect(CANT_REACH_TEXT).not.toMatch(/you are offline|you’re offline/i);
  });
});

describe('H4: part_approved reads "Being approved"', () => {
  it('the label and the notice', () => {
    expect(ORDER_STATE_LABELS.part_approved).toBe('Being approved');
    const n = notificationText({ kind: 'order', orderRef: 'GN-1', orderState: 'part_approved' });
    expect(n.title).toBe('Order GN-1 is being approved');
    expect(JSON.stringify(ORDER_STATE_LABELS)).not.toMatch(/Partially approved/);
  });
});

describe('H5: Buy again only on an order that is done with', () => {
  it('billed and on, cancelled, declined, not received: yes; open ones: no', () => {
    const yes: OrderState[] = [
      'billed',
      'dispatched',
      'delivered',
      'ready_for_pickup',
      'collected',
      'cancelled',
      'declined',
      'not_sent',
    ];
    const no: OrderState[] = [
      'received',
      'part_approved',
      'approved',
      'confirmed',
      'on_hold',
      'part_billed',
    ];
    for (const s of yes) expect(buyAgainOnRow(s)).toBe(true);
    for (const s of no) expect(buyAgainOnRow(s)).toBe(false);
  });
});

describe('M1: an offer title keeps its own hyphens', () => {
  it('"No-cost EMI" and model codes stay; a file name\'s "_-_" is spaced', () => {
    expect(offerTitleShown('No-cost EMI on CQ-LA965B', 'Nova')).toBe('No-cost EMI on CQ-LA965B');
    expect(offerTitleShown('Diwali_-_Week_2', 'Nova')).toBe('Diwali - Week 2');
    expect(offerTitleShown('Festive -Bonanza', 'Nova')).toBe('Festive - Bonanza');
  });
});

describe('M5, L2: "Buy again" for a person who may order, "Bought before" otherwise', () => {
  it('the name', () => {
    expect(boughtName(true)).toBe('Buy again');
    expect(boughtName(false)).toBe('Bought before');
  });
  it('the Home shortcut', () => {
    const may = { catalogue: true, orders: false, outstanding: true, letters: false };
    expect(shortcutsFor({ ...may, order: false })[0]?.label).toBe('Bought before');
    expect(shortcutsFor({ ...may, order: true })[0]?.label).toBe('Buy again');
    expect(shortcutsFor(may)[0]?.label).toBe('Buy again');
  });
  it('the Home card', () => {
    const product = {
      id: '33333333-3333-4333-8333-333333333333',
      name: 'Synth TV 1',
      brand: 'Nova',
      model: 'NV-1',
      photo: null,
    };
    const base = { invoices: null, boughtBefore: [product] } as unknown as Parameters<
      typeof heroCards
    >[0];
    expect(heroCards({ ...base, mayOrder: false })[0]?.title).toBe('Bought before');
    expect(heroCards(base)[0]?.title).toBe('Buy again');
  });
});

describe('M6: store words', () => {
  it('an offer for stores says so', () => {
    expect(AUDIENCE_LABEL.partners).toBe('For stores');
  });
});

describe('M10: a Shop tile carries the model code', () => {
  it('Top picks product tiles', () => {
    const p = {
      id: '44444444-4444-4444-8444-444444444444',
      name: 'LED TV 55" 4K UHD Smart',
      brand: 'Nova',
      model: 'NV-55UX@2026',
      photo: null,
    };
    const home = {
      categories: [],
      newLaunches: [p],
      boughtBefore: [p],
      bundles: [],
    } as unknown as Parameters<typeof topPicks>[0];
    const blocks = topPicks(home);
    const bought = blocks.find((b) => b.id === 'bought');
    expect(bought?.title).toBe('Buy again');
    expect(bought?.tiles[0]?.model).toBe('NV-55UX');
    expect(topPicks(home, false).find((b) => b.id === 'bought')?.title).toBe('Bought before');
  });
});
