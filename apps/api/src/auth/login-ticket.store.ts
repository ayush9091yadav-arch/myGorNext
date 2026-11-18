import { createHash } from 'node:crypto';
import { LoginClient } from '@mygronext/shared';
import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { Infra } from '../infra.js';
import { UA_FAMILIES } from './request-context.js';

/** What a verified code proves, kept until the login finishes (privacy, firm choice). */
export const LoginTicket = z.strictObject({
  personId: z.uuid(),
  /** The trusted device the code was verified from, or null for a new device. */
  deviceId: z.uuid().nullable(),
  client: LoginClient,
  uaFamily: z.enum(UA_FAMILIES),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable(),
  kind: z.enum(['phone', 'pc']),
  city: z.string().nullable(),
  label: z.string(),
});
export type LoginTicket = z.infer<typeof LoginTicket>;

/** A ticket lives as long as the login-flow cookie (Max-Age 600). */
export const LOGIN_TICKET_TTL_S = 600;

const keyOf = (flowSecret: string) =>
  `login-ticket:${createHash('sha256').update(flowSecret).digest('hex')}`;

/**
 * Redis `login-ticket:<sha256(flowSecret)>`, 600 s. Only the hash of the flow secret is
 * ever a key; the secret itself stays in the cookie or the app's memory.
 */
@Injectable()
export class LoginTicketStore {
  constructor(@Inject(Infra) private readonly infra: Infra) {}

  async put(flowSecret: string, t: LoginTicket): Promise<void> {
    await this.infra.redis.set(
      keyOf(flowSecret),
      JSON.stringify(LoginTicket.parse(t)),
      'EX',
      LOGIN_TICKET_TTL_S,
    );
  }

  /** Reads and deletes in one step: a ticket finishes at most one login. */
  async take(flowSecret: string): Promise<LoginTicket | null> {
    return parse(await this.infra.redis.getdel(keyOf(flowSecret)));
  }

  async peek(flowSecret: string): Promise<LoginTicket | null> {
    return parse(await this.infra.redis.get(keyOf(flowSecret)));
  }
}

function parse(raw: string | null): LoginTicket | null {
  if (raw === null) return null;
  try {
    const r = LoginTicket.safeParse(JSON.parse(raw));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}
