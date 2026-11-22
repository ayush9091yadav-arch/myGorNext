import { Role } from '@mygronext/shared';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Infra } from '../infra.js';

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
  constructor(@Inject(Infra) private readonly infra: Infra) {}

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
    }>(
      `SELECT id, display_name, mobile, privacy_version, version
         FROM auth.person
        WHERE id = $1 AND status = 'active'
          AND (login_not_before IS NULL OR login_not_before <= now())`,
      [personId],
    );
    const row = p.rows[0];
    if (row === undefined) return null;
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
    };
  }
}
