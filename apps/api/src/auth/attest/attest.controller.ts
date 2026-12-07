import {
  APP_VERSION_HEADER,
  AttestChallengeBody,
  type AttestChallengeResponse,
} from '@mygronext/shared';
import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { AppConfig } from '../../config.js';
import { CONFIG } from '../../infra.js';
import { Public } from '../../scope/permission.decorator.js';
import { loginError } from '../login.service.js';
import { clientIp } from '../request-context.js';
import { AttestRateLimited, AttestService } from './attest.service.js';

/**
 * Ruling 533: `POST /v1/auth/attest/challenge`, public, for the app before it asks for a code.
 * Answers the attestation mode for this app (so the switch needs no app update) and, unless it
 * is off, a single-use challenge. Redis down: 503 `attest_unavailable`; the app uses Turnstile.
 */
@Controller('auth/attest')
export class AttestController {
  constructor(
    @Inject(AttestService) private readonly attest: AttestService,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  @Post('challenge')
  @Public()
  @HttpCode(200)
  async challenge(
    @Req() req: FastifyRequest,
    @Body() raw: unknown,
  ): Promise<AttestChallengeResponse> {
    const body = AttestChallengeBody.safeParse(raw);
    if (!body.success)
      throw new BadRequestException({ code: 'bad_request', message: 'Invalid request' });
    const ip = clientIp(req, this.cfg.trustProxyHeader, this.cfg.trustedPeer);
    try {
      return await this.attest.challenge(body.data.platform, req.headers[APP_VERSION_HEADER], ip);
    } catch (err) {
      if (err instanceof AttestRateLimited)
        throw loginError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limited', 'Too many requests', {
          retryAfterSeconds: err.retryAfterSeconds,
        });
      throw loginError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'attest_unavailable',
        'The device check is not available; use the security check',
      );
    }
  }
}
