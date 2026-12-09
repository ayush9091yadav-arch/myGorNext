import { connect as tlsConnect, type ConnectionOptions, type TLSSocket } from 'node:tls';
import type pg from 'pg';
import type { Logger } from 'pino';

/**
 * Review 09-12 (web/infra M3): the public certificate of my.gronext.in renews by itself (Let's
 * Encrypt through Traefik), and nothing told anyone when that stopped working. Once a day the
 * worker opens a TLS connection to the site, reads the certificate's last day and raises
 *
 * - `cert_expiring` (severity 2) when fewer than CERT_ALERT_DAYS days are left (`days`, and
 *   `kind: public`), and
 * - `cert_check_failed` (severity 2) when the certificate cannot be read at all,
 *
 * each at most once a day. The certificate is read, never trusted or checked otherwise (an
 * expired or wrong certificate must still be read). The host name never leaves in the alert.
 */
export const CERT_ALERT_DAYS = 21;
const TIMEOUT_MS = 10_000;
const DAY_MS = 86_400_000;

export interface CertWatchTarget {
  /** The name on the certificate (SNI), e.g. my.gronext.in. */
  host: string;
  port: number;
  /** Where to connect, when not the name itself (the host's LAN address: no hairpin needed). */
  address?: string;
}

export type TlsConnect = (opts: ConnectionOptions, done: () => void) => TLSSocket;

/** The certificate's last moment (its `valid_to`), read from the server. */
export function certNotAfter(
  t: CertWatchTarget,
  connect: TlsConnect = tlsConnect,
  timeoutMs = TIMEOUT_MS,
): Promise<Date> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err: Error | null, at?: Date) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (err !== null) reject(err);
      else resolve(at as Date);
    };
    const socket = connect(
      {
        host: t.address ?? t.host,
        port: t.port,
        servername: t.host,
        // read whatever is served, even an expired or wrong certificate: that is the point
        rejectUnauthorized: false,
      },
      () => {
        const cert = socket.getPeerCertificate();
        const at = cert?.valid_to ? new Date(cert.valid_to) : null;
        if (at === null || Number.isNaN(at.getTime())) finish(new Error('no certificate'));
        else finish(null, at);
      },
    );
    const timer = setTimeout(() => finish(new Error('timeout')), timeoutMs);
    socket.once('error', (err) => finish(err));
  });
}

export interface CertWatchDeps {
  /** portal_sync */
  pool: pg.Pool;
  log: Logger;
  target: CertWatchTarget;
  now?: () => Date;
  read?: (t: CertWatchTarget) => Promise<Date>;
}

export class CertWatch {
  constructor(private readonly deps: CertWatchDeps) {}

  /** Days left (rounded down; 0 once expired), or null when the certificate could not be read. */
  async runOnce(): Promise<number | null> {
    const now = (this.deps.now ?? (() => new Date()))();
    let notAfter: Date;
    try {
      notAfter = await (this.deps.read ?? ((t) => certNotAfter(t)))(this.deps.target);
    } catch (err) {
      this.deps.log.error(
        { job: 'cert_watch', reason: err instanceof Error ? err.message.slice(0, 80) : 'unknown' },
        'certificate could not be read',
      );
      await this.alert(now, 'cert_check_failed', {});
      return null;
    }
    const days = Math.max(0, Math.floor((notAfter.getTime() - now.getTime()) / DAY_MS));
    this.deps.log.info({ job: 'cert_watch', days }, 'certificate days left');
    if (days < CERT_ALERT_DAYS) {
      this.deps.log.error({ job: 'cert_watch', days }, 'certificate expires soon');
      await this.alert(now, 'cert_expiring', { days });
    }
    return days;
  }

  private async alert(now: Date, code: string, extra: Record<string, number>): Promise<void> {
    await this.deps.pool.query(
      `INSERT INTO audit.alert (at, severity, code, detail)
       SELECT $1, 2, $2::text, $3::jsonb
        WHERE NOT EXISTS (
          SELECT 1 FROM audit.alert
           WHERE code = $2::text AND at > $1::timestamptz - interval '20 hours')`,
      [now, code, JSON.stringify({ kind: 'public', ...extra })],
    );
  }
}
