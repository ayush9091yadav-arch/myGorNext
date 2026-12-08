import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND_ART, BRAND_LOGOS, brandArtProblem, kitByKey } from '@mygronext/shared';
import { Controller, Get, Inject, NotFoundException, Param, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { Logger } from 'pino';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import type { AppConfig } from '../config.js';
import { CONFIG, LOGGER } from '../infra.js';
import { DealerDb } from '../scope/dealer-db.service.js';
import { BrandView } from '../scope/brand-view.js';
import { RateBucket, RequirePermission } from '../scope/permission.decorator.js';
import { brandArtOverride } from './brand-store.repo.js';

/** apps/api/brand-art: two levels up from src/catalogue (tests) and dist/catalogue (build). */
const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'brand-art');

const TYPES = {
  svg: 'image/svg+xml',
  png: 'image/png',
  webp: 'image/webp',
  jpg: 'image/jpeg',
} as const;
type Ext = keyof typeof TYPES;

/** Every file the route serves: the logos and the art the registry names, nothing else. */
type FileInfo = { ext: Ext; logo: string | null };
const FILES: ReadonlyMap<string, FileInfo> = new Map<string, FileInfo>([
  ...BRAND_LOGOS.flatMap((k) =>
    (['svg', 'png'] as const).map((ext): [string, FileInfo] => [
      `logo-${k}.${ext}`,
      { ext, logo: k },
    ]),
  ),
  ...BRAND_ART.flatMap((a) =>
    (['1600', '800'] as const).flatMap((w) =>
      (['webp', 'jpg'] as const).map((ext): [string, FileInfo] => [
        `${a.stem}-${w}.${ext}`,
        { ext, logo: null },
      ]),
    ),
  ),
]);

const notFound = () => new NotFoundException({ code: 'not_found', message: 'Picture not found' });

/**
 * Ruling 423: the brands' official logos and art, re-hosted with the API (never hot-linked),
 * to signed-in users, as the catalogue photos are. Only the files the shared registry names are
 * served (no path is ever read from the request). A kit's logo that GroNext overrode
 * (content.brand_art, brand-art:set) redirects to its CDN picture. Nothing per firm is in the
 * bytes or the headers.
 */
@Controller('catalogue/brand-art')
export class BrandArtController {
  private readonly cache = new Map<string, Buffer>();

  constructor(
    @Inject(DealerDb) private readonly db: DealerDb,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  @Get(':file')
  @RequirePermission('catalogue.view')
  @RateBucket('photos')
  @BrandView()
  async file(
    @CurrentSession() s: SessionData,
    @Param('file') file: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Buffer | undefined> {
    const f = FILES.get(file);
    if (f === undefined) throw notFound();
    if (f.logo !== null && kitByKey(f.logo) !== null) {
      const kit = f.logo;
      const row = await this.db.run(s, (tx) => brandArtOverride(tx, kit), { snapshot: true });
      if (row?.logo_url) {
        const problem = brandArtProblem(
          { kit, logoUrl: row.logo_url, slides: [] },
          this.cfg.slides,
        );
        if (problem === null) {
          void reply.header('cache-control', 'private, max-age=300').redirect(row.logo_url, 302);
          return undefined;
        }
        this.log.warn({ kit, problem }, 'brand logo override left out');
      }
    }
    let bytes = this.cache.get(file);
    if (bytes === undefined) {
      try {
        bytes = await readFile(join(DIR, file));
      } catch {
        this.log.error({ file }, 'brand art file missing');
        throw notFound();
      }
      this.cache.set(file, bytes);
    }
    void reply
      .header('content-type', TYPES[f.ext])
      .header('cache-control', 'private, max-age=86400')
      .header('x-content-type-options', 'nosniff');
    // an SVG opened on its own runs nothing and loads nothing
    if (f.ext === 'svg')
      void reply.header(
        'content-security-policy',
        "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      );
    return bytes;
  }
}
