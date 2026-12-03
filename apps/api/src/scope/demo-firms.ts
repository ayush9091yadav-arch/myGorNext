import { Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '../config.js';
import { type Clock, CLOCK, CONFIG, Infra } from '../infra.js';

/** How long one firm's flag is trusted in memory. */
const TTL_MS = 60_000;

/**
 * Ruling 525: core.firm.demo, the synthetic store-review firm. A demo firm never sees a price
 * (every product is "price on request", so nothing can go in its cart) and its orders are never
 * pushed to Sales Connect. Read through the auth pool (portal_api cannot see core.firm), cached a
 * minute per firm. A failed read fails the request (never "not demo" by accident).
 */
@Injectable()
export class DemoFirms {
  private readonly cache = new Map<string, { demo: boolean; at: number }>();

  constructor(
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  /**
   * True when this firm is a demo firm whose prices are withheld. Ruling 528: with
   * DEMO_SHOW_PRICES=true a demo firm is treated as any other firm (prices, cart, orders).
   */
  async isDemo(firmId: string): Promise<boolean> {
    if (this.cfg.demoShowPrices) return false;
    return this.flag(firmId);
  }

  private async flag(firmId: string): Promise<boolean> {
    const now = this.clock.now();
    const hit = this.cache.get(firmId);
    if (hit !== undefined && now - hit.at < TTL_MS) return hit.demo;
    const r = await this.infra.authPool.query<{ demo: boolean }>(
      'SELECT demo FROM core.firm WHERE id = $1',
      [firmId],
    );
    const demo = r.rows[0]?.demo === true;
    if (this.cache.size > 10_000) this.cache.clear();
    this.cache.set(firmId, { demo, at: now });
    return demo;
  }
}
