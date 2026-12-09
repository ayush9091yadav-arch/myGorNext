import {
  SchemeCartHintRequest,
  SchemeCartHintResponse,
  SchemeItemsQuery,
  SchemePopupsResponse,
  SchemeResponse,
  SchemesForItemResponse,
  SchemesQuery,
  SchemesResponse,
  istToday,
  parseSchemePopupId,
} from '@mygronext/shared';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import { type Clock, CLOCK } from '../infra.js';
import { DealerDb, type DealerTx } from '../scope/dealer-db.service.js';
import { RateBucket, RequirePermission } from '../scope/permission.decorator.js';
import {
  SCHEMES_STALE_AFTER_MS,
  cartHints,
  listSchemes,
  nextPopup,
  schemeDetail,
  schemePhotoBytes,
  schemeVisible,
  schemesAsOf,
  schemesForItem,
  storedCartLines,
} from './schemes.repo.js';

const notFound = () => new NotFoundException({ code: 'not_found', message: 'Scheme not found' });
const CODE = /^[A-Za-z0-9._-]{1,40}$/;
const ItemCode = z.string().min(1).max(64);
const PhotoQuery = z.strictObject({ size: z.enum(['thumb', 'full']).optional() });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Read {
  /** The schemes' as-of (the last good run), or now before the first one. */
  asOf: Date;
  today: string;
  /** A schemes run within 24 hours; otherwise nothing is shown (as the offers). */
  live: boolean;
}

/**
 * GroNext Schemes (docs/schemes-contract.md; the partner API is in
 * reports/2026-12-04-mygronext-schemes-api.md). Price roles only (`catalogue.price`: the figures
 * are money). A firm sees only the schemes Sales Connect sent it progress for; nothing beyond the
 * feed is ever shown. With no schemes run (SCHEMES_FEED_URL absent) or a run over 24 hours old,
 * lists are empty, a scheme is 404 and there is no pop-up: the module is off.
 *
 *   GET  /v1/schemes?tab=active|ended   the firm's schemes with progress
 *   GET  /v1/schemes/popups             the ONE pending pop-up (or null)
 *   POST /v1/schemes/popups/:id/seen    the pop-up was shown / dismissed (per person)
 *   POST /v1/schemes/cart-hint          banner words with the cart counted (stored cart, or `lines`)
 *   GET  /v1/schemes/for-item/:code     live schemes naming this product (product page chip)
 *   GET  /v1/schemes/photos/:id?size   a scheme photo (webp), only for a scheme the firm has
 *   GET  /v1/schemes/:code?page&pageSize   detail: terms, slabs, ledger, items (paged)
 */
@Controller('schemes')
export class SchemesController {
  constructor(
    @Inject(DealerDb) private readonly db: DealerDb,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Get()
  @RequirePermission('catalogue.price')
  async list(
    @CurrentSession() s: SessionData,
    @Query() raw: Record<string, unknown> | undefined,
  ): Promise<SchemesResponse> {
    const q = SchemesQuery.safeParse({ ...raw });
    if (!q.success)
      throw new BadRequestException({ code: 'bad_query', message: 'Invalid schemes filter' });
    const { r, schemes } = await this.read(s, async (tx, r) => ({
      r,
      schemes: r.live ? await listSchemes(tx, r.today, q.data.tab) : [],
    }));
    return SchemesResponse.parse({ data: { schemes }, asOf: r.asOf.toISOString() });
  }

  @Get('popups')
  @RequirePermission('catalogue.price')
  async popups(@CurrentSession() s: SessionData): Promise<SchemePopupsResponse> {
    const { r, popup } = await this.read(s, async (tx, r) => ({
      r,
      popup: r.live ? await nextPopup(tx, s.personId, r.today) : null,
    }));
    return SchemePopupsResponse.parse({ data: { popup }, asOf: r.asOf.toISOString() });
  }

  @Post('popups/:id/seen')
  @HttpCode(204)
  @RequirePermission('catalogue.price')
  async seen(@CurrentSession() s: SessionData, @Param('id') id: string): Promise<void> {
    const p = parseSchemePopupId(id);
    if (p === null) throw notFound();
    const today = istToday(new Date(this.clock.now()));
    await this.db.run(s, async (tx) => {
      // Only a scheme this firm has (its progress is visible under RLS) and a kind its pop-ups
      // could have had (review 09-12 L10), else 404.
      if (!(await schemeVisible(tx, p.code, today, p.seenKind))) throw notFound();
      await tx.query(
        `INSERT INTO dealer.scheme_seen (firm_id, person_id, scheme_code, kind)
         VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
        [s.firmId, s.personId, p.code, p.seenKind],
      );
    });
  }

  @Post('cart-hint')
  @HttpCode(200)
  @RequirePermission('catalogue.price')
  async cartHint(
    @CurrentSession() s: SessionData,
    @Body() raw: unknown,
  ): Promise<SchemeCartHintResponse> {
    const b = SchemeCartHintRequest.safeParse(raw ?? {});
    if (!b.success)
      throw new BadRequestException({ code: 'bad_body', message: 'Invalid cart hint request' });
    const { r, hints } = await this.read(s, async (tx, r) => ({
      r,
      hints: r.live
        ? await cartHints(tx, b.data.lines ?? (await storedCartLines(tx, s.personId)), r.today)
        : [],
    }));
    return SchemeCartHintResponse.parse({ data: { hints }, asOf: r.asOf.toISOString() });
  }

  @Get('for-item/:code')
  @RequirePermission('catalogue.price')
  async forItem(
    @CurrentSession() s: SessionData,
    @Param('code') code: string,
  ): Promise<SchemesForItemResponse> {
    if (!ItemCode.safeParse(code).success) throw notFound();
    // The product page knows the product's id, not its code: a uuid is read as the product id.
    const { r, schemes } = await this.read(s, async (tx, r) => {
      let item = code;
      if (UUID.test(code)) {
        const row = await tx.query<{ code: string }>(
          `SELECT code FROM catalogue.item WHERE id = $1::uuid`,
          [code],
        );
        item = row.rows[0]?.code ?? '';
      }
      return { r, schemes: r.live && item !== '' ? await schemesForItem(tx, item, r.today) : [] };
    });
    return SchemesForItemResponse.parse({ data: { schemes }, asOf: r.asOf.toISOString() });
  }

  /**
   * A scheme photo (the sync's WebP copy, never a Sales Connect link): signed-in price roles only,
   * and only for a scheme this firm has (RLS on its progress), else 404. The id changes when the
   * picture does, so a private year-long cache is safe; nothing per firm is in the bytes.
   */
  @Get('photos/:id')
  @RequirePermission('catalogue.price')
  @RateBucket('photos')
  async photo(
    @CurrentSession() s: SessionData,
    @Param('id') id: string,
    @Query() raw: Record<string, unknown> | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Buffer> {
    const q = PhotoQuery.safeParse({ ...raw });
    if (!q.success)
      throw new BadRequestException({ code: 'bad_query', message: 'Invalid photo size' });
    if (!UUID.test(id)) throw notFound();
    const bytes = await this.read(s, async (tx, r) =>
      r.live ? schemePhotoBytes(tx, id, q.data.size ?? 'thumb', r.today) : null,
    );
    if (bytes === null) throw notFound();
    void reply
      .header('content-type', 'image/webp')
      .header('cache-control', 'private, max-age=31536000, immutable')
      .header('x-content-type-options', 'nosniff');
    return bytes;
  }

  @Get(':code')
  @RequirePermission('catalogue.price')
  async one(
    @CurrentSession() s: SessionData,
    @Param('code') code: string,
    @Query() raw: Record<string, unknown> | undefined,
  ): Promise<SchemeResponse> {
    if (!CODE.test(code)) throw notFound();
    const q = SchemeItemsQuery.safeParse({ ...raw });
    if (!q.success) throw new BadRequestException({ code: 'bad_query', message: 'Invalid paging' });
    const { r, detail } = await this.read(s, async (tx, r) => ({
      r,
      detail: r.live ? await schemeDetail(tx, code, r.today, q.data) : null,
    }));
    if (detail === null) throw notFound();
    return SchemeResponse.parse({ data: detail, asOf: r.asOf.toISOString() });
  }

  /** One snapshot read (the pop-up reads too, so a sync cannot mix two runs in one answer). */
  private read<T>(s: SessionData, fn: (tx: DealerTx, r: Read) => Promise<T>): Promise<T> {
    return this.db.run(
      s,
      async (tx) => {
        const at = await schemesAsOf(tx);
        const now = this.clock.now();
        return fn(tx, {
          asOf: at ?? new Date(now),
          today: istToday(new Date(now)),
          live: at !== null && now - at.getTime() <= SCHEMES_STALE_AFTER_MS,
        });
      },
      { snapshot: true },
    );
  }
}
