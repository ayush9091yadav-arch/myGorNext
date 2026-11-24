import type { AppConfig } from '../config.js';
import { TeamResponse, resolveTeam, TeamCategory, type TeamFacts } from '@mygronext/shared';
import { Controller, Get, Inject } from '@nestjs/common';
import { STALE_AFTER_MS } from '../account/account.repo.js';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import { type Clock, CLOCK, CONFIG } from '../infra.js';
import { DealerDb } from '../scope/dealer-db.service.js';
import { RequirePermission } from '../scope/permission.decorator.js';

interface ContactRow {
  territory: string | null;
  buys: string[];
  sales_person: string | null;
  has_map: boolean;
  owner_it: string | null;
  owner_ce: string | null;
  owner_sda: string | null;
  synced_at: Date;
  /** The firm's SAP name (dealer.account), when its account is synced. */
  card_name: string | null;
}

/**
 * Your GroNext team (plan 9, rulings 139-140): per category, the person to call and the desk line.
 * Never an empty card and never a 404 or 503: with no row for the firm, or a row over 24 hours
 * old, the cards are the desks (a stale name could send a call to the wrong person). The desk
 * phones are configuration (TEAM_DESK_*); no personal number is stored or sent.
 */
@Controller('team')
export class TeamController {
  constructor(
    @Inject(DealerDb) private readonly db: DealerDb,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  @Get()
  @RequirePermission('team.view')
  async team(@CurrentSession() s: SessionData): Promise<TeamResponse> {
    const now = this.clock.now();
    const rows = await this.db.run(s, async (tx) => {
      const r = await tx.query<ContactRow>(
        // review P1 point 17: the firm's own name, so it is never shown as its contact
        // (portal_api reads the name from the RLS-protected account row, not core.firm)
        `SELECT t.territory, t.buys, t.sales_person, t.has_map, t.owner_it, t.owner_ce,
                t.owner_sda, t.synced_at, a.card_name
           FROM dealer.team_contact t
           LEFT JOIN dealer.account a ON a.firm_id = t.firm_id
          WHERE t.firm_id = $1`,
        [s.firmId],
      );
      return r.rows;
    });
    const row = rows[0];
    const fresh = row !== undefined && now - row.synced_at.getTime() <= STALE_AFTER_MS;
    const facts: TeamFacts | null = fresh
      ? {
          territory: row.territory,
          buys: row.buys.filter((b) => TeamCategory.safeParse(b).success) as TeamFacts['buys'],
          salesPerson: row.sales_person,
          owners: row.has_map ? { IT: row.owner_it, CE: row.owner_ce, SDA: row.owner_sda } : null,
          firmName: row.card_name,
        }
      : null;
    return TeamResponse.parse({
      data: resolveTeam(facts, this.cfg.team.desks),
      asOf: (fresh ? row.synced_at : new Date(now)).toISOString(),
    });
  }
}
