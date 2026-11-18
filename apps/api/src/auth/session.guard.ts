import { can, type Permission, SESSION_COOKIE } from '@mygronext/shared';
import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { PERMISSION_KEY, PUBLIC_KEY } from '../scope/permission.decorator.js';
import { PersonVersionCache } from './person-version.cache.js';
import { type SessionData, SessionStore } from './session.store.js';

declare module 'fastify' {
  interface FastifyRequest {
    session?: SessionData;
  }
}

const unauthenticated = () =>
  new UnauthorizedException({ code: 'unauthenticated', message: 'Authentication required' });

/**
 * Global guard: session → revocation check → permission. Deny by default: a non-public
 * route must declare @RequirePermission.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(SessionStore) private readonly sessions: SessionStore,
    @Inject(PersonVersionCache) private readonly access: PersonVersionCache,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;

    const req = ctx.switchToHttp().getRequest<FastifyRequest>();
    const sid = req.cookies[SESSION_COOKIE];
    if (sid === undefined || !SessionStore.isWellFormed(sid)) throw unauthenticated();
    const s = await this.sessions.get(sid);
    if (s === null) throw unauthenticated();

    const verdict = await this.access.verdict(s.personId, s.firmId, s.personVersion, s.role);
    if (verdict !== 'ok') {
      if (verdict === 'revoke_person') await this.sessions.destroyAllForPerson(s.personId);
      await this.sessions.destroy(sid);
      throw unauthenticated();
    }

    const p = this.reflector.getAllAndOverride<Permission | undefined>(PERMISSION_KEY, targets);
    if (p === undefined || !can(s.role, p))
      throw new ForbiddenException({ code: 'forbidden', message: 'Forbidden' });
    req.session = s;
    return true;
  }
}

/** The guarded request's session; only valid on routes behind SessionGuard. */
export const CurrentSession = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  const s = ctx.switchToHttp().getRequest<FastifyRequest>().session;
  if (s === undefined) throw unauthenticated();
  return s;
});
