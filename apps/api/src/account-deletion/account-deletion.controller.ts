import {
  AccountDeletionCreate,
  type AccountDeletionCodeResponse,
  type AccountDeletionCreated,
  type AccountDeletionState,
} from '@mygronext/shared';
import { Body, Controller, Get, HttpCode, HttpException, Inject, Post, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { clientIp } from '../auth/request-context.js';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import type { AppConfig } from '../config.js';
import { CLOCK, CONFIG, type Clock } from '../infra.js';
import { RequirePermission } from '../scope/permission.decorator.js';
import { AccountDeletionService } from './account-deletion.service.js';

/**
 * "Delete my account" (Rulings 501-510): any signed-in person, whatever the role, asks for their
 * own login to be deleted. The routes always act on the session's person: there is no id in a URL
 * or a body to point at anyone else.
 */
@Controller('me/account-deletion')
export class AccountDeletionController {
  constructor(
    @Inject(AccountDeletionService) private readonly svc: AccountDeletionService,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Get()
  @RequirePermission('self.manage')
  async state(@CurrentSession() s: SessionData): Promise<AccountDeletionState> {
    return {
      data: await this.svc.state(s.personId),
      asOf: new Date(this.clock.now()).toISOString(),
    };
  }

  /** Sends a fresh code to the person's own mobile. */
  @Post('code')
  @RequirePermission('self.manage')
  @HttpCode(202)
  code(
    @CurrentSession() s: SessionData,
    @Req() req: FastifyRequest,
  ): Promise<AccountDeletionCodeResponse> {
    return this.svc.sendCode(s.personId, clientIp(req, this.cfg.trustProxyHeader));
  }

  @Post()
  @RequirePermission('self.manage')
  @HttpCode(201)
  async create(
    @CurrentSession() s: SessionData,
    @Body() raw: unknown,
  ): Promise<AccountDeletionCreated> {
    const body = AccountDeletionCreate.safeParse(raw);
    if (!body.success)
      throw new HttpException({ code: 'bad_request', message: 'Invalid request' }, 400);
    return { data: await this.svc.create(s, body.data.code, body.data.note) };
  }

  @Post('cancel')
  @RequirePermission('self.manage')
  @HttpCode(200)
  async cancel(@CurrentSession() s: SessionData): Promise<AccountDeletionCreated> {
    return { data: await this.svc.cancel(s.personId) };
  }

  /** The partner opened a rejection. */
  @Post('seen')
  @RequirePermission('self.manage')
  @HttpCode(204)
  async seen(@CurrentSession() s: SessionData): Promise<void> {
    await this.svc.seen(s.personId);
  }
}
