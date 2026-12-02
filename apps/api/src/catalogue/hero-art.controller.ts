import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { HERO_ART_WIDTHS, type HeroArtWidth } from '@mygronext/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import { DealerDb } from '../scope/dealer-db.service.js';
import { RateBucket, RequirePermission } from '../scope/permission.decorator.js';
import { heroArtBytes } from './hero.repo.js';

const HeroArtQuery = z.strictObject({
  w: z.enum(HERO_ART_WIDTHS.map(String) as ['320', '640', '1040']).optional(),
  /** The version in the address (a cache key only; the bytes are always the current ones). */
  v: z
    .string()
    .regex(/^[0-9a-f]{1,64}$/)
    .optional(),
});

const notFound = () => new NotFoundException({ code: 'not_found', message: 'Picture not found' });

/**
 * Ruling 433 (review point 75): the Home slider's pictures (content.hero_art), to signed-in users,
 * as the catalogue photos are: our own WebP bytes with a clear background, never a hot-linked
 * maker's URL. Only an approved row is served. The address carries the picture's version, so a
 * day-long private cache is safe; the ETag is the version and the width, and a matching
 * If-None-Match answers 304. Nothing per firm is in the bytes or the headers.
 */
@Controller('catalogue/hero-art')
export class HeroArtController {
  constructor(@Inject(DealerDb) private readonly db: DealerDb) {}

  @Get(':code')
  @RequirePermission('catalogue.view')
  @RateBucket('photos')
  async art(
    @CurrentSession() s: SessionData,
    @Param('code') code: string,
    @Query() raw: Record<string, unknown> | undefined,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Buffer | undefined> {
    const q = HeroArtQuery.safeParse({ ...raw });
    if (!q.success)
      throw new BadRequestException({ code: 'bad_query', message: 'Invalid picture size' });
    if (!/^[A-Za-z0-9._-]{1,40}$/.test(code)) throw notFound();
    const width = Number(q.data.w ?? '640') as HeroArtWidth;
    const got = await this.db.run(s, (tx) => heroArtBytes(tx, code, width), { snapshot: true });
    if (got === null) throw notFound();
    const etag = `"${got.sha256.slice(0, 32)}-${width}"`;
    void reply
      .header('etag', etag)
      .header('cache-control', 'private, max-age=86400')
      .header('x-content-type-options', 'nosniff');
    const asked = req.headers['if-none-match'];
    if (
      typeof asked === 'string' &&
      asked.split(',').some((t) => t.trim().replace(/^W\//, '') === etag)
    ) {
      void reply.code(304);
      return undefined;
    }
    void reply.header('content-type', 'image/webp');
    return got.bytes;
  }
}
