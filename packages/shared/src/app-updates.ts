import { z } from 'zod';

/**
 * Ruling 512: the layout and rules of our own signed-update store, shared by the offline
 * publisher (apps/mobile/scripts/ota-publish.ts) and the read-only server route
 * (apps/api/src/app-updates). The publisher writes this folder, an operator copies it to the
 * server, the API only reads it.
 *
 *   <root>/assets/<sha256 base64url>                      content-addressed files, immutable
 *   <root>/updates/<channel>/<runtime>/<platform>/current.json      {"id": "<update id>"}
 *   <root>/updates/<channel>/<runtime>/<platform>/<id>/manifest.json   the signed bytes (or directive.json)
 *   <root>/updates/<channel>/<runtime>/<platform>/<id>/signature.txt   the expo-signature value
 *   <root>/updates/<channel>/<runtime>/<platform>/<id>/meta.json       UpdateMeta
 */
export const UPDATE_CHANNELS = ['staging', 'production'] as const;
export type UpdateChannel = (typeof UPDATE_CHANNELS)[number];
export const UPDATE_PLATFORMS = ['ios', 'android'] as const;
export type UpdatePlatform = (typeof UPDATE_PLATFORMS)[number];

/** The app version (runtimeVersion policy appVersion): plain x.y.z. */
export const RUNTIME_VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
export const UPDATE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Base64url of a SHA-256 digest: exactly 43 characters. */
export const ASSET_HASH_RE = /^[A-Za-z0-9_-]{43}$/;

export const UPDATES_MANIFEST_ROUTE = 'public/app-updates/manifest';
export const UPDATES_ASSETS_ROUTE = 'public/app-updates/assets';

export const EXPO_SIGNATURE_KEY_ID = 'main';
export const EXPO_SIGNATURE_ALG = 'rsa-v1_5-sha256';

export const UpdateMeta = z.object({
  id: z.string().regex(UPDATE_ID_RE),
  /** One publish (or rollback) makes one update per platform; they share this group id. */
  group: z.string().regex(UPDATE_ID_RE),
  kind: z.enum(['manifest', 'rollBackToEmbedded']),
  createdAt: z.iso.datetime(),
  /** Staged rollout: the share of devices that get this update, 1 to 100. */
  rolloutPercent: z.number().int().min(1).max(100),
  message: z.string().max(500),
  channel: z.enum(UPDATE_CHANNELS),
  runtimeVersion: z.string().regex(RUNTIME_VERSION_RE),
  platform: z.enum(UPDATE_PLATFORMS),
  /** For a rollback that republishes an earlier bundle: the group it copied. */
  republishOfGroup: z.string().regex(UPDATE_ID_RE).optional(),
});
export type UpdateMeta = z.infer<typeof UpdateMeta>;

/** The folder of one channel, runtime version and platform, relative to the store root. */
export function updateTripleDir(
  channel: UpdateChannel,
  runtimeVersion: string,
  platform: UpdatePlatform,
): string {
  return `updates/${channel}/${runtimeVersion}/${platform}`;
}

/** The `expo-signature` header value for a base64 RSA signature. */
export function expoSignatureValue(signatureBase64: string): string {
  return `sig="${signatureBase64}", keyid="${EXPO_SIGNATURE_KEY_ID}", alg="${EXPO_SIGNATURE_ALG}"`;
}

/** A stable 0 to 99 bucket for one device and one update (32-bit FNV-1a). */
export function rolloutBucket(clientId: string, updateId: string): number {
  let h = 0x811c9dc5;
  const s = `${updateId}:${clientId}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % 100;
}

/**
 * Whether a device is in the staged rollout of an update. No client id (an old client, or none
 * sent): served to all, as the owner decided. 100 percent is everyone.
 */
export function inRollout(
  percent: number,
  clientId: string | undefined,
  updateId: string,
): boolean {
  if (percent >= 100 || clientId === undefined) return true;
  return rolloutBucket(clientId, updateId) < percent;
}
