import type pg from 'pg';

/*
 * Synthetic brand offers and bundles for API tests, written as portal_sync (the role the
 * offers sync uses). Every brand, offer and amount is made up.
 */

export interface SeedLine {
  appliesTo: 'items' | 'group' | 'brand';
  items?: string[];
  group?: string | null;
  upiCashback?: number | null;
  cardCashback?: number | null;
  cardCashbackPct?: number | null;
  cardLabel?: string | null;
  emiType?: 'no_cost' | 'low_cost' | null;
  emiTenures?: string | null;
  banks?: string | null;
  minBill?: number | null;
  slabCashback?: number | null;
  maxAmount?: number | null;
  benefitText?: string | null;
  lineFrom?: string | null;
  lineTo?: string | null;
  /** Per-store targeting: card codes the line is limited to (absent = every store). */
  onlyStores?: string[];
}

export interface SeedOffer {
  code: string;
  brand: string;
  category: 'IT' | 'CE' | 'SDA';
  title: string;
  type?: 'card_cashback' | 'upi_cashback' | 'emi' | 'exchange' | 'other';
  audience?: 'customers' | 'partners';
  validFrom: string;
  validTo: string;
  note?: string | null;
  lines: SeedLine[];
}

export class OfferSeed {
  constructor(private readonly c: pg.Client) {}

  async offer(o: SeedOffer): Promise<string> {
    const r = await this.c.query<{ id: string }>(
      `INSERT INTO catalogue.offer (code, brand_code, category, title, offer_type, audience,
                                    valid_from, valid_to, partner_note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [
        o.code,
        o.brand,
        o.category,
        o.title,
        o.type ?? 'card_cashback',
        o.audience ?? 'customers',
        o.validFrom,
        o.validTo,
        o.note ?? null,
      ],
    );
    const id = r.rows[0]?.id ?? '';
    for (const [ord, l] of o.lines.entries()) {
      const line = await this.c.query<{ id: string }>(
        `INSERT INTO catalogue.offer_line (offer_id, ord, applies_to, group_code, upi_cashback,
           card_cashback, card_cashback_pct, card_label, emi_type, emi_tenures, banks, min_bill,
           slab_cashback, max_amount, benefit_text, line_from, line_to, selected_only)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
         RETURNING id`,
        [
          id,
          ord,
          l.appliesTo,
          l.appliesTo === 'group' ? (l.group ?? null) : null,
          l.upiCashback ?? null,
          l.cardCashback ?? null,
          l.cardCashbackPct ?? null,
          l.cardLabel ?? null,
          l.emiType ?? null,
          l.emiTenures ?? null,
          l.banks ?? null,
          l.minBill ?? null,
          l.slabCashback ?? null,
          l.maxAmount ?? null,
          l.benefitText ?? null,
          l.lineFrom ?? null,
          l.lineTo ?? null,
          (l.onlyStores ?? []).length > 0,
        ],
      );
      for (const card of l.onlyStores ?? [])
        await this.c.query(
          'INSERT INTO catalogue.offer_line_store (line_id, card_code) VALUES ($1, $2)',
          [line.rows[0]?.id, card],
        );
      for (const code of l.items ?? [])
        await this.c.query(
          'INSERT INTO catalogue.offer_line_item (line_id, item_code) VALUES ($1, $2)',
          [line.rows[0]?.id, code],
        );
    }
    return id;
  }

  async bundle(
    code: string,
    mainItem: string,
    addOns: { item: string; name: string; units: number; category?: string | null }[],
    validFrom = '2026-11-01',
    validTo: string | null = null,
  ): Promise<string> {
    const r = await this.c.query<{ id: string }>(
      `INSERT INTO catalogue.bundle (code, main_item_code, valid_from, valid_to)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [code, mainItem, validFrom, validTo],
    );
    const id = r.rows[0]?.id ?? '';
    for (const [ord, a] of addOns.entries())
      await this.c.query(
        `INSERT INTO catalogue.bundle_add_on (bundle_id, ord, item_code, name, units, category)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, ord, a.item, a.name, a.units, a.category ?? null],
      );
    return id;
  }

  async syncedAt(at: string): Promise<void> {
    await this.c.query(
      `INSERT INTO catalogue.offer_sync_state (id, synced_at, offers, bundles)
       VALUES (true, $1, 0, 0)
       ON CONFLICT (id) DO UPDATE SET synced_at = EXCLUDED.synced_at`,
      [at],
    );
  }

  async unsynced(): Promise<void> {
    await this.c.query('DELETE FROM catalogue.offer_sync_state');
  }

  async clear(): Promise<void> {
    for (const t of ['offer', 'bundle', 'offer_sync_state'])
      await this.c.query(`DELETE FROM catalogue.${t}`);
  }
}
