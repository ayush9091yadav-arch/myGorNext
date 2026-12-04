import { X509Certificate } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { createSecureContext } from 'node:tls';

/**
 * Optional TLS for the provisioning receiver (PROVISIONING_TLS_CERT_FILE + PROVISIONING_TLS_KEY_FILE,
 * both or neither). Sales Connect posts only over https, so on the office LAN the receiver presents
 * the host certificate of the private CA (the one Postgres uses: SAN IP of the host). Unset: plain
 * http as before. Messages carry key names and reasons only, never file contents.
 */
export interface ProvisioningTls {
  cert: Buffer;
  key: Buffer;
}

export const TLS_MIN_VERSION = 'TLSv1.2';

type Problem = [key: 'PROVISIONING_TLS_CERT_FILE' | 'PROVISIONING_TLS_KEY_FILE', message: string];

function readFile(
  key: Problem[0],
  path: string,
  privateKey: boolean,
  production: boolean,
): Buffer | Problem {
  if (!isAbsolute(path)) return [key, `${key} must be an absolute path`];
  try {
    const real = realpathSync(path);
    const st = statSync(real);
    if (!st.isFile()) return [key, `${key}: the file cannot be read`];
    if (privateKey && production && (st.mode & 0o077) !== 0)
      return [key, `${key}: the file is readable by group or others (chmod 400 or 600)`];
    return readFileSync(real);
  } catch {
    return [key, `${key}: the file cannot be read`];
  }
}

/**
 * The problems check-config and start-up refuse with: one of the two set, a file that cannot be
 * read, a key readable by group or others in production, a file that is not a PEM certificate, or a
 * key that does not belong to the certificate. Empty: fine (or TLS off).
 */
export function provisioningTlsProblems(
  certFile: string | undefined,
  keyFile: string | undefined,
  production: boolean,
): Problem[] {
  if (certFile === undefined && keyFile === undefined) return [];
  if (certFile === undefined)
    return [
      [
        'PROVISIONING_TLS_CERT_FILE',
        'PROVISIONING_TLS_CERT_FILE is required when PROVISIONING_TLS_KEY_FILE is set (both or neither)',
      ],
    ];
  if (keyFile === undefined)
    return [
      [
        'PROVISIONING_TLS_KEY_FILE',
        'PROVISIONING_TLS_KEY_FILE is required when PROVISIONING_TLS_CERT_FILE is set (both or neither)',
      ],
    ];
  const cert = readFile('PROVISIONING_TLS_CERT_FILE', certFile, false, production);
  const key = readFile('PROVISIONING_TLS_KEY_FILE', keyFile, true, production);
  const problems: Problem[] = [];
  if (!Buffer.isBuffer(cert)) problems.push(cert);
  if (!Buffer.isBuffer(key)) problems.push(key);
  if (!Buffer.isBuffer(cert) || !Buffer.isBuffer(key)) return problems;
  try {
    new X509Certificate(cert);
  } catch {
    return [['PROVISIONING_TLS_CERT_FILE', 'PROVISIONING_TLS_CERT_FILE: not a PEM certificate']];
  }
  try {
    createSecureContext({ cert, key, minVersion: TLS_MIN_VERSION });
  } catch {
    return [
      [
        'PROVISIONING_TLS_KEY_FILE',
        'PROVISIONING_TLS_KEY_FILE: not a PEM private key for PROVISIONING_TLS_CERT_FILE',
      ],
    ];
  }
  return [];
}

/** Reads the pair for the receiver (after the config check passed). */
export function loadProvisioningTls(certFile: string, keyFile: string): ProvisioningTls {
  return { cert: readFileSync(certFile), key: readFileSync(keyFile) };
}
