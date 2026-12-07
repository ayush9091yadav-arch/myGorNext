import { createHash } from 'node:crypto';
import { AttestPlatform, LoginClient } from '@mygronext/shared';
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
  /**
   * auth.person.version at verify (security I1, final review): complete and finish refuse the
   * ticket when it has changed, so a number change or block in between ends this login.
   */
  version: z.number().int(),
  /** Ruling 525: the store reviewer's sign-in (the gate was open at verify). */
  review: z.literal(true).optional(),
  /** Ruling 533: the code request passed the device check of this platform (enforce mode). */
  attest: AttestPlatform.optional(),
});
export type LoginTicket = z.infer<typeof LoginTicket>;

/** A ticket lives as long as the login-flow cookie (Max-Age 600). */
export const LOGIN_TICKET_TTL_S = 600;

const hashHex = (flowSecret: string) => createHash('sha256').update(flowSecret).digest('hex');
const keyOf = (flowSecret: string) => `login-ticket:${hashHex(flowSecret)}`;
const flowKeyOf = (flowSecret: string) => `login-flow:${hashHex(flowSecret)}`;

/**
 * Redis `login-ticket:<sha256(flowSecret)>`, 600 s. Only the hash of the flow secret is
 * ever a key; the secret itself stays in the cookie or the app's memory.
 */
@Injectable()
export class LoginTicketStore {
  constructor(@Inject(Infra) private readonly infra: Infra) {}

  /**
   * Ruling 47: which client type (web/app) asked for this flow. Verify and complete refuse the
   * secret when it arrives through the other transport.
   */
  async recordFlow(
    flowSecret: string,
    client: LoginClient,
    attest: AttestPlatform | null = null,
  ): Promise<void> {
    // Ruling 533: `app+ios` / `app+android` when the request passed the device check.
    const value = attest === null ? client : `${client}+${attest}`;
    await this.infra.redis.set(flowKeyOf(flowSecret), value, 'EX', LOGIN_TICKET_TTL_S);
  }

  /** The client type that asked for this flow, and the device check it passed (if any). */
  async flow(
    flowSecret: string,
  ): Promise<{ client: LoginClient; attest: AttestPlatform | null } | null> {
    const [c, a] = ((await this.infra.redis.get(flowKeyOf(flowSecret))) ?? '').split('+');
    const client = LoginClient.safeParse(c);
    if (!client.success) return null;
    const attest = AttestPlatform.safeParse(a);
    return { client: client.data, attest: attest.success ? attest.data : null };
  }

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
