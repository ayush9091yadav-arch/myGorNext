import {
  ChangeRequestBody,
  CHANGE_REQUESTS_PER_ORDER,
  CONFIRM_RESEND_SECONDS,
  ConfirmCodeBody,
  ConfirmCodeResponse,
  ORDERS_PER_PERSON_PER_DAY,
  OrderResponse,
  OrderReviewBody,
  OrderReviewResponse,
  OrderSubmit,
  OrdersResponse,
  type OrderReview,
  PARTNER_REF_RE,
  ShipToResponse,
  cleanPartnerRef,
  cleanRemarks,
  fromPaise,
  istToday,
  remarksProblem,
  toPaise,
} from '@mygronext/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Logger } from 'pino';
import { z } from 'zod';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import type { AppConfig } from '../config.js';
import { type Clock, CLOCK, CONFIG, Infra, LOGGER } from '../infra.js';
import { DealerDb, type DealerTx } from '../scope/dealer-db.service.js';
import { RequirePermission } from '../scope/permission.decorator.js';
import { type PricedCart, payloadHash, pricedCart } from './cart.repo.js';
import { audit, badRequest, OrderError, requireOrdering } from './ordering.js';
import {
  canRequest,
  displayNames,
  orderDetail,
  listOrders,
  type ReadOptions,
} from './orders.repo.js';

const Id = z.uuid();
const notFound = () => new NotFoundException({ code: 'not_found', message: 'Not found' });
const rupees = (inr: number) => BigInt(inr) * 100n;
/** The last review's hash per person and firm: the code is only sent for it (30 minutes). */
const REVIEW_TTL_S = 1800;
const reviewKey = (s: SessionData) => `order-review:${s.firmId}:${s.personId}`;

/** The start of today in IST, as the database computes it (orders' created_at is the DB's). */
const IST_DAY = `date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'`;

interface Built {
  priced: PricedCart;
  review: OrderReview;
  shipTo: { id: string; name: string; lines: string[] };
}

/**
 * Order requests (plan 13, Rulings 247-257). Owner and Purchaser place (`orders.place`) and see
 * the firm's orders (`orders.view`). The order is what the server priced, never what the client
 * sent: the review returns a hash of exactly that, the confirmation code is bound to it, and the
 * submit recomputes it (409 cart_changed when anything moved). The same submit again answers the
 * same order (idempotent on firm, person and hash). 404 while ordering is off.
 */
@Controller('orders')
export class OrdersController {
  constructor(
    @Inject(DealerDb) private readonly db: DealerDb,
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  private readOptions(): ReadOptions {
    return {
      deliveries: this.cfg.features.deliveries,
      today: istToday(new Date(this.clock.now())),
      names: (ids) => displayNames(this.infra.authPool, ids),
    };
  }

  // ------------------------------------------------------------------ ship-to

  @Get('ship-to')
  @RequirePermission('orders.place')
  async shipTo(@CurrentSession() s: SessionData): Promise<ShipToResponse> {
    requireOrdering(this.cfg);
    const rows = await this.db.run(s, async (tx) => {
      const r = await tx.query<{
        id: string;
        sap_address: string;
        lines: string[];
        is_default: boolean;
      }>(
        `SELECT id, sap_address, lines, is_default FROM dealer.ship_to
          ORDER BY is_default DESC, sap_address, id LIMIT 50`,
      );
      return r.rows;
    });
    return ShipToResponse.parse({
      data: {
        items: rows.map((r) => ({
          id: r.id,
          name: r.sap_address,
          lines: r.lines,
          isDefault: r.is_default,
        })),
      },
      asOf: new Date(this.clock.now()).toISOString(),
    });
  }

  // ------------------------------------------------------------------ review

  /** Prices the cart, checks the ship-to, remarks, reference and limits; throws OrderError. */
  private async build(
    tx: DealerTx,
    s: SessionData,
    body: { shipToId: string; remarks?: string | undefined; partnerRef?: string | undefined },
  ): Promise<Built> {
    const remarksText = cleanRemarks(body.remarks ?? '');
    if (remarksProblem(remarksText) !== null) throw new OrderError('remarks_too_long');
    const remarks = remarksText === '' ? null : remarksText;
    const partnerRef = cleanPartnerRef(body.partnerRef);
    if (partnerRef !== null && !PARTNER_REF_RE.test(partnerRef))
      throw new OrderError('partner_ref_invalid');
    const st = await tx.query<{
      id: string;
      sap_address: string;
      lines: string[];
      is_default: boolean;
    }>('SELECT id, sap_address, lines, is_default FROM dealer.ship_to WHERE id = $1', [
      body.shipToId,
    ]);
    const ship = st.rows[0];
    if (ship === undefined) throw new OrderError('ship_to_unknown');
    const priced = await pricedCart(tx, s.personId, this.clock.now());
    if (priced.lines.length === 0) throw new OrderError('cart_empty');
    // Ruling 278: an uncategorised product is named by its own code, not the general one.
    if (priced.lines.some((l) => l.view.problem === 'not_orderable'))
      throw new OrderError('not_orderable');
    if (!priced.cart.ready) throw new OrderError('cart_not_ready');
    const total = toPaise(priced.cart.totalInclGst);
    if (total > rupees(this.cfg.orders.maxOrderInr)) throw new OrderError('order_value_limit');
    const day = await tx.query<{ firm: string; mine: string }>(
      `SELECT coalesce(sum(total_incl_gst), 0)::numeric(14, 2)::text AS firm,
              coalesce(sum(total_incl_gst) FILTER (WHERE person_id = $1), 0)::numeric(14, 2)::text AS mine
         FROM dealer.order_request
        WHERE created_at >= ${IST_DAY} AND state NOT IN ('cancelled', 'declined')
          AND push_state <> 'refused'`,
      [s.personId],
    );
    const firmDay = toPaise(day.rows[0]?.firm ?? '0');
    const mineDay = toPaise(day.rows[0]?.mine ?? '0');
    if (firmDay + total > rupees(this.cfg.orders.maxDayInr))
      throw new OrderError('order_day_limit');
    const above = rupees(this.cfg.orders.confirmAboveInr);
    const shipTo = { id: ship.id, name: ship.sap_address, lines: ship.lines };
    return {
      priced,
      shipTo,
      review: {
        lines: priced.cart.lines,
        units: priced.cart.units,
        totalInclGst: fromPaise(total),
        shipTo: { ...shipTo, isDefault: ship.is_default },
        remarks,
        partnerRef,
        payloadHash: payloadHash(priced, ship.id, remarks, partnerRef),
        confirmNeeded: total > above || mineDay + total > above,
      },
    };
  }

  /** Runs `fn`; an OrderError is audited as a refused submit step before it is thrown on. */
  private async refusedAudited<T>(
    s: SessionData,
    req: FastifyRequest,
    action: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof OrderError) {
        if (err.code === 'confirm_wrong')
          await audit(this.infra, s, 'order.confirm_wrong', {}, req);
        await audit(this.infra, s, action, { code: err.code }, req);
      }
      throw err;
    }
  }

  @Post('review')
  @HttpCode(200)
  @RequirePermission('orders.place')
  async review(
    @CurrentSession() s: SessionData,
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
  ): Promise<OrderReviewResponse> {
    requireOrdering(this.cfg);
    const body = OrderReviewBody.safeParse(raw);
    if (!body.success) throw badRequest();
    const built = await this.db.run(s, (tx) => this.build(tx, s, body.data));
    await this.infra.redis.set(reviewKey(s), built.review.payloadHash, 'EX', REVIEW_TTL_S);
    await audit(
      this.infra,
      s,
      'order.review',
      { lines: built.review.lines.length, confirmNeeded: built.review.confirmNeeded },
      req,
    );
    return OrderReviewResponse.parse({
      data: built.review,
      asOf: built.priced.asOf.toISOString(),
    });
  }

  // ------------------------------------------------------------------ confirmation code

  @Post('confirm-code')
  @HttpCode(200)
  @RequirePermission('orders.place')
  async confirmCode(
    @CurrentSession() s: SessionData,
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
  ): Promise<ConfirmCodeResponse> {
    requireOrdering(this.cfg);
    const body = ConfirmCodeBody.safeParse(raw);
    if (!body.success) throw badRequest();
    // The code is only sent for the order the person reviewed last (and not for a guess).
    if ((await this.infra.redis.get(reviewKey(s))) !== body.data.payloadHash)
      throw new OrderError('cart_changed');
    const r = await this.infra.authPool.query<{ outcome: string; expires_at: Date | null }>(
      'SELECT outcome, expires_at FROM auth.request_order_confirm($1, $2, $3, $4)',
      [s.personId, s.deviceId, s.firmId, body.data.payloadHash],
    );
    const out = r.rows[0];
    if (out?.outcome === 'too_soon') throw new OrderError('confirm_too_soon');
    if (out?.outcome === 'limited') throw new OrderError('confirm_limited');
    if (out?.outcome !== 'accepted' || out.expires_at === null) throw notFound();
    const m = await this.infra.authPool.query<{ mobile: string }>(
      'SELECT mobile FROM auth.person WHERE id = $1',
      [s.personId],
    );
    const last4 = (m.rows[0]?.mobile ?? '').slice(-4);
    await audit(this.infra, s, 'order.confirm_code', {}, req);
    return ConfirmCodeResponse.parse({
      data: {
        sentTo: `+91 ••••• •${last4}`,
        expiresAt: out.expires_at.toISOString(),
        resendAfterSeconds: CONFIRM_RESEND_SECONDS,
      },
    });
  }

  // ------------------------------------------------------------------ submit

  private async existing(s: SessionData, tx: DealerTx, hash: string): Promise<string | null> {
    const r = await tx.query<{ id: string }>(
      'SELECT id FROM dealer.order_request WHERE person_id = $1 AND payload_hash = $2',
      [s.personId, hash],
    );
    return r.rows[0]?.id ?? null;
  }

  private async detail(s: SessionData, id: string): Promise<OrderResponse> {
    const d = await this.db.run(s, (tx) => orderDetail(tx, id, this.readOptions()));
    if (d === null) throw notFound();
    return OrderResponse.parse({ data: d, asOf: new Date(this.clock.now()).toISOString() });
  }

  @Post()
  @RequirePermission('orders.place')
  async submit(
    @CurrentSession() s: SessionData,
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<OrderResponse> {
    requireOrdering(this.cfg);
    const body = OrderSubmit.safeParse(raw);
    if (!body.success) throw badRequest();
    const hash = body.data.payloadHash;
    // The same submit again (a retry, a double tap) is the same order.
    const again = await this.db.run(s, (tx) => this.existing(s, tx, hash));
    if (again !== null) {
      void reply.status(200);
      return this.detail(s, again);
    }
    const id = await this.refusedAudited(s, req, 'order.submit_refused', () =>
      this.db.run(s, async (tx) => {
        // One submit at a time per firm (Ruling 271): the day's limits hold under concurrent
        // posts, and a second post of the same order (a double tap, another tab, a retry) waits
        // here and then answers the order the first one stored.
        await tx.query(`SELECT pg_advisory_xact_lock(hashtext('order:' || $1::text))`, [s.firmId]);
        const raced = await this.existing(s, tx, hash);
        if (raced !== null) return { id: raced, fresh: false, confirmed: false };
        // The cart row is held to the end (Ruling 272): a cart change in another tab either is in
        // this build (then the hash differs) or waits and finds the cart gone.
        await tx.query('SELECT 1 FROM dealer.cart WHERE person_id = $1 FOR UPDATE', [s.personId]);
        const b = await this.build(tx, s, body.data);
        if (b.review.payloadHash !== hash) throw new OrderError('cart_changed');
        const n = await tx.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM dealer.order_request
            WHERE person_id = $1 AND created_at >= ${IST_DAY}`,
          [s.personId],
        );
        if ((n.rows[0]?.n ?? 0) >= ORDERS_PER_PERSON_PER_DAY)
          throw new OrderError('order_count_limit');
        // The code is checked last and under the lock (Ruling 271): it is used up only by the
        // post that stores the order, never by one that a limit or a changed cart refuses.
        let confirmed = false;
        if (b.review.confirmNeeded) {
          if (body.data.code === undefined || body.data.code === '')
            throw new OrderError('confirm_required');
          const v = await this.infra.authPool.query<{ outcome: string }>(
            'SELECT outcome FROM auth.verify_order_confirm($1, $2, $3, $4, $5)',
            [s.personId, s.deviceId, s.firmId, hash, body.data.code],
          );
          const outcome = v.rows[0]?.outcome;
          if (outcome === 'wrong') throw new OrderError('confirm_wrong');
          if (outcome !== 'ok') throw new OrderError('confirm_expired');
          confirmed = true;
        }
        const o = await tx.query<{ id: string }>(
          `INSERT INTO dealer.order_request (firm_id, person_id, role, payload_hash, units,
             line_count, total_incl_gst, ship_to_address, ship_to_lines, remarks, partner_ref,
             confirmed_by_code)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
          [
            s.firmId,
            s.personId,
            s.role,
            hash,
            b.review.units,
            b.priced.lines.length,
            b.review.totalInclGst,
            b.shipTo.name,
            b.shipTo.lines,
            b.review.remarks,
            b.review.partnerRef,
            confirmed,
          ],
        );
        const orderId = o.rows[0]?.id ?? '';
        let lineNo = 0;
        for (const l of b.priced.lines) {
          lineNo += 1;
          await tx.query(
            `INSERT INTO dealer.order_line (order_id, firm_id, line_no, item_code, item_name, brand,
               category, units, unit_price_incl_gst, bundle_code, add_ons)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
            [
              orderId,
              s.firmId,
              lineNo,
              l.itemCode,
              l.view.product.name.slice(0, 200),
              l.view.product.brand.slice(0, 200) || 'GroNext',
              l.category,
              l.view.units,
              l.view.unitPriceInclGst,
              l.wireBundle?.code ?? null,
              l.wireBundle === null ? null : JSON.stringify(l.wireBundle.addOns),
            ],
          );
        }
        await tx.query('DELETE FROM dealer.cart WHERE person_id = $1', [s.personId]);
        return { id: orderId, fresh: true, confirmed };
      }),
    );
    if (!id.fresh) {
      void reply.status(200);
      return this.detail(s, id.id);
    }
    await this.infra.redis.del(reviewKey(s));
    await audit(
      this.infra,
      s,
      'order.submit',
      { orderId: id.id, confirmedByCode: id.confirmed },
      req,
    );
    this.log.info({ order: id.id }, 'order request placed');
    void reply.status(201);
    return this.detail(s, id.id);
  }

  // ------------------------------------------------------------------ the firm's orders

  @Get()
  @RequirePermission('orders.view')
  async list(@CurrentSession() s: SessionData): Promise<OrdersResponse> {
    requireOrdering(this.cfg);
    const items = await this.db.run(s, (tx) => listOrders(tx, this.readOptions()));
    return OrdersResponse.parse({
      data: { items },
      asOf: new Date(this.clock.now()).toISOString(),
    });
  }

  @Get(':id')
  @RequirePermission('orders.view')
  async one(@CurrentSession() s: SessionData, @Param('id') id: string): Promise<OrderResponse> {
    requireOrdering(this.cfg);
    if (!Id.safeParse(id).success) throw notFound();
    return this.detail(s, id);
  }

  // ------------------------------------------------------------------ cancel / change

  @Post(':id/requests')
  @RequirePermission('orders.place')
  async request(
    @CurrentSession() s: SessionData,
    @Param('id') id: string,
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
  ): Promise<OrderResponse> {
    requireOrdering(this.cfg);
    if (!Id.safeParse(id).success) throw notFound();
    const body = ChangeRequestBody.safeParse(raw);
    if (!body.success) throw badRequest();
    const text = cleanRemarks(body.data.text ?? '');
    if (body.data.type === 'change' && ([...text].length < 10 || remarksProblem(text) !== null))
      throw new OrderError('request_text');
    if (body.data.type === 'cancel' && remarksProblem(text) !== null)
      throw new OrderError('request_text');
    const changeId = await this.db.run(s, async (tx) => {
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext('order_change:' || $1::text))`, [id]);
      const o = await tx.query<{ state: 'received'; push_state: 'pending'; n: number }>(
        `SELECT o.state, o.push_state,
                (SELECT count(*)::int FROM dealer.order_change c WHERE c.order_id = o.id) AS n
           FROM dealer.order_request o WHERE o.id = $1`,
        [id],
      );
      const row = o.rows[0];
      if (row === undefined) throw notFound();
      if (row.n >= CHANGE_REQUESTS_PER_ORDER) throw new OrderError('request_limit');
      if (!canRequest(row, row.n)) throw new OrderError('request_closed');
      const r = await tx.query<{ id: string }>(
        `INSERT INTO dealer.order_change (order_id, firm_id, person_id, role, type, body)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [id, s.firmId, s.personId, s.role, body.data.type, text === '' ? null : text],
      );
      return r.rows[0]?.id ?? '';
    });
    await audit(
      this.infra,
      s,
      'order.change_request',
      { orderId: id, changeId, type: body.data.type },
      req,
    );
    return this.detail(s, id);
  }
}
