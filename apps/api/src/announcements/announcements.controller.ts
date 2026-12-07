import {
  type Announcement,
  type AnnouncementLink,
  AnnouncementResponse,
  type AnnouncementTarget,
  ANNOUNCEMENT_HELP_PAGES,
  Permission,
  announcementLinkPermission,
  can,
  currentAnnouncement,
  istToday,
} from '@mygronext/shared';
import {
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { STALE_AFTER_MS } from '../account/account.repo.js';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import type { AppConfig } from '../config.js';
import { offerForStoreSql } from '../catalogue/offers.repo.js';
import { type Clock, CLOCK, CONFIG } from '../infra.js';
import { DealerDb, type DealerTx } from '../scope/dealer-db.service.js';
import { RequirePermission } from '../scope/permission.decorator.js';
import { UsageEvents } from '../usage/usage-events.service.js';

const Id = z.uuid();
const notFound = () => new NotFoundException({ code: 'not_found', message: 'Not found' });

interface Row {
  id: string;
  code: string;
  text: string;
  priority: 'urgent' | 'normal';
  link_target: AnnouncementTarget | null;
  link_ref: string | null;
  valid_from: string;
  valid_till: string;
  published_at: Date;
}

/**
 * Ruling 401's `letters.view` once Letters is merged; until then letters follow
 * `catalogue.price` (the rule Ruling 401 gives `letters.view`).
 */
const LETTERS_VIEW = (Permission.options as readonly string[]).includes('letters.view')
  ? ('letters.view' as Permission)
  : null;

/**
 * The announcement bar (Ruling 411). Every role (`announcements.view`): the text never carries
 * a price, a scheme value or an approval status (Sales Connect and the worker both refuse one).
 *
 *   GET  /v1/announcements/current       the one to show: of the session firm's audience (RLS),
 *                                        current today (IST), not closed by this person; urgent
 *                                        first, then the newest (currentAnnouncement). `data`
 *                                        null when none, or when the feed has not been confirmed
 *                                        for 24 hours (a withdrawn one never lingers).
 *   POST /v1/announcements/:id/dismiss   the ×: per person within the firm, so the web and the
 *                                        phone agree. Idempotent; 404 for one this firm may not
 *                                        see. Records `announcement_dismiss`.
 *
 * A link is given only when this role may open its page and its target is there for this firm
 * (a product in the catalogue, a live offer, a brand, a letter it may read); else text only.
 */
@Controller('announcements')
export class AnnouncementsController {
  constructor(
    @Inject(DealerDb) private readonly db: DealerDb,
    @Inject(UsageEvents) private readonly usage: UsageEvents,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Get('current')
  @RequirePermission('announcements.view')
  async current(@CurrentSession() s: SessionData): Promise<AnnouncementResponse> {
    const now = new Date(this.clock.now());
    const today = istToday(now);
    const out = await this.db.run(
      s,
      async (tx) => {
        const st = await tx.query<{ synced_at: Date }>(
          'SELECT synced_at FROM catalogue.announcement_sync_state WHERE id',
        );
        const syncedAt = st.rows[0]?.synced_at;
        if (syncedAt === undefined || now.getTime() - syncedAt.getTime() > STALE_AFTER_MS)
          return { data: null, asOf: (syncedAt ?? now).toISOString() };
        const r = await tx.query<Row>(
          `SELECT a.id, a.code, a.text, a.priority, a.link_target, a.link_ref,
                  to_char(a.valid_from, 'YYYY-MM-DD') AS valid_from,
                  to_char(a.valid_till, 'YYYY-MM-DD') AS valid_till, a.published_at
             FROM catalogue.announcement a
            WHERE a.valid_from <= $1::date AND a.valid_till >= $1::date
              AND NOT EXISTS (SELECT 1 FROM dealer.announcement_dismissal d
                               WHERE d.announcement_id = a.id AND d.person_id = $2)`,
          [today, s.personId],
        );
        const pick = currentAnnouncement(
          r.rows.map((x) => ({
            ...x,
            publishedAt: x.published_at.toISOString(),
            validFrom: x.valid_from,
            validTill: x.valid_till,
          })),
          today,
        );
        if (pick === null) return { data: null, asOf: syncedAt.toISOString() };
        const data: Announcement = {
          id: pick.id,
          text: pick.text,
          priority: pick.priority,
          link: await this.link(tx, s, pick, today),
        };
        return { data, asOf: syncedAt.toISOString() };
      },
      { snapshot: true },
    );
    return AnnouncementResponse.parse(out);
  }

  @Post(':id/dismiss')
  @HttpCode(204)
  @RequirePermission('announcements.view')
  async dismiss(
    @CurrentSession() s: SessionData,
    @Param('id') id: string,
    @Req() req: FastifyRequest,
  ): Promise<void> {
    if (!Id.safeParse(id).success) throw notFound();
    const added = await this.db.run(s, async (tx) => {
      // Visible to this firm (the announcement's own RLS), else 404.
      const seen = await tx.query('SELECT 1 FROM catalogue.announcement WHERE id = $1', [id]);
      if (seen.rowCount === 0) throw notFound();
      const r = await tx.query(
        `INSERT INTO dealer.announcement_dismissal (announcement_id, firm_id, person_id)
         VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [id, s.firmId, s.personId],
      );
      return (r.rowCount ?? 0) > 0;
    });
    if (added)
      this.usage.record(s, String(req.id), {
        kind: 'announcement_dismiss',
        subject: { type: 'announcement', id },
      });
  }

  /** Where a tap goes, for this firm and role; null when it may not or cannot go anywhere. */
  private async link(
    tx: DealerTx,
    s: SessionData,
    a: Pick<Row, 'link_target' | 'link_ref'>,
    today: string,
  ): Promise<AnnouncementLink | null> {
    const t = a.link_target;
    const ref = a.link_ref;
    if (t === null) return null;
    const need =
      t === 'letter' && LETTERS_VIEW !== null ? LETTERS_VIEW : announcementLinkPermission(t);
    if (!can(s.role, need)) return null;
    const one = async (sql: string): Promise<string | null> =>
      ref === null ? null : ((await tx.query<{ v: string }>(sql, [ref])).rows[0]?.v ?? null);
    switch (t) {
      case 'product': {
        const id = await one('SELECT id::text AS v FROM catalogue.item WHERE code = $1');
        return id === null ? null : { target: 'product', id };
      }
      case 'offer': {
        if (ref === null) return null;
        const r = await tx.query<{ v: string }>(
          `SELECT o.id::text AS v FROM catalogue.offer o
            WHERE o.code = $1 AND o.valid_from <= $2::date AND o.valid_to >= $2::date
              AND ${offerForStoreSql('o')}`,
          [ref, today],
        );
        const id = r.rows[0]?.v;
        return id === undefined ? null : { target: 'offer', id };
      }
      case 'brand': {
        const slug = await one('SELECT slug AS v FROM catalogue.brand WHERE code = $1');
        return slug === null ? null : { target: 'brand', slug };
      }
      case 'letter': {
        // Ruling 401's table (RLS: only a letter this firm may read), when Letters is merged.
        const has = await tx.query<{ t: string | null }>(
          `SELECT to_regclass('catalogue.letter')::text AS t`,
        );
        if (has.rows[0]?.t == null) return null;
        const id = await one('SELECT id::text AS v FROM catalogue.letter WHERE code = $1');
        return id === null ? null : { target: 'letter', id };
      }
      case 'orders':
        return this.cfg.features.ordering ? { target: 'orders' } : null;
      case 'outstanding':
        return { target: 'outstanding' };
      case 'help':
        return (ANNOUNCEMENT_HELP_PAGES as readonly string[]).includes(ref ?? '')
          ? { target: 'help', page: ref as (typeof ANNOUNCEMENT_HELP_PAGES)[number] }
          : null;
    }
  }
}
