import { Controller, Get, Inject, Req, Res } from '@nestjs/common';
import { type LoginSlide, LoginSlides, MAX_LOGIN_SLIDES, slideProblem } from '@mygronext/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Logger } from 'pino';
import type { AppConfig } from '../config.js';
import { CONFIG, Infra, LOGGER } from '../infra.js';
import { Public } from '../scope/permission.decorator.js';
import { publicIpLimit } from './public-ip-limit.js';

/**
 * GET /v1/public/login-slides (Ruling 46, Task 12c): the login hero pictures GroNext sets with
 * the admin CLI. Public and pre-login: GroNext's own pictures and alt text, no partner data,
 * no session, no cookies. Cacheable for 5 minutes. Rate limits: the edge's per-IP limits, and
 * the API's own per-address cap on the public routes (review 09-12 L12).
 *
 * Every row is checked again against the shared rules (CDN origin, file type, the pilot's
 * alt-text rule), because both are configuration: a row that fails is left out and logged.
 * No rows (or none valid) answers `{ slides: [] }`, and the web and app keep the bundled set.
 */
@Public()
@Controller('public')
export class SlidesController {
  constructor(
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  @Get('login-slides')
  async loginSlides(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<LoginSlides> {
    await publicIpLimit(this.infra, this.cfg, req);
    const r = await this.infra.apiPool.query<{
      sort_order: number;
      image_url: string;
      alt: string;
    }>(
      `SELECT sort_order, image_url, alt FROM content.login_slide
        WHERE active ORDER BY sort_order LIMIT $1`,
      [MAX_LOGIN_SLIDES],
    );
    const slides: LoginSlide[] = [];
    for (const row of r.rows) {
      const s = { image: row.image_url, alt: row.alt, order: row.sort_order };
      const problem = slideProblem(s, this.cfg.slides);
      if (problem === null) slides.push(s);
      else this.log.warn({ order: s.order, problem }, 'login slide left out');
    }
    void reply.header('cache-control', 'public, max-age=300');
    return LoginSlides.parse({ slides });
  }
}
