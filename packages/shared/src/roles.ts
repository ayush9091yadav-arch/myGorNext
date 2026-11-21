import { z } from 'zod';

export const Role = z.enum(['owner', 'accounts', 'purchaser', 'viewer']);
export type Role = z.infer<typeof Role>;

export const Permission = z.enum([
  'credit.view',
  'deliveries.view',
  'documents.list',
  'documents.pdf',
  'ledger.view',
  'ledger.pdf',
  'self.manage',
  'catalogue.view',
  'catalogue.price',
]);
export type Permission = z.infer<typeof Permission>;

const ALL: readonly Permission[] = Permission.options;

/**
 * Accounts is listed out (not ALL) so a new permission is never granted to it by default.
 * `catalogue.price` is Owner and Purchaser only (decision 102).
 */
export const PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  owner: ALL,
  accounts: [
    'credit.view',
    'deliveries.view',
    'documents.list',
    'documents.pdf',
    'ledger.view',
    'ledger.pdf',
    'self.manage',
    'catalogue.view',
  ],
  purchaser: [
    'credit.view',
    'deliveries.view',
    'documents.list',
    'documents.pdf',
    'self.manage',
    'catalogue.view',
    'catalogue.price',
  ],
  viewer: ['credit.view', 'deliveries.view', 'documents.list', 'self.manage', 'catalogue.view'],
};

export function can(role: Role, p: Permission): boolean {
  return PERMISSIONS[role].includes(p);
}
