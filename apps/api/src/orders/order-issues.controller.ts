import {
  ORDER_ISSUE_LIST_DAYS,
  ORDER_ISSUE_LIST_MAX,
  ORDER_ISSUE_REPLIES_MAX,
  ORDER_ISSUES_PER_ORDER,
  ORDER_ISSUES_PER_PERSON_PER_DAY,
  type OrderIssue,
  OrderIssueCreate,
  OrderIssueCreatedResponse,
  OrderIssuesResponse,
  type OrderIssueStatus,
  type OrderIssueType,
  cleanOrderIssueNote,
  orderIssueErrorText,
  orderIssueNoteProblem,
  orderIssuePhotoProblem,
  orderIssueRef,
  orderRef,
} from '@mygronext/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { Logger } from 'pino';
import { z } from 'zod';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import type { AppConfig } from '../config.js';
import { type Clock, CLOCK, CONFIG, Infra, LOGGER } from '../infra.js';
import { DealerDb, type DealerTx } from '../scope/dealer-db.service.js';
import { RequirePermission } from '../scope/permission.decorator.js';
import { UsageEvents } from '../usage/usage-events.service.js';
import { ISSUE_PHOTO_STORED_TYPE, reencodeIssuePhoto } from './issue-photo.js';
import { audit, requireOrdering } from './ordering.js';
import { displayNames } from './orders.repo.js';

const Id = z.uuid();
const notFound = () => new NotFoundException({ code: 'not_found', message: 'Not found' });
const IST_DAY = `date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'`;

/** A refusal with the shared words (the web and the app show them). */
class IssueError extends HttpException {
  constructor(code: string, status: HttpStatus) {
    super({ code, message: orderIssueErrorText(code) }, status);
  }
}

interface IssueRow {
  id: string;
  order_id: string;
  person_id: string;
  type: OrderIssueType;
  body: string | null;
  photo_count: number;
  status: OrderIssueStatus;
  status_at: Date;
  created_at: Date;
  push_state: 'pending' | 'sent' | 'refused';
}
interface ReplyRow {
  issue_id: string;
  body: string;
  at: Date;
}

const HANDOVER = { pending: 'sending', sent: 'received', refused: 'not_received' } as const;

const COLUMNS = `i.id, i.order_id, i.person_id, i.type, i.body, i.photo_count, i.status, i.status_at,
  i.created_at, i.push_state`;

/**
 * "Help with this order" (Ruling 405). Owner and Purchaser, the roles that see orders
 * (`orders.view`), ask GroNext for help with one of their firm's orders: a type, an optional
 * plain-text note (1-500 characters) and up to 4 photos (JPEG, PNG or WebP, at most 1 MB each,
 * checked by their bytes). The worker pushes it to Sales Connect, where it becomes a Partner
 * Issue for the sales team and the back office (never an RMA); the status and the replies a
 * person there marked for the partner come back through the status pull. Issues belong to the
 * order and so to the firm: every Owner and Purchaser of the firm sees an order's issues, as they
 * see the order (RLS keeps every other firm out). Photos are never read back. Logs and audit
 * carry ids, the type and counts, never the note.
 */
@Controller()
export class OrderIssuesController {
  constructor(
    @Inject(DealerDb) private readonly db: DealerDb,
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(UsageEvents) private readonly usage: UsageEvents,
  ) {}

  @Get('orders/:id/issues')
  @RequirePermission('orders.view')
  async ofOrder(
    @CurrentSession() s: SessionData,
    @Param('id') id: string,
  ): Promise<OrderIssuesResponse> {
    requireOrdering(this.cfg);
    if (!Id.safeParse(id).success) throw notFound();
    const items = await this.db.run(s, async (tx) => {
      const o = await tx.query('SELECT 1 FROM dealer.order_request WHERE id = $1', [id]);
      if (o.rowCount === 0) throw notFound();
      return this.read(tx, 'i.order_id = $1', [id]);
    });
    return this.answer(items);
  }

  @Get('order-issues')
  @RequirePermission('orders.view')
  async mine(@CurrentSession() s: SessionData): Promise<OrderIssuesResponse> {
    requireOrdering(this.cfg);
    const items = await this.db.run(s, (tx) =>
      this.read(tx, `i.created_at >= now() - make_interval(days => $1)`, [ORDER_ISSUE_LIST_DAYS]),
    );
    return this.answer(items);
  }

  @Post('orders/:id/issues')
  @HttpCode(201)
  @RequirePermission('orders.view')
  async create(
    @CurrentSession() s: SessionData,
    @Param('id') id: string,
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
  ): Promise<OrderIssueCreatedResponse> {
    requireOrdering(this.cfg);
    if (!Id.safeParse(id).success) throw notFound();
    const body = OrderIssueCreate.safeParse(raw);
    if (!body.success)
      throw new HttpException({ code: 'bad_request', message: 'Invalid request' }, 400);
    const note = cleanOrderIssueNote(body.data.note);
    if (orderIssueNoteProblem(note) !== null)
      throw new IssueError('issue_note_too_long', HttpStatus.BAD_REQUEST);
    const role = s.role === 'owner' || s.role === 'purchaser' ? s.role : null;
    if (role === null) throw notFound();
    const raws: Buffer[] = [];
    for (const p of body.data.photos ?? []) {
      const raw = Buffer.from(p.data, 'base64');
      if (orderIssuePhotoProblem(p.contentType, raw) !== null)
        throw new IssueError('issue_photo', HttpStatus.BAD_REQUEST);
      raws.push(raw);
    }
    // The cheap refusals come before any photo is decoded (security review 30-11); the
    // transaction below checks them again under the lock.
    if (raws.length > 0) await this.db.run(s, (tx) => this.mayRaise(tx, id, s.personId));
    const photos: { contentType: string; bytes: Buffer }[] = [];
    for (const raw of raws) {
      // Only the bytes we wrote are stored and sent on (security review 30-11).
      const bytes = await reencodeIssuePhoto(raw);
      if (bytes === null) throw new IssueError('issue_photo', HttpStatus.BAD_REQUEST);
      photos.push({ contentType: ISSUE_PHOTO_STORED_TYPE, bytes });
    }

    const issueId = await this.db.run(s, async (tx) => {
      // One at a time per order, so the limits hold under concurrent posts.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext('order_issue:' || $1::text))`, [id]);
      await this.mayRaise(tx, id, s.personId);
      const r = await tx.query<{ id: string }>(
        `INSERT INTO dealer.order_issue (order_id, firm_id, person_id, role, type, body, photo_count)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [id, s.firmId, s.personId, role, body.data.type, note, photos.length],
      );
      const newId = r.rows[0]?.id ?? '';
      let n = 0;
      for (const p of photos) {
        n += 1;
        await tx.query(
          `INSERT INTO dealer.order_issue_photo (issue_id, firm_id, n, content_type, bytes)
           VALUES ($1, $2, $3, $4, $5)`,
          [newId, s.firmId, n, p.contentType, p.bytes],
        );
      }
      return newId;
    });
    await audit(
      this.infra,
      s,
      'order.issue',
      { orderId: id, issueId, type: body.data.type, photos: photos.length },
      req,
    );
    this.usage.record(s, String(req.id), {
      kind: 'issue_raised',
      subject: { type: 'order', id },
      props: { type: body.data.type, photos: photos.length },
    });
    this.log.info({ order: id, issue: issueId, type: body.data.type }, 'order issue raised');
    const [item] = await this.db.run(s, (tx) => this.read(tx, 'i.id = $1', [issueId]));
    if (item === undefined) throw notFound();
    return OrderIssueCreatedResponse.parse({ data: item });
  }

  /** Refuses an unknown order, one GroNext never received, and one over a limit. */
  private async mayRaise(tx: DealerTx, id: string, personId: string): Promise<void> {
    const o = await tx.query<{ push_state: string; on_order: number; today: number }>(
      `SELECT o.push_state,
              (SELECT count(*)::int FROM dealer.order_issue x WHERE x.order_id = o.id) AS on_order,
              (SELECT count(*)::int FROM dealer.order_issue x
                WHERE x.person_id = $2 AND x.created_at >= ${IST_DAY}) AS today
         FROM dealer.order_request o WHERE o.id = $1`,
      [id, personId],
    );
    const row = o.rows[0];
    if (row === undefined) throw notFound();
    if (row.push_state === 'refused')
      throw new IssueError('issue_order_not_sent', HttpStatus.UNPROCESSABLE_ENTITY);
    if (row.on_order >= ORDER_ISSUES_PER_ORDER || row.today >= ORDER_ISSUES_PER_PERSON_PER_DAY)
      throw new IssueError('issue_limit', HttpStatus.TOO_MANY_REQUESTS);
  }

  private answer(items: OrderIssue[]): OrderIssuesResponse {
    return OrderIssuesResponse.parse({
      data: { items },
      asOf: new Date(this.clock.now()).toISOString(),
    });
  }

  /** The firm's issues matching `where` ($1...), newest first, with their replies. */
  private async read(tx: DealerTx, where: string, args: unknown[]): Promise<OrderIssue[]> {
    const r = await tx.query<IssueRow>(
      `SELECT ${COLUMNS} FROM dealer.order_issue i WHERE ${where}
        ORDER BY i.created_at DESC, i.id LIMIT ${ORDER_ISSUE_LIST_MAX}`,
      args,
    );
    if (r.rows.length === 0) return [];
    const replies = await tx.query<ReplyRow>(
      `SELECT issue_id, body, at FROM dealer.order_issue_reply
        WHERE issue_id = ANY($1::uuid[]) ORDER BY at, sc_id`,
      [r.rows.map((x) => x.id)],
    );
    const by = new Map<string, ReplyRow[]>();
    for (const x of replies.rows) by.set(x.issue_id, [...(by.get(x.issue_id) ?? []), x]);
    const names = await displayNames(this.infra.authPool, [
      ...new Set(r.rows.map((x) => x.person_id)),
    ]);
    return r.rows.map((x) => {
      const rs = (by.get(x.id) ?? []).slice(-ORDER_ISSUE_REPLIES_MAX);
      const last = [x.status_at, x.created_at, ...rs.map((y) => y.at)].reduce((a, b) =>
        b > a ? b : a,
      );
      return {
        id: x.id,
        ref: orderIssueRef(x.id),
        orderId: x.order_id,
        orderRef: orderRef(x.order_id),
        type: x.type,
        note: x.body,
        photoCount: x.photo_count,
        status: x.status,
        handover: HANDOVER[x.push_state],
        raisedBy: names.get(x.person_id) ?? '',
        createdAt: x.created_at.toISOString(),
        updatedAt: last.toISOString(),
        replies: rs.map((y) => ({ text: y.body, at: y.at.toISOString() })),
      };
    });
  }
}
