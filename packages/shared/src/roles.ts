import { z } from 'zod';

export const Role = z.enum(['owner', 'accounts', 'purchaser', 'viewer']);
export type Role = z.infer<typeof Role>;

export const Permission = z.enum([
  'credit.view',
  'deliveries.view',
  'documents.list',
  'documents.pdf',
  // Ruling 399: replaces ledger.view for the one thing it still covered, the receipt notice.
  'receipts.view',
  'self.manage',
  'catalogue.view',
  'catalogue.price',
  'team.view',
  'issues.report',
  'notifications.view',
  'orders.place',
  'orders.view',
  // Ruling 401: letters (scheme and brand letters may carry prices): the price roles only.
  'letters.view',
  // Ruling 411: the announcement bar, every role (it never carries a price).
  'announcements.view',
]);
export type Permission = z.infer<typeof Permission>;

const ALL: readonly Permission[] = Permission.options;

/**
 * Accounts is listed out (not ALL) so a new permission is never granted to it by default.
 * `catalogue.price` is Owner and Purchaser only (decision 102). `team.view` and `issues.report`
 * are every role's (ruling 142), and so is `notifications.view` (each kind is then filtered by
 * its own permission, Ruling 188). `orders.place` and `orders.view` are Owner and Purchaser only
 * (plan 13, Ruling 241; security design 5: "Catalogue, price, orders: Owner, Purchaser").
 * `letters.view` is Owner and Purchaser only (Ruling 401): a scheme or price-change letter can
 * carry prices, so it follows `catalogue.price`.
 * `announcements.view` is every role's (Ruling 411: the bar is how GroNext tells every dealer
 * about cut-offs and holidays; it never carries a price, a scheme value or an approval status).
 * Ruling 399 (owner 23-11-2026): no ledger in myGroNext, so no `ledger.*` permission;
 * `receipts.view` (the payment-received notice) keeps the old ledger audience, Owner and Accounts.
 */
export const PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  owner: ALL,
  accounts: [
    'credit.view',
    'deliveries.view',
    'documents.list',
    'documents.pdf',
    'receipts.view',
    'self.manage',
    'catalogue.view',
    'team.view',
    'issues.report',
    'notifications.view',
    'announcements.view',
  ],
  purchaser: [
    'credit.view',
    'deliveries.view',
    'documents.list',
    'documents.pdf',
    'self.manage',
    'catalogue.view',
    'catalogue.price',
    'team.view',
    'issues.report',
    'notifications.view',
    'orders.place',
    'orders.view',
    'letters.view',
    'announcements.view',
  ],
  viewer: [
    'credit.view',
    'deliveries.view',
    'documents.list',
    'self.manage',
    'catalogue.view',
    'team.view',
    'issues.report',
    'notifications.view',
    'announcements.view',
  ],
};

export function can(role: Role, p: Permission): boolean {
  return PERMISSIONS[role].includes(p);
}
