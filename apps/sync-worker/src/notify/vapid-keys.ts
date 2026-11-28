import { createECDH } from 'node:crypto';

/**
 * Ruling 308: a new VAPID pair in base64url. The private scalar is padded to 32 bytes (Node drops
 * leading zero bytes, about one key in 256).
 */
export function vapidPair(): { publicKey: string; privateKey: string } {
  const e = createECDH('prime256v1');
  e.generateKeys();
  const raw = e.getPrivateKey();
  const priv = Buffer.concat([Buffer.alloc(32 - raw.length), raw]);
  return { publicKey: e.getPublicKey('base64url'), privateKey: priv.toString('base64url') };
}

/** The two core.env lines. Printed, never stored. */
export function vapidKeyLines(): string[] {
  const p = vapidPair();
  return [`WEB_PUSH_VAPID_PUBLIC_KEY=${p.publicKey}`, `WEB_PUSH_VAPID_PRIVATE_KEY=${p.privateKey}`];
}
