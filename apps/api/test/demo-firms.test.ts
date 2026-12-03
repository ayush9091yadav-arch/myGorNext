import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import type { Infra } from '../src/infra.js';
import { DemoFirms } from '../src/scope/demo-firms.js';

// Ruling 528: DEMO_SHOW_PRICES lets the demo firm see live prices, use the cart and order.
function make(demo: boolean, show: boolean) {
  let reads = 0;
  const infra = {
    authPool: {
      query: () => {
        reads += 1;
        return Promise.resolve({ rows: [{ demo }] });
      },
    },
  } as unknown as Infra;
  const cfg = { demoShowPrices: show } as AppConfig;
  return { firms: new DemoFirms(infra, { now: () => 0 }, cfg), reads: () => reads };
}

describe('DemoFirms (price withholding)', () => {
  it('DEMO_SHOW_PRICES false: a demo firm has its prices withheld, a real firm does not', async () => {
    expect(await make(true, false).firms.isDemo('f')).toBe(true);
    expect(await make(false, false).firms.isDemo('f')).toBe(false);
  });

  it('DEMO_SHOW_PRICES true: a demo firm is treated like a real firm, without a database read', async () => {
    const m = make(true, true);
    expect(await m.firms.isDemo('f')).toBe(false);
    expect(m.reads()).toBe(0);
    expect(await make(false, true).firms.isDemo('f')).toBe(false);
  });
});
