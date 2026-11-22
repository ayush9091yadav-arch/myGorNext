import { createHmac, timingSafeEqual } from 'node:crypto';
import { waKeyword } from '@mygronext/shared';
import {
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Logger } from 'pino';
import type { AppConfig } from '../config.js';
import { CONFIG, Infra, LOGGER } from '../infra.js';
import { Public } from '../scope/permission.decorator.js';

/** The webhook path, exempt from the CSRF header by its matched route (security.hooks.ts). */
export const WHATSAPP_WEBHOOK_ROUTE = '/v1/public/whatsapp';

interface WebhookMessage {
  from?: unknown;
  /** Unix seconds, as a string: when the person sent the message. */
  timestamp?: unknown;
  type?: unknown;
  text?: { body?: unknown };
  button?: { text?: unknown };
  interactive?: { button_reply?: { title?: unknown } };
}

/**
 * Keywords applied from one request, at most (Ruling 200). Meta batches a few events; a signed
 * body is still never allowed to turn into an unbounded run of database calls. The rest of an
 * oversized batch is dropped: the person's next STOP counts as usual.
 */
export const WEBHOOK_MAX_KEYWORDS = 50;

/** The words of one incoming message: a text, a quick-reply button or an interactive reply. */
function wordsOf(m: WebhookMessage): string | null {
  const t = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title;
  return typeof t === 'string' && t.length <= 64 ? t : null;
}

/** The message's own time; null when Meta's `timestamp` is missing or not a Unix time. */
function sentAt(m: WebhookMessage): Date | null {
  const t = typeof m.timestamp === 'number' ? String(m.timestamp) : m.timestamp;
  return typeof t === 'string' && /^\d{9,11}$/.test(t) ? new Date(Number(t) * 1000) : null;
}

/**
 * The Meta webhook for the NOTIFICATION number (Ruling 193): STOP, UNSUBSCRIBE or "Stop
 * promotions" stops message alerts to that WhatsApp number, START resumes them. 404 unless the
 * webhook settings are set (never in the read-only pilot). The POST is checked with
 * X-Hub-Signature-256 over the exact body bytes; only events for the notification number count;
 * every other message is ignored and nothing of it is kept or logged. A signed POST is always
 * answered 200 so Meta does not retry.
 *
 * Ruling 199: Meta delivers an event again, late and in any order, and a signed body can be
 * replayed; so each keyword goes in with the message's own time and counts only when it is newer
 * than the last one applied for that number (and not over 8 days old). A late START never undoes
 * a STOP.
 */
@Public()
@Controller('public/whatsapp')
export class WhatsAppWebhookController {
  constructor(
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  private hook(): NonNullable<AppConfig['whatsappWebhook']> {
    const h = this.cfg.whatsappWebhook;
    if (h === undefined) throw new NotFoundException({ code: 'not_found', message: 'Not found' });
    return h;
  }

  /** Meta's subscription check: echo hub.challenge when the verify token matches. */
  @Get()
  verify(
    @Query() q: Record<string, unknown>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): string {
    const h = this.hook();
    const token = q['hub.verify_token'];
    const challenge = q['hub.challenge'];
    if (
      q['hub.mode'] !== 'subscribe' ||
      typeof token !== 'string' ||
      !sameText(token, h.verifyToken) ||
      typeof challenge !== 'string' ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(challenge)
    )
      throw new NotFoundException({ code: 'not_found', message: 'Not found' });
    void reply.header('content-type', 'text/plain; charset=utf-8');
    return challenge;
  }

  @Post()
  @HttpCode(200)
  async receive(@Req() req: FastifyRequest & { rawBody?: Buffer }): Promise<{ ok: true }> {
    const h = this.hook();
    const raw = req.rawBody;
    const sig = req.headers['x-hub-signature-256'];
    const want = raw && 'sha256=' + createHmac('sha256', h.appSecret).update(raw).digest('hex');
    if (want === undefined || typeof sig !== 'string' || !sameText(sig, want)) {
      this.log.warn({ event: 'whatsapp_webhook_bad_signature' }, 'webhook signature refused');
      throw new NotFoundException({ code: 'not_found', message: 'Not found' });
    }
    let stops = 0;
    let starts = 0;
    let calls = 0;
    scan: for (const entry of asArray((req.body as { entry?: unknown } | null)?.entry)) {
      for (const change of asArray((entry as { changes?: unknown }).changes)) {
        const value = (change as { value?: Record<string, unknown> }).value;
        const meta = value?.['metadata'] as { phone_number_id?: unknown } | undefined;
        if (meta?.phone_number_id !== h.phoneNumberId) continue;
        for (const m of asArray(value?.['messages']) as WebhookMessage[]) {
          const words = wordsOf(m);
          const k = words === null ? null : waKeyword(words);
          const at = sentAt(m);
          if (k === null || at === null) continue;
          if (typeof m.from !== 'string' || !/^\d{8,15}$/.test(m.from)) continue;
          if (++calls > WEBHOOK_MAX_KEYWORDS) {
            this.log.warn({ event: 'whatsapp_webhook_capped' }, 'webhook batch cut short');
            break scan;
          }
          const r = await this.infra.authPool.query<{ applied: boolean }>(
            'SELECT core.record_wa_keyword($1, $2, $3) AS applied',
            [`+${m.from}`, k === 'stop', at],
          );
          if (r.rows[0]?.applied !== true) continue;
          if (k === 'stop') stops++;
          else starts++;
        }
      }
    }
    if (stops + starts > 0)
      this.log.info({ event: 'whatsapp_keywords', stops, starts }, 'message alert keywords');
    return { ok: true };
  }
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? (v as unknown[]).slice(0, 100) : [];
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
