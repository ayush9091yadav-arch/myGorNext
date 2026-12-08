import { istToday, Role } from '@mygronext/shared';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { type Clock, CLOCK, Infra } from '../infra.js';

export interface FreshIdentity {
  person: {
    id: string;
    displayName: string;
    /** E.164. */
    mobile: string;
    privacyVersion: string | null;
    /** auth.person.version, stored in the session for the revocation check. */
    version: number;
  };
  /** Active memberships on active firms, by firm name. */
  firms: { id: string; name: string; code: string; role: Role }[];
  /**
   * Owner 08-12-2026: a brand login's brand codes (sorted), or null for a store person. A brand
   * person past their last day (valid_until, IST) is not loaded at all (null identity).
   */
  brands: string[] | null;
}

/** Anything with pg's query (a pool or a client inside a transaction). */
export type Queryable = Pick<pg.Pool | pg.PoolClient, 'query'>;

/**
 * Person and memberships read straight from Postgres for login, firm switch and /me.
 * Never goes through PersonVersionCache: login must not trust a cached "not found" or an
 * old role (the caller evicts the cache entry afterwards).
 */
@Injectable()
export class IdentityRepo {
  constructor(
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** The active person (login allowed now) and their active firms, or null. */
  async loadFresh(
    personId: string,
    db: Queryable = this.infra.authPool,
  ): Promise<FreshIdentity | null> {
    const p = await db.query<{
      id: string;
      display_name: string;
      mobile: string;
      privacy_version: string | null;
      version: number;
      kind: string;
      brands: string[] | null;
    }>(
      `SELECT p.id, p.display_name, p.mobile, p.privacy_version, p.version, p.kind,
              (SELECT array_agg(s.brand_code ORDER BY s.brand_code COLLATE "C")
                 FROM auth.brand_scope s WHERE s.person_id = p.id) AS brands
         FROM auth.person p
        WHERE p.id = $1 AND p.status = 'active'
          AND (p.login_not_before IS NULL OR p.login_not_before <= now())
          AND (p.valid_until IS NULL
               OR p.valid_until >= $2::date)`,
      // the IST day by the app's clock, as the session cache counts it
      [personId, istToday(new Date(this.clock.now()))],
    );
    const row = p.rows[0];
    if (row === undefined) return null;
    if (row.kind === 'brand')
      return {
        person: {
          id: row.id,
          displayName: row.display_name,
          mobile: row.mobile,
          privacyVersion: row.privacy_version,
          version: row.version,
        },
        firms: [],
        brands: row.brands ?? [],
      };
    const f = await db.query<{ id: string; name: string; card_code: string; role: string }>(
      `SELECT f.id, f.name, f.card_code, m.role
         FROM auth.membership m
         JOIN core.firm f ON f.id = m.firm_id
        WHERE m.person_id = $1 AND m.status = 'active' AND f.active
        ORDER BY f.name, f.id`,
      [personId],
    );
    return {
      person: {
        id: row.id,
        displayName: row.display_name,
        mobile: row.mobile,
        privacyVersion: row.privacy_version,
        version: row.version,
      },
      firms: f.rows.map((r) => ({
        id: r.id,
        name: r.name,
        code: r.card_code,
        role: Role.parse(r.role),
      })),
      brands: null,
    };
  }
}
