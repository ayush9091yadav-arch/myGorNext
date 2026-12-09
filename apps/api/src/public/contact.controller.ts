import { Controller, Get, Inject, Req, Res } from '@nestjs/common';
import { PublicContact } from '@mygronext/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppConfig } from '../config.js';
import { CONFIG, Infra } from '../infra.js';
import { Public } from '../scope/permission.decorator.js';
import { publicIpLimit } from './public-ip-limit.js';

/**
 * GET /v1/public/contact: GroNext's one contact number (owner 03-12-2026), set in Sales Connect and
 * stored by the sync worker's contact feed job (catalogue.contact_settings). Public and pre-login (the sign-in help button
 * needs it): one company number, no partner data, no session, no cookies. `{ phone: null }` while
 * none is known; the web and the app then show no call button. Cacheable for 5 minutes.
 */
@Public()
@Controller('public')
export class ContactController {
  constructor(
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  @Get('contact')
  async contact(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<PublicContact> {
    await publicIpLimit(this.infra, this.cfg, req);
    // The last good feed answer (Ruling 525's worker job writes it every 5 minutes); no row, no number.
    const r = await this.infra.apiPool.query<{ contact_phone: string | null }>(
      'SELECT contact_phone FROM catalogue.contact_settings WHERE id',
    );
    void reply.header('cache-control', 'public, max-age=300');
    const parsed = PublicContact.safeParse({ phone: r.rows[0]?.contact_phone ?? null });
    return parsed.success ? parsed.data : { phone: null };
  }
}
