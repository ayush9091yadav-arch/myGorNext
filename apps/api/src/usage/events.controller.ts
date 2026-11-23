import { BadRequestException, Body, Controller, HttpCode, Inject, Post, Req } from '@nestjs/common';
import {
  can,
  CLIENT_EVENT_SUBJECT,
  ClientUsageEvent,
  clientSubjectOk,
  DATA_START,
  type ClientEventKind,
  type Permission,
  UsageEventsBody,
} from '@mygronext/shared';
import type { FastifyRequest } from 'fastify';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import type { AppConfig } from '../config.js';
import { type Clock, CLOCK, CONFIG } from '../infra.js';
import { visibleNotificationKinds } from '../notifications/notifications.controller.js';
import { DealerDb, type DealerTx } from '../scope/dealer-db.service.js';
import { RateBucket, RequirePermission } from '../scope/permission.decorator.js';
import { UsageEvents } from './usage-events.service.js';

/** What a person must be allowed to see for a client event to count. */
const NEEDS: Readonly<Record<ClientEventKind, Permission>> = {
  session_resume: 'self.manage',
  product_view: 'catalogue.view',
  category_view: 'catalogue.view',
  group_view: 'catalogue.view',
  brand_view: 'catalogue.view',
  offer_view: 'catalogue.view',
  offer_list_view: 'catalogue.view',
  // Ruling 416: "Explain to customer" (every role that sees the offers).
  offer_explain_view: 'catalogue.view',
  offer_explain_share: 'catalogue.view',
  order_view: 'orders.view',
  document_view: 'documents.list',
  outstanding_view: 'credit.view',
  notification_open: 'notifications.view',
  letter_view: 'letters.view',
  // Ruling 411: the announcement bar, every role.
  announcement_view: 'announcements.view',
};

const ids = (evs: readonly ClientUsageEvent[], kind: ClientEventKind): string[] => [
  ...new Set(evs.filter((e) => e.kind === kind).map((e) => e.subjectId ?? '')),
];

/**
 * POST /v1/events (Ruling 398): the web's and the app's views, in batches of at most 50. Every
 * role may send (each records only for its own session: person, firm, device). Each event is
 * checked on its own and dropped silently when its kind is not a client kind (reserved scheme
 * kinds included), its shape is wrong, the role may not see that screen, or its subject is not
 * one this person may see (another firm's order or document, an unknown product). Answers 204
 * either way, so a sender learns nothing about other firms' ids. Rate limited per session
 * (the `events` bucket). The write is the usage writer's: never awaited.
 */
@Controller('events')
export class EventsController {
  constructor(
    @Inject(DealerDb) private readonly db: DealerDb,
    @Inject(UsageEvents) private readonly usage: UsageEvents,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Post()
  @HttpCode(204)
  @RequirePermission('self.manage')
  @RateBucket('events')
  async events(
    @CurrentSession() s: SessionData,
    @Req() req: FastifyRequest,
    @Body() raw: unknown,
  ): Promise<void> {
    const body = UsageEventsBody.safeParse(raw);
    if (!body.success)
      throw new BadRequestException({ code: 'bad_request', message: 'Invalid request' });
    const evs: ClientUsageEvent[] = [];
    for (const e of body.data.events) {
      const p = ClientUsageEvent.safeParse(e);
      if (!p.success || !clientSubjectOk(p.data) || !can(s.role, NEEDS[p.data.kind])) continue;
      if (p.data.kind === 'order_view' && !this.cfg.features.ordering) continue;
      evs.push(p.data);
    }
    if (evs.length === 0) return;
    const seen = await this.db.run(s, (tx) => this.visible(tx, s, evs), { snapshot: true });
    for (const e of evs) {
      const t = CLIENT_EVENT_SUBJECT[e.kind];
      let props: Record<string, unknown> = {};
      if (t !== null) {
        const known = seen.get(t);
        const extra = known?.get(e.subjectId ?? '');
        if (extra === undefined) continue; // not this person's to see: dropped
        if (e.kind === 'document_view') props = { doc: extra };
        if (e.kind === 'notification_open') props = { kind: extra };
        // Ruling 417: the brand store section followed.
        if (e.kind === 'brand_view' && e.section !== undefined) props = { section: e.section };
      }
      this.usage.record(s, String(req.id), {
        kind: e.kind,
        ...(t === null ? {} : { subject: { type: t, id: e.subjectId ?? '' } }),
        props,
        ...(e.queuedSec === undefined ? {} : { queuedSec: e.queuedSec }),
      });
    }
  }

  /** Per subject type, the ids this person may see (with what the event keeps of them). */
  private async visible(
    tx: DealerTx,
    s: SessionData,
    evs: readonly ClientUsageEvent[],
  ): Promise<Map<string, Map<string, string>>> {
    const out = new Map<string, Map<string, string>>();
    const put = (type: string, rows: { id: string; x?: string | null }[]) =>
      out.set(type, new Map(rows.map((r) => [r.id, r.x ?? ''])));
    const q = async (type: string, list: string[], sql: string) => {
      if (list.length === 0) return;
      put(type, (await tx.query<{ id: string; x?: string }>(sql, [list])).rows);
    };
    await q(
      'product',
      ids(evs, 'product_view'),
      `SELECT id::text AS id FROM catalogue.item WHERE id = ANY($1::uuid[])`,
    );
    await q(
      'offer',
      [
        ...new Set([
          ...ids(evs, 'offer_view'),
          ...ids(evs, 'offer_explain_view'),
          ...ids(evs, 'offer_explain_share'),
        ]),
      ],
      `SELECT id::text AS id FROM catalogue.offer WHERE id = ANY($1::uuid[])`,
    );
    // Ruling 411: an announcement this firm may see (its RLS: the firm's audience).
    await q(
      'announcement',
      ids(evs, 'announcement_view'),
      `SELECT id::text AS id FROM catalogue.announcement WHERE id = ANY($1::uuid[])`,
    );
    await q(
      'group',
      ids(evs, 'group_view'),
      `SELECT slug AS id FROM catalogue.item_group WHERE slug = ANY($1::text[])`,
    );
    await q(
      'brand',
      ids(evs, 'brand_view'),
      `SELECT slug AS id FROM catalogue.brand WHERE slug = ANY($1::text[])`,
    );
    put(
      'category',
      ['IT', 'CE', 'SDA', 'OTHER'].map((id) => ({ id })),
    );
    // Dealer rows: RLS keeps them to the session firm.
    // Ruling 401: a letter of this firm's audience, shown (RLS: never another firm's).
    await q(
      'letter',
      ids(evs, 'letter_view'),
      `SELECT id::text AS id FROM catalogue.letter WHERE ready AND id = ANY($1::uuid[])`,
    );
    await q(
      'order',
      ids(evs, 'order_view'),
      `SELECT id::text AS id FROM dealer.order_request WHERE id = ANY($1::uuid[])`,
    );
    const docs = ids(evs, 'document_view');
    if (docs.length > 0)
      put(
        'document',
        (
          await tx.query<{ id: string; x: string }>(
            `SELECT id::text AS id, code AS x FROM dealer.document
              WHERE id = ANY($1::uuid[]) AND doc_date >= $2::date`,
            [docs, DATA_START],
          )
        ).rows,
      );
    const notes = ids(evs, 'notification_open');
    if (notes.length > 0) {
      const kinds = await visibleNotificationKinds(
        tx,
        s,
        this.cfg,
        new Date(this.clock.now()),
        notes,
      );
      put(
        'notification',
        [...kinds].map(([id, x]) => ({ id, x })),
      );
    }
    return out;
  }
}
