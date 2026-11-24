import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Query,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import { DealerDb } from '../scope/dealer-db.service.js';
import { RateBucket, RequirePermission } from '../scope/permission.decorator.js';
import { photoBytes } from './catalogue.repo.js';

const PhotoQuery = z.strictObject({
  size: z.enum(['thumb', 'full']).optional(),
  // Ruling 433 (point 78): the card picture trimmed to the product's own edges
  fit: z.literal('trim').optional(),
});

const notFound = () => new NotFoundException({ code: 'not_found', message: 'Photo not found' });

/**
 * Catalogue photos (decision 110): the sync's re-encoded WebP bytes, to signed-in users only,
 * never a hot-linked Sales Connect URL. A photo's id changes when its bytes change, so a
 * day-long private cache is safe; nothing per firm is in the bytes or the headers.
 */
@Controller('catalogue/photos')
export class PhotosController {
  constructor(@Inject(DealerDb) private readonly db: DealerDb) {}

  @Get(':id')
  @RequirePermission('catalogue.view')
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
    if (!z.uuid().safeParse(id).success) throw notFound();
    const bytes = await this.db.run(
      s,
      (tx) => photoBytes(tx, id, q.data.size ?? 'thumb', q.data.fit === 'trim'),
      {
        snapshot: true,
      },
    );
    if (bytes === null) throw notFound();
    void reply
      .header('content-type', 'image/webp')
      .header('cache-control', 'private, max-age=86400')
      .header('x-content-type-options', 'nosniff');
    return bytes;
  }
}
