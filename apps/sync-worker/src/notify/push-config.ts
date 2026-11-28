import { createECDH, createPrivateKey } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isIP } from 'node:net';
import { isAbsolute, resolve, sep } from 'node:path';
import { P256DH_RE } from '@mygronext/shared';

/**
 * Plan 15 push settings (Rulings 305, 308, 328, 329). Messages name keys, never values or paths.
 * No PILOT_READ_ONLY rule here (Ruling 305: push may be on in the pilot).
 */

export type AppPushConfig =
  | { mode: 'off' }
  | { mode: 'fake' }
  | {
      mode: 'direct';
      fcmServiceAccountFile: string;
      apns: {
        keyFile: string;
        keyId: string;
        teamId: string;
        bundleId: string;
        env: 'production' | 'sandbox';
      };
    };
export type WebPushConfig =
  | { mode: 'off' }
  | { mode: 'fake' }
  | { mode: 'vapid'; publicKey: string; privateKey: string; subject: string };
export interface PushConfig {
  app: AppPushConfig;
  web: WebPushConfig;
}

export const APP_PUSH_KEYS = [
  'FCM_SERVICE_ACCOUNT_FILE',
  'APNS_KEY_FILE',
  'APNS_KEY_ID',
  'APNS_TEAM_ID',
  'APNS_BUNDLE_ID',
] as const;
export const WEB_PUSH_KEYS = [
  'WEB_PUSH_VAPID_PUBLIC_KEY',
  'WEB_PUSH_VAPID_PRIVATE_KEY',
  'WEB_PUSH_SUBJECT',
] as const;

const APPLE_ID = /^[A-Z0-9]{10}$/;
const BUNDLE_ID = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const VAPID_PRIVATE = /^[A-Za-z0-9_-]{43}$/;

/** The repository root: apps/sync-worker/{src,dist}/notify -> four levels up. */
const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

/** The service account fields the FCM sender needs (Ruling 328). */
export interface ServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  tokenUri: string;
}

/** Parses a Firebase service-account JSON, or null when it is not one. */
export function parseServiceAccount(text: string): ServiceAccount | null {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof j !== 'object' || j === null) return null;
  const o = j as Record<string, unknown>;
  const s = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : '');
  const projectId = s('project_id');
  const clientEmail = s('client_email');
  const privateKey = s('private_key');
  const tokenUri = s('token_uri') || 'https://oauth2.googleapis.com/token';
  if (o['type'] !== 'service_account') return null;
  if (!/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/.test(projectId)) return null;
  if (!/^[^@\s]+@[^@\s]+$/.test(clientEmail)) return null;
  if (tokenUri !== 'https://oauth2.googleapis.com/token') return null;
  try {
    if (createPrivateKey(privateKey).asymmetricKeyType !== 'rsa') return null;
  } catch {
    return null;
  }
  return { projectId, clientEmail, privateKey, tokenUri };
}

/** True when the text is a PKCS 8 EC P-256 private key (an APNs `.p8`). */
export function isApnsKey(text: string): boolean {
  try {
    const k = createPrivateKey(text);
    return k.asymmetricKeyType === 'ec' && k.asymmetricKeyDetails?.namedCurve === 'prime256v1';
  } catch {
    return false;
  }
}

/**
 * Ruling 329: a key kept as a file. Null when fine: an absolute path outside the repository to a
 * readable regular file of the right kind; in production not readable by group or others.
 */
export function secretFileProblem(
  key: string,
  path: string,
  kind: 'service_account' | 'apns_key',
  production: boolean,
): string | null {
  if (!isAbsolute(path)) return `${key} must be an absolute path`;
  let real: string;
  let text: string;
  try {
    real = realpathSync(path);
    const st = statSync(real);
    if (!st.isFile()) return `${key}: the file cannot be read`;
    if (production && (st.mode & 0o077) !== 0)
      return `${key}: the file is readable by group or others (chmod 600)`;
    text = readFileSync(real, 'utf8');
  } catch {
    return `${key}: the file cannot be read`;
  }
  if (real === REPO_ROOT || real.startsWith(REPO_ROOT + sep))
    return `${key} must be outside the repository`;
  if (kind === 'service_account' && parseServiceAccount(text) === null)
    return `${key}: not a service account JSON with a project id, client e-mail and RSA key`;
  if (kind === 'apns_key' && !isApnsKey(text)) return `${key}: not an APNs .p8 key (EC P-256)`;
  return null;
}

/** Ruling 308: the VAPID subject is an https address of a real host. */
export function subjectProblem(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return 'WEB_PUSH_SUBJECT must be an https address';
  }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== 'https:') return 'WEB_PUSH_SUBJECT must be an https address';
  if (u.username !== '' || u.password !== '') return 'WEB_PUSH_SUBJECT must have no user part';
  if (
    host === 'localhost' ||
    isIP(host.replace(/^\[|\]$/g, '')) !== 0 ||
    host.endsWith('.invalid') ||
    host.endsWith('.localhost') ||
    /(^|\.)example(\.[a-z]+)?$/.test(host) ||
    !host.includes('.')
  )
    return 'WEB_PUSH_SUBJECT must name a real host of the portal';
  return null;
}

/** True when the base64url private key makes the base64url public key (P-256). */
export function vapidPairMatches(publicKey: string, privateKey: string): boolean {
  try {
    const e = createECDH('prime256v1');
    e.setPrivateKey(Buffer.from(privateKey, 'base64url'));
    return e.getPublicKey('base64url') === publicKey;
  } catch {
    return false;
  }
}

export interface PushEnv {
  NOTIFY_PUSH: 'off' | 'fake' | 'direct';
  FCM_SERVICE_ACCOUNT_FILE?: string | undefined;
  APNS_KEY_FILE?: string | undefined;
  APNS_KEY_ID?: string | undefined;
  APNS_TEAM_ID?: string | undefined;
  APNS_BUNDLE_ID?: string | undefined;
  APNS_ENV?: 'production' | 'sandbox' | undefined;
  WEB_PUSH: 'off' | 'fake' | 'vapid';
  WEB_PUSH_VAPID_PUBLIC_KEY?: string | undefined;
  WEB_PUSH_VAPID_PRIVATE_KEY?: string | undefined;
  WEB_PUSH_SUBJECT?: string | undefined;
}

/** Every push problem as [key, message]. */
export function pushProblems(v: PushEnv, devOrTest: boolean): [string, string][] {
  const out: [string, string][] = [];
  const issue = (k: string, m: string) => out.push([k, m]);
  if (v.NOTIFY_PUSH === 'fake' && !devOrTest)
    issue('NOTIFY_PUSH', 'NOTIFY_PUSH=fake is allowed only in development or test');
  if (v.WEB_PUSH === 'fake' && !devOrTest)
    issue('WEB_PUSH', 'WEB_PUSH=fake is allowed only in development or test');
  if (v.NOTIFY_PUSH !== 'direct') {
    for (const k of [...APP_PUSH_KEYS, 'APNS_ENV'] as const)
      if (v[k] !== undefined) issue(k, `${k} is used only when NOTIFY_PUSH is direct`);
  } else {
    for (const k of APP_PUSH_KEYS)
      if (v[k] === undefined) issue(k, `${k} is required when NOTIFY_PUSH is direct`);
    if (v.FCM_SERVICE_ACCOUNT_FILE !== undefined) {
      const p = secretFileProblem(
        'FCM_SERVICE_ACCOUNT_FILE',
        v.FCM_SERVICE_ACCOUNT_FILE,
        'service_account',
        !devOrTest,
      );
      if (p !== null) issue('FCM_SERVICE_ACCOUNT_FILE', p);
    }
    if (v.APNS_KEY_FILE !== undefined) {
      const p = secretFileProblem('APNS_KEY_FILE', v.APNS_KEY_FILE, 'apns_key', !devOrTest);
      if (p !== null) issue('APNS_KEY_FILE', p);
    }
    if (v.APNS_KEY_ID !== undefined && !APPLE_ID.test(v.APNS_KEY_ID))
      issue('APNS_KEY_ID', 'APNS_KEY_ID must be the 10-character key id');
    if (v.APNS_TEAM_ID !== undefined && !APPLE_ID.test(v.APNS_TEAM_ID))
      issue('APNS_TEAM_ID', 'APNS_TEAM_ID must be the 10-character team id');
    if (v.APNS_BUNDLE_ID !== undefined && !BUNDLE_ID.test(v.APNS_BUNDLE_ID))
      issue('APNS_BUNDLE_ID', 'APNS_BUNDLE_ID must be a bundle id such as in.gronext.my');
  }
  if (v.WEB_PUSH !== 'vapid') {
    for (const k of WEB_PUSH_KEYS)
      if (v[k] !== undefined) issue(k, `${k} is used only when WEB_PUSH is vapid`);
  } else {
    for (const k of WEB_PUSH_KEYS)
      if (v[k] === undefined) issue(k, `${k} is required when WEB_PUSH is vapid`);
    const pub = v.WEB_PUSH_VAPID_PUBLIC_KEY;
    const priv = v.WEB_PUSH_VAPID_PRIVATE_KEY;
    if (pub !== undefined && !P256DH_RE.test(pub))
      issue('WEB_PUSH_VAPID_PUBLIC_KEY', 'WEB_PUSH_VAPID_PUBLIC_KEY must be 65 bytes in base64url');
    if (priv !== undefined && !VAPID_PRIVATE.test(priv))
      issue(
        'WEB_PUSH_VAPID_PRIVATE_KEY',
        'WEB_PUSH_VAPID_PRIVATE_KEY must be 32 bytes in base64url',
      );
    else if (
      pub !== undefined &&
      priv !== undefined &&
      P256DH_RE.test(pub) &&
      !vapidPairMatches(pub, priv)
    )
      issue(
        'WEB_PUSH_VAPID_PRIVATE_KEY',
        'WEB_PUSH_VAPID_PRIVATE_KEY does not match WEB_PUSH_VAPID_PUBLIC_KEY',
      );
    if (v.WEB_PUSH_SUBJECT !== undefined) {
      const p = subjectProblem(v.WEB_PUSH_SUBJECT);
      if (p !== null) issue('WEB_PUSH_SUBJECT', p);
    }
  }
  return out;
}

export function pushConfigOf(v: PushEnv): PushConfig {
  return {
    app:
      v.NOTIFY_PUSH === 'direct'
        ? {
            mode: 'direct',
            fcmServiceAccountFile: v.FCM_SERVICE_ACCOUNT_FILE ?? '',
            apns: {
              keyFile: v.APNS_KEY_FILE ?? '',
              keyId: v.APNS_KEY_ID ?? '',
              teamId: v.APNS_TEAM_ID ?? '',
              bundleId: v.APNS_BUNDLE_ID ?? '',
              env: v.APNS_ENV ?? 'production',
            },
          }
        : { mode: v.NOTIFY_PUSH },
    web:
      v.WEB_PUSH === 'vapid'
        ? {
            mode: 'vapid',
            publicKey: v.WEB_PUSH_VAPID_PUBLIC_KEY ?? '',
            privateKey: v.WEB_PUSH_VAPID_PRIVATE_KEY ?? '',
            subject: v.WEB_PUSH_SUBJECT ?? '',
          }
        : { mode: v.WEB_PUSH },
  };
}
