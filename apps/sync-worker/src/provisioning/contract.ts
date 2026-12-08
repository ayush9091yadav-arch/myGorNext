import { Role } from '@mygronext/shared';
import { z } from 'zod';

/**
 * The provisioning wire contract (Xcelerate / Sales Connect -> portal-core). The written form,
 * with the shared golden vector, is docs/provisioning-contract.md; Sales Connect implements it.
 */
export const PROVISIONING_HEADERS = {
  keyId: 'x-provisioning-key-id',
  /** Unix seconds, decimal. */
  timestamp: 'x-provisioning-timestamp',
  /** A UUID, the same on every retry of one event. */
  eventId: 'x-provisioning-event-id',
  /** base64(HMAC-SHA256(key, keyId\ntimestamp\neventId\nrawBody)) */
  signature: 'x-provisioning-signature',
} as const;

export const MAX_BODY_BYTES = 256 * 1024;
export const MAX_FIRMS = 10;
export const EVENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PersonRef = z.string().min(1).max(64);
const Seq = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const Status = z.enum(['active', 'blocked']);

export const Membership = z.strictObject({
  cardCode: z.string().min(1).max(30),
  role: Role,
  status: Status,
});
export type Membership = z.infer<typeof Membership>;

export const UserUpsert = z.strictObject({
  type: z.literal('user.upsert'),
  personRef: PersonRef,
  seq: Seq,
  displayName: z.string().trim().min(1).max(100),
  mobile: z.string().regex(/^\+91[6-9]\d{9}$/),
  email: z.email().max(254).nullable(),
  status: Status,
  memberships: z
    .array(Membership)
    .max(MAX_FIRMS)
    .refine((ms) => new Set(ms.map((m) => m.cardCode)).size === ms.length, 'duplicate cardCode'),
  secondApprovalForMoreThan3Firms: z.boolean(),
});
export type UserUpsert = z.infer<typeof UserUpsert>;

export const UserLogoutAll = z.strictObject({
  type: z.literal('user.logout_all'),
  personRef: PersonRef,
  seq: Seq,
});
export type UserLogoutAll = z.infer<typeof UserLogoutAll>;

/**
 * Ruling 391: "Unlock myGroNext login" on the Partner User in Sales Connect. Lifts the number's
 * sign-in lock (both lanes) and forgets the wrong tries behind it, as the admin CLI's
 * number:unlock does. `unlockedBy` is the Sales Connect user who pressed it (a login id, for the
 * audit). Sessions and trusted devices are left as they are.
 */
export const UserUnlockLogin = z.strictObject({
  type: z.literal('user.unlock_login'),
  personRef: PersonRef,
  seq: Seq,
  unlockedBy: z.string().trim().min(1).max(140),
});
export type UserUnlockLogin = z.infer<typeof UserUnlockLogin>;

/** Owner 08-12-2026: at most this many brands on one brand login. */
export const MAX_BRANDS = 20;

/**
 * Owner 08-12-2026: a brand login (a Third Party Employee in Sales Connect, approved by the Credit
 * Head). Full current state, like user.upsert, but no stores: the brand codes the person may see
 * and the last day of access (the To Date, IST; null = none). personRef is the Third Party
 * Employee name and always starts `TPE-`, so it can never be taken for a Partner User.
 */
export const BrandUpsert = z.strictObject({
  type: z.literal('brand.upsert'),
  personRef: z.string().regex(/^TPE-[A-Za-z0-9._-]{1,60}$/),
  seq: Seq,
  displayName: z.string().trim().min(1).max(100),
  mobile: z.string().regex(/^\+91[6-9]\d{9}$/),
  email: z.email().max(254).nullable(),
  status: Status,
  brands: z
    .array(z.string().min(1).max(64))
    .min(1)
    .max(MAX_BRANDS)
    .refine((bs) => new Set(bs).size === bs.length, 'duplicate brand'),
  validUntil: z.iso.date().nullable(),
});
export type BrandUpsert = z.infer<typeof BrandUpsert>;
/**
 * Block-gaps ruling (08-12-2026): "Block store for everyone" in Sales Connect (Credit Head or System
 * Manager, a reason and the store code typed). Switches the store off (`core.firm.active = false`,
 * the same effect as the admin CLI `firm:deactivate`): everyone of the store is signed out of it at
 * once and its data is purged. Never reactivated automatically.
 */
export const FirmBlock = z.strictObject({
  type: z.literal('firm.block'),
  cardCode: z.string().min(1).max(30),
  seq: Seq,
  blockedBy: z.string().trim().min(1).max(140),
  reason: z.string().trim().min(1).max(500),
});
export type FirmBlock = z.infer<typeof FirmBlock>;

/** "Unblock store" (Credit Head only): held 24 h like every unblock, then the store is switched on. */
export const FirmUnblock = z.strictObject({
  type: z.literal('firm.unblock'),
  cardCode: z.string().min(1).max(30),
  seq: Seq,
  unblockedBy: z.string().trim().min(1).max(140),
  reason: z.string().trim().min(1).max(500),
});
export type FirmUnblock = z.infer<typeof FirmUnblock>;

export const StatusList = z.strictObject({
  type: z.literal('status.list'),
  generatedAt: z.iso.datetime({ offset: true }),
  users: z.array(z.strictObject({ personRef: PersonRef, seq: Seq, status: Status })).max(1000),
});
export type StatusList = z.infer<typeof StatusList>;

export const ProvisioningEvent = z.discriminatedUnion('type', [
  UserUpsert,
  BrandUpsert,
  UserLogoutAll,
  UserUnlockLogin,
  FirmBlock,
  FirmUnblock,
  StatusList,
]);
export type ProvisioningEvent = z.infer<typeof ProvisioningEvent>;

/** Every outcome is a 2xx body `{ outcome, reason? }`. */
export type Outcome = 'applied' | 'held' | 'quarantined' | 'rejected' | 'duplicate';

/** The fixed quarantine reason codes (codes, never personal data: alert emails may carry them). */
export const QUARANTINE_REASONS = [
  'firm_not_activated',
  'firm_unknown_in_sap',
  'firm_groups_differ',
  'second_approval_required',
  'mobile_in_use',
  'new_user_cap',
  'contact_change_cap',
] as const;
export type QuarantineReason = (typeof QUARANTINE_REASONS)[number];

/** Fixed alert reason codes that may appear in an alert email: the quarantine reasons and more. */
export const ALERT_REASON_CODES = [...QUARANTINE_REASONS, 'admin_block_kept'] as const;
