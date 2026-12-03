// FROZEN copy of what the installed 1.0.1 apps parse (main 212a43d, packages/shared/src/notifications.ts).
// Do not edit to follow the code: this file is the compatibility contract of test/old-app-compat.test.ts.
// A new value in an answer these schemas read makes the installed app reject the whole answer.
import { z } from 'zod';

const withAsOf = <T extends z.ZodTypeAny>(s: T) => z.object({ data: s, asOf: z.iso.datetime() });
const NOTIFY_LIST_MAX = 50;
const NOTIFY_COUNT_CAP = 99;

export const NotificationKind = z.enum([
  'invoice',
  'credit_note',
  'receipt',
  'offer',
  'launch',
  'dispatched',
  'delivered',
  // Plan 13 (Ruling 259): an order request's state, in the in-app list only.
  'order',
  // Ruling 405: GroNext replied to, or closed, a partner's request for help on an order.
  'issue',
  // Ruling 401: a new letter (GroNext or a brand), in the in-app list only.
  'letter',
]);

export const NotifyCategory = z.enum([
  'documents',
  'payments',
  'offers',
  'launches',
  'deliveries',
  'orders',
]);

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const QuietHours = z
  .strictObject({ from: z.string().regex(HHMM), to: z.string().regex(HHMM) })
  .refine((q) => q.from !== q.to, 'quiet hours need two different times');

export const NotificationLink = z.discriminatedUnion('page', [
  z.object({ page: z.literal('documents'), number: z.string().min(1).max(30) }),
  // Ruling 399: a receipt opens Outstanding (there is no ledger page any more).
  z.object({ page: z.literal('outstanding') }),
  z.object({ page: z.literal('offer'), id: z.uuid() }),
  z.object({ page: z.literal('product'), id: z.uuid() }),
  z.object({ page: z.literal('deliveries') }),
  // Plan 13: an order notice opens the order.
  z.object({ page: z.literal('order'), id: z.uuid() }),
  // Ruling 401: a letter notice opens the letter.
  z.object({ page: z.literal('letter'), id: z.uuid() }),
]);

export const Notification = z.object({
  id: z.uuid(),
  kind: NotificationKind,
  title: z.string(),
  body: z.string(),
  at: z.iso.datetime(),
  read: z.boolean(),
  link: NotificationLink,
});

export const NotificationsResponse = withAsOf(
  z.object({ items: z.array(Notification), unread: z.number().int().min(0) }),
);

export const NotificationCountResponse = z.object({
  data: z.object({ unread: z.number().int().min(0).max(NOTIFY_COUNT_CAP) }),
});

export const NotifyPrefs = z.strictObject({
  on: z
    .array(NotifyCategory)
    .max(NotifyCategory.options.length)
    .refine((a) => new Set(a).size === a.length, 'each group once'),
  quiet: QuietHours.nullable(),
  /** Ruling 457: "Show amounts in notifications" (push only). Absent = leave it as stored. */
  amounts: z.boolean().optional(),
});

export const NotifyPrefsResponse = z.object({
  data: NotifyPrefs.safeExtend({
    /** The groups this person's role can have, in order. */
    categories: z.array(NotifyCategory),
  }),
});
