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
import { recordViews, type ViewRef } from '../catalogue/home-polish.repo.js';
import { UsageEvents } from './usage-events.service.js';
import { BrandView, brandScopeOf, isBrandSession } from '../scope/brand-view.js';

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
  // Ruling 419: the Home banners (every role that browses the catalogue sees them).
  banner_view: 'catalogue.view',
  banner_click: 'catalogue.view',
  // Schemes (04-12-2026): the figures are money, as the Schemes API (price roles only).
  scheme_view: 'catalogue.price',
  scheme_progress_view: 'catalogue.price',
};

/**
 * Owner 08-12-2026: the only events a brand login records (the screens it has); anything else
 * it sends is dropped like an event the role may not send.
 */
const BRAND_EVENTS: ReadonlySet<ClientEventKind> = new Set<ClientEventKind>([
  'session_resume',
  'product_view',
  'category_view',
  'group_view',
  'brand_view',
  'offer_view',
  'offer_list_view',
]);

const ids = (evs: readonly ClientUsageEvent[], kind: ClientEventKind): string[] => [
  ...new Set(evs.filter((e) => e.kind === kind).map((e) => e.subjectId ?? '')),
];

/** The last view of each thing, in batch order (the newest last). */
function dedupeViews(views: readonly ViewRef[]): ViewRef[] {
  const last = new Map<string, ViewRef>();
  for (const v of views) {
    const k = `${v.kind}:${v.ref}`;
    last.delete(k);
    last.set(k, v);
  }
  return [...last.values()];
}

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
  @BrandView()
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
      if (isBrandSession(s) && !BRAND_EVENTS.has(p.data.kind)) continue;
      if (p.data.kind === 'order_view' && !this.cfg.features.ordering) continue;
      evs.push(p.data);
    }
    if (evs.length === 0) return;
    const codes = new Map<string, string>();
    const seen = await this.db.run(s, (tx) => this.visible(tx, s, evs, codes), {
      snapshot: true,
    });
    // Ruling 406: a product or item group shown also goes to the person's recent views (Home's
    // "Your recently viewed items" and "Keep shopping for"), by catalogue code.
    const views: ViewRef[] = [];
    const now = this.clock.now();
    for (const [i, e] of evs.entries()) {
      const t = CLIENT_EVENT_SUBJECT[e.kind];
      let props: Record<string, unknown> = {};
      if (t !== null) {
        const known = seen.get(t);
        const extra = known?.get(e.subjectId ?? '');
        if (extra === undefined) continue; // not this person's to see: dropped
        if (e.kind === 'document_view') props = { doc: extra };
        if (e.kind === 'notification_open') props = { kind: extra };
        // Ruling 418: the brand store section followed.
        if (e.kind === 'brand_view' && e.section !== undefined) props = { section: e.section };
        const code = (t === 'product' || t === 'group') && codes.get(`${t}:${e.subjectId ?? ''}`);
        if ((e.kind === 'product_view' || e.kind === 'group_view') && code)
          views.push({
            kind: e.kind === 'product_view' ? 'product' : 'group',
            ref: code,
            // The batch keeps the order the screens were shown in (1 ms apart at the least).
            at: new Date(now - (e.queuedSec ?? 0) * 1000 - (evs.length - i)),
          });
      }
      this.usage.record(s, String(req.id), {
        kind: e.kind,
        ...(t === null ? {} : { subject: { type: t, id: e.subjectId ?? '' } }),
        props,
        ...(e.queuedSec === undefined ? {} : { queuedSec: e.queuedSec }),
      });
    }
    // Owner 08-12-2026: a brand login keeps no recent views (they are per store).
    if (views.length > 0 && !isBrandSession(s)) {
      // A failure never fails the call.
      try {
        await this.db.run(s, (tx) => recordViews(tx, s, dedupeViews(views)));
      } catch {
        // the views are a convenience; the events above are already queued
      }
    }
  }

  /** Per subject type, the ids this person may see (with what the event keeps of them). */
  private async visible(
    tx: DealerTx,
    s: SessionData,
    evs: readonly ClientUsageEvent[],
    codes: Map<string, string>,
  ): Promise<Map<string, Map<string, string>>> {
    const out = new Map<string, Map<string, string>>();
    const put = (type: string, rows: { id: string; x?: string | null }[]) =>
      out.set(type, new Map(rows.map((r) => [r.id, r.x ?? ''])));
    const q = async (type: string, list: string[], sql: string) => {
      if (list.length === 0) return;
      put(type, (await tx.query<{ id: string; x?: string }>(sql, [list])).rows);
    };
    const products = ids(evs, 'product_view');
    if (products.length > 0) {
      const rows = (
        await tx.query<{ id: string; code: string }>(
          `SELECT i.id::text AS id, i.code FROM catalogue.item i
             JOIN catalogue.brand b ON b.id = i.brand_id
            WHERE i.id = ANY($1::uuid[]) AND ($2::text[] IS NULL OR b.code = ANY($2::text[]))`,
          [products, brandScopeOf(s)],
        )
      ).rows;
      put('product', rows);
      for (const r of rows) codes.set(`product:${r.id}`, r.code);
    }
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
    const groups = ids(evs, 'group_view');
    if (groups.length > 0) {
      const rows = (
        await tx.query<{ id: string; code: string }>(
          `SELECT slug AS id, code FROM catalogue.item_group WHERE slug = ANY($1::text[])`,
          [groups],
        )
      ).rows;
      put('group', rows);
      for (const r of rows) codes.set(`group:${r.id}`, r.code);
    }
    const brandSlugs = ids(evs, 'brand_view');
    if (brandSlugs.length > 0)
      put(
        'brand',
        (
          await tx.query<{ id: string }>(
            `SELECT slug AS id FROM catalogue.brand
              WHERE slug = ANY($1::text[]) AND ($2::text[] IS NULL OR code = ANY($2::text[]))`,
            [brandSlugs, brandScopeOf(s)],
          )
        ).rows,
      );
    // Ruling 419: a banner id names no firm's data (m1..m8, offer-<brand>, new, bundles), and
    // its shape was checked (clientSubjectOk); it is kept as sent.
    put(
      'banner',
      [...ids(evs, 'banner_view'), ...ids(evs, 'banner_click')].map((id) => ({ id })),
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
    // Schemes: a scheme this store has progress for (RLS: the session firm's rows only).
    await q(
      'scheme',
      ids(evs, 'scheme_view'),
      `SELECT s.code AS id FROM dealer.scheme_progress p JOIN catalogue.scheme s ON s.id = p.scheme_id
        WHERE s.code = ANY($1::text[])`,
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
