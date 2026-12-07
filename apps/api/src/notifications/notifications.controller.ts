import {
  APP_VERSION_HEADER,
  NEW_NOTIFICATION_KINDS,
  NEW_NOTIFY_CATEGORIES,
  NOTICE_IN_APP_ON_SQL,
  clientReadsNewNotifications,
  DEFAULT_ON,
  DEFAULT_QUIET,
  NOTIFY_COUNT_CAP,
  NOTIFY_LIST_DAYS,
  NOTIFY_LIST_MAX,
  type Notification,
  NotificationCountResponse,
  type NotificationKind,
  type NotificationLink,
  NotificationReadRequest,
  NotificationsResponse,
  NotifyPrefs,
  NotifyPrefsResponse,
  type NotifyCategory,
  categoriesFor,
  hasPushAmountKind,
  istToday,
  kindsFor,
  notificationText,
  type IssueNoticeEvent,
  type OrderNoticeState,
  type SchemeNoticeEvent,
  type BroadcastType,
  type Role,
  can,
  orderRef,
  wireKindOf,
} from '@mygronext/shared';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { Logger } from 'pino';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import { coverSql } from '../catalogue/offers.repo.js';
import type { AppConfig } from '../config.js';
import { type Clock, CLOCK, CONFIG, LOGGER } from '../infra.js';
import { PushOfferService } from '../push/push-offer.service.js';
import { DealerDb, type DealerTx } from '../scope/dealer-db.service.js';
import { RequirePermission } from '../scope/permission.decorator.js';

/** True for a client that can read the newer notification kinds (the web, or an app >= 1.0.2). */
const modern = (req: FastifyRequest): boolean =>
  clientReadsNewNotifications(req.headers[APP_VERSION_HEADER]);

const OFFERS_STALE_MS = 24 * 60 * 60 * 1000;

interface Row {
  id: string;
  kind: NotificationKind;
  doc_code: string | null;
  doc_number: string | null;
  doc_date: string | null;
  brand: string | null;
  name: string | null;
  created_at: Date;
  read: boolean;
  offer_id: string | null;
  item_id: string | null;
  order_id: string | null;
  order_state: OrderNoticeState | null;
  issue_event: IssueNoticeEvent | null;
  ref: string | null;
  scheme_event: SchemeNoticeEvent | null;
  body: string | null;
  opens: 'home' | 'product' | 'brand' | 'scheme' | 'letter' | null;
  broadcast_type: BroadcastType | null;
  brand_slug: string | null;
  letter_id: string | null;
}

/**
 * The notices a person may see now (Rulings 188, 189): the session firm, the kinds of the role
 * (deliveries only while on), the last 90 days, and only while the thing itself is still there:
 * the document is listed and not cancelled, the receipt is in the synced SAP lines (kept for this
 * check, Ruling 399, though no ledger is shown), the offer is live,
 * covers a listed product and the offers feed is fresh (Rulings 119-123), the item is in the
 * catalogue. $1 firm, $2 person, $3 kinds, $4 IST today, $5 now, $6 offers fresh after.
 */
export const VISIBLE = `
  FROM dealer.notification n
  LEFT JOIN dealer.notification_read r ON r.notification_id = n.id AND r.person_id = $2
  LEFT JOIN dealer.document d ON d.id = n.doc_id
  LEFT JOIN catalogue.offer o ON n.kind = 'offer' AND o.code = n.ref
  LEFT JOIN catalogue.item i ON (n.kind = 'launch' OR (n.kind = 'broadcast' AND n.opens = 'product'))
       AND i.code = n.ref
  LEFT JOIN catalogue.brand bb ON n.kind = 'broadcast' AND n.opens = 'brand' AND bb.code = n.ref
  LEFT JOIN catalogue.letter lt ON (n.kind = 'letter' OR (n.kind = 'broadcast' AND n.opens = 'letter'))
       AND lt.code = n.ref AND lt.ready
 WHERE n.firm_id = $1 AND n.kind = ANY($3::text[])
          AND ${NOTICE_IN_APP_ON_SQL}
   AND n.created_at >= $5::timestamptz - make_interval(days => ${NOTIFY_LIST_DAYS})
   AND CASE n.kind
         WHEN 'receipt' THEN EXISTS (
           SELECT 1 FROM dealer.ledger_line l
            WHERE l.firm_id = n.firm_id AND l.code = 'RCT' AND l.number = n.doc_number
              AND NOT l.cancelled)
         WHEN 'offer' THEN o.id IS NOT NULL
           AND EXISTS (SELECT 1 FROM catalogue.offer_sync_state s WHERE s.id AND s.synced_at > $6)
           AND o.id IN (SELECT c.offer_id FROM (${coverSql('$4::date')}) c)
         WHEN 'launch' THEN i.id IS NOT NULL
         WHEN 'order' THEN n.order_id IS NOT NULL
         WHEN 'issue' THEN n.issue_id IS NOT NULL
         WHEN 'letter' THEN lt.id IS NOT NULL
         WHEN 'broadcast' THEN true
         WHEN 'scheme' THEN EXISTS (
           SELECT 1 FROM catalogue.scheme sc
             JOIN dealer.scheme_progress sp ON sp.scheme_id = sc.id AND sp.firm_id = n.firm_id
            WHERE sc.code = n.ref AND sc.valid_to >= $4::date)
           AND EXISTS (SELECT 1 FROM catalogue.scheme_sync_state ss WHERE ss.id AND ss.synced_at > $6)
         ELSE d.id IS NOT NULL AND NOT d.cancelled
       END`;

/** The parameters of VISIBLE ($1-$6) for this session at `now`. */
export function visibleParams(s: SessionData, cfg: AppConfig, now: Date, modern = true): unknown[] {
  return [
    s.firmId,
    s.personId,
    // An installed app that cannot read the newer kinds never gets them (strict parsing).
    kindsFor(s.role, {
      deliveries: cfg.features.deliveries,
      ordering: cfg.features.ordering,
    }).filter((k) => modern || !(NEW_NOTIFICATION_KINDS as readonly string[]).includes(k)),
    istToday(now),
    now,
    new Date(now.getTime() - OFFERS_STALE_MS),
  ];
}

/**
 * Ruling 398: of these notification ids, the ones this person may see now (the centre's own
 * rule), with their kind. Used to check a `notification_open` usage event.
 */
export async function visibleNotificationKinds(
  tx: DealerTx,
  s: SessionData,
  cfg: AppConfig,
  now: Date,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const r = await tx.query<{ id: string; kind: string }>(
    `SELECT n.id, n.kind ${VISIBLE} AND n.id = ANY($7::uuid[])`,
    [...visibleParams(s, cfg, now), ids],
  );
  return new Map(r.rows.map((x) => [x.id, x.kind]));
}

/**
 * Where a broadcast opens for an installed 1.0.1 app, with the links it knows only: a product, or
 * a letter the role may read. Every other target (home, a brand, a scheme, or one that is gone) is
 * `deliveries`: that app has no screen for it on a phone, so the tap stays on the Notifications
 * list where the full text is shown; the web opens Deliveries (Home while deliveries are off).
 */
function legacyBroadcastLink(r: Row, role: Role): NotificationLink {
  if (r.opens === 'product' && r.item_id !== null) return { page: 'product', id: r.item_id };
  if (r.opens === 'letter' && r.letter_id !== null && can(role, 'letters.view'))
    return { page: 'letter', id: r.letter_id };
  return { page: 'deliveries' };
}

function docLink(r: Row): NotificationLink {
  const code =
    r.doc_code === 'IN' || r.doc_code === 'CN' || r.doc_code === 'GR' ? r.doc_code : undefined;
  return { page: 'documents', number: r.doc_number ?? '', ...(code && { code }) };
}

function linkOf(r: Row, role: Role, modern: boolean): NotificationLink {
  switch (r.kind) {
    case 'invoice':
    case 'credit_note':
      return docLink(r);
    case 'receipt':
      // Ruling 399: no ledger page; a payment received opens Outstanding.
      return { page: 'outstanding' };
    case 'offer':
      return { page: 'offer', id: r.offer_id ?? '' };
    case 'launch':
      return { page: 'product', id: r.item_id ?? '' };
    case 'dispatched':
    case 'delivered':
      // The invoice itself (the phone app has no deliveries screen: it used to land on Home).
      return r.doc_number ? docLink(r) : { page: 'deliveries' };
    case 'order':
    case 'issue':
      return { page: 'order', id: r.order_id ?? '' };
    case 'letter':
      return { page: 'letter', id: r.letter_id ?? '' };
    case 'scheme':
      return { page: 'scheme', code: r.ref ?? '' };
    case 'broadcast': {
      if (!modern) return legacyBroadcastLink(r, role);
      // Where a tap opens; a target that is gone, or a page this role may not open, is Home.
      if (r.opens === 'product' && r.item_id !== null) return { page: 'product', id: r.item_id };
      if (r.opens === 'brand' && r.brand_slug !== null)
        return { page: 'brand', slug: r.brand_slug };
      if (r.opens === 'scheme' && r.ref !== null && can(role, 'catalogue.price'))
        return { page: 'scheme', code: r.ref };
      if (r.opens === 'letter' && r.letter_id !== null && can(role, 'letters.view'))
        return { page: 'letter', id: r.letter_id };
      return { page: 'home' };
    }
  }
}

function toItem(r: Row, role: Role, modern: boolean): Notification {
  const t = notificationText({
    kind: r.kind,
    docCode: r.doc_code,
    docNumber: r.doc_number,
    docDate: r.doc_date,
    brand: r.brand,
    name: r.name,
    orderRef: r.order_id === null ? null : orderRef(r.order_id),
    orderState: r.order_state,
    issueEvent: r.issue_event,
    schemeEvent: r.scheme_event,
    body: r.body,
    broadcastType: r.broadcast_type,
  });
  return {
    id: r.id,
    // A stored kind an installed 1.0.1 app does not know (broadcast) is served as one it does.
    kind: wireKindOf(r.kind, modern),
    title: t.title,
    body: t.body,
    at: r.created_at.toISOString(),
    read: r.read,
    link: linkOf(r, role, modern),
  };
}

const hhmm = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/**
 * Notifications (plan 10, Rulings 188-195). Every role has the centre (`notifications.view`);
 * each kind is then filtered by its own permission, so a Viewer never sees a receipt and no
 * notice carries a price or an amount. Read marks are the caller's own. The message alert
 * settings answer 404 unless message alerts are on (never in the read-only pilot).
 */
@Controller('notifications')
export class NotificationsController {
  constructor(
    @Inject(DealerDb) private readonly db: DealerDb,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(PushOfferService) private readonly push: PushOfferService,
  ) {}

  private params(s: SessionData, req: FastifyRequest): unknown[] {
    return visibleParams(s, this.cfg, new Date(this.clock.now()), modern(req));
  }

  private async unread(tx: DealerTx, p: unknown[]): Promise<number> {
    const c = await tx.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM (SELECT 1 ${VISIBLE} AND r.person_id IS NULL
          LIMIT ${NOTIFY_COUNT_CAP}) x`,
      p,
    );
    return c.rows[0]?.n ?? 0;
  }

  @Get()
  @RequirePermission('notifications.view')
  async list(
    @CurrentSession() s: SessionData,
    @Req() req: FastifyRequest,
  ): Promise<NotificationsResponse> {
    const isModern = modern(req);
    const p = this.params(s, req);
    const out = await this.db.run(
      s,
      async (tx) => {
        const r = await tx.query<Row>(
          `SELECT n.id, n.kind, n.doc_code, n.doc_number,
                  to_char(n.doc_date, 'YYYY-MM-DD') AS doc_date, n.brand, n.name, n.created_at,
                  (r.person_id IS NOT NULL) AS read, o.id AS offer_id, i.id AS item_id, lt.id AS letter_id,
                  n.order_id, n.order_state, n.issue_event, n.ref, n.scheme_event, n.body, n.opens,
                  n.broadcast_type, bb.slug AS brand_slug
           ${VISIBLE}
           ORDER BY n.created_at DESC, n.id LIMIT ${NOTIFY_LIST_MAX}`,
          p,
        );
        return { rows: r.rows, unread: await this.unread(tx, p) };
      },
      { snapshot: true },
    );
    return NotificationsResponse.parse({
      data: { items: out.rows.map((x) => toItem(x, s.role, isModern)), unread: out.unread },
      asOf: new Date(this.clock.now()).toISOString(),
    });
  }

  @Get('count')
  @RequirePermission('notifications.view')
  async count(
    @CurrentSession() s: SessionData,
    @Req() req: FastifyRequest,
  ): Promise<NotificationCountResponse> {
    const p = this.params(s, req);
    const unread = await this.db.run(s, (tx) => this.unread(tx, p), { snapshot: true });
    return NotificationCountResponse.parse({ data: { unread } });
  }

  /** Marks the given notices, or all visible ones, read for the caller only. */
  @Post('read')
  @HttpCode(200)
  @RequirePermission('notifications.view')
  async read(
    @CurrentSession() s: SessionData,
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
  ): Promise<NotificationCountResponse> {
    const body = NotificationReadRequest.safeParse(raw);
    if (!body.success)
      throw new BadRequestException({ code: 'bad_request', message: 'Invalid request' });
    const ids = 'ids' in body.data ? body.data.ids : null;
    const p = this.params(s, req);
    const unread = await this.db.run(s, async (tx) => {
      await tx.query(
        `INSERT INTO dealer.notification_read (notification_id, firm_id, person_id)
         SELECT n.id, n.firm_id, $2 ${VISIBLE} AND r.person_id IS NULL
            AND ($7::uuid[] IS NULL OR n.id = ANY($7::uuid[]))
         ON CONFLICT (notification_id, person_id) DO NOTHING`,
        [...p, ids],
      );
      return this.unread(tx, p);
    });
    return NotificationCountResponse.parse({ data: { unread } });
  }

  /** The groups shown now: Order updates only while push is offered (Ruling 316). */
  private categories(s: SessionData, push: boolean, modern: boolean): NotifyCategory[] {
    return categoriesFor(
      s.role,
      { deliveries: this.cfg.features.deliveries, ordering: this.cfg.features.ordering },
      { messages: this.cfg.features.messages, push },
    ).filter((c) => modern || !(NEW_NOTIFY_CATEGORIES as readonly string[]).includes(c));
  }

  /**
   * Ruling 318: the settings answer while message alerts are on or push is offered on either
   * channel; else 404. Returns whether push is offered.
   */
  private async alertsOn(): Promise<boolean> {
    const push = await this.push.anyOffered();
    if (!this.cfg.features.messages && !push)
      throw new NotFoundException({ code: 'not_found', message: 'Not found' });
    return push;
  }

  @Get('prefs')
  @RequirePermission('notifications.view')
  async prefs(
    @CurrentSession() s: SessionData,
    @Req() req: FastifyRequest,
  ): Promise<NotifyPrefsResponse> {
    const push = await this.alertsOn();
    const allowed = this.categories(s, push, modern(req));
    const row = await this.db.run(s, async (tx) => {
      const r = await tx.query<{
        enabled: string[];
        quiet_from: number | null;
        quiet_to: number | null;
        push_amounts: boolean;
      }>(
        `SELECT enabled, quiet_from, quiet_to, push_amounts FROM dealer.notify_pref
          WHERE firm_id = $1 AND person_id = $2`,
        [s.firmId, s.personId],
      );
      return r.rows[0] ?? null;
    });
    const on = (row?.enabled ?? DEFAULT_ON) as NotifyCategory[];
    const quiet =
      row === null
        ? DEFAULT_QUIET
        : row.quiet_from === null || row.quiet_to === null
          ? null
          : { from: hhmm(row.quiet_from), to: hhmm(row.quiet_to) };
    return NotifyPrefsResponse.parse({
      data: {
        on: allowed.filter((c) => on.includes(c)),
        quiet,
        categories: allowed,
        ...this.amountsOf(s, push, row?.push_amounts ?? false),
      },
    });
  }

  /** Ruling 457: the amounts switch is offered only while push is, to a role with a figure. */
  private amountsOf(s: SessionData, push: boolean, v: boolean): { amounts?: boolean } {
    return push && hasPushAmountKind(s.role) ? { amounts: v } : {};
  }

  @Put('prefs')
  @RequirePermission('notifications.view')
  async savePrefs(
    @CurrentSession() s: SessionData,
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
  ): Promise<NotifyPrefsResponse> {
    const push = await this.alertsOn();
    const allowed = this.categories(s, push, modern(req));
    const body = NotifyPrefs.safeParse(raw);
    if (!body.success || body.data.on.some((c) => !allowed.includes(c)))
      throw new BadRequestException({ code: 'bad_request', message: 'Invalid request' });
    const q = body.data.quiet;
    // Ruling 457: a role or channel without the switch cannot set it; absent keeps the stored value.
    const amountsIn = body.data.amounts;
    if (amountsIn !== undefined && !('amounts' in this.amountsOf(s, push, false)))
      throw new BadRequestException({ code: 'bad_request', message: 'Invalid request' });
    // A group the role may have but that is not shown now (Order updates while push is not
    // offered, Deliveries while off) keeps its saved or default value instead of being dropped.
    const hidden = categoriesFor(
      s.role,
      { deliveries: true, ordering: true },
      { messages: true, push: true },
    ).filter((c) => !allowed.includes(c));
    const stored = await this.db.run(s, async (tx) => {
      const prior = await tx.query<{ enabled: string[]; push_amounts: boolean }>(
        `SELECT enabled, push_amounts FROM dealer.notify_pref WHERE firm_id = $1 AND person_id = $2`,
        [s.firmId, s.personId],
      );
      const was = (prior.rows[0]?.enabled ?? DEFAULT_ON) as NotifyCategory[];
      const keep = hidden.filter((c) => was.includes(c));
      const amounts = amountsIn ?? prior.rows[0]?.push_amounts ?? false;
      await tx.query(
        `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled, quiet_from, quiet_to,
                                         push_amounts)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (firm_id, person_id) DO UPDATE SET enabled = EXCLUDED.enabled,
           quiet_from = EXCLUDED.quiet_from, quiet_to = EXCLUDED.quiet_to,
           push_amounts = EXCLUDED.push_amounts, updated_at = now()`,
        [
          s.firmId,
          s.personId,
          // Groups the role cannot have are kept off; their kinds never reach this person.
          [...body.data.on, ...keep],
          q === null ? null : minutes(q.from),
          q === null ? null : minutes(q.to),
          amounts,
        ],
      );
      return amounts;
    });
    this.log.info({ on: body.data.on.length, quiet: q !== null }, 'notification settings saved');
    return NotifyPrefsResponse.parse({
      data: {
        on: body.data.on,
        quiet: q,
        categories: allowed,
        ...this.amountsOf(s, push, stored),
      },
    });
  }
}
