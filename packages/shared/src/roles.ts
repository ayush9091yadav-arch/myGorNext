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
  'team.view',
  'issues.report',
]);
export type Permission = z.infer<typeof Permission>;

const ALL: readonly Permission[] = Permission.options;

/**
 * Accounts is listed out (not ALL) so a new permission is never granted to it by default.
 * `catalogue.price` is Owner and Purchaser only (decision 102). `team.view` and `issues.report`
 * are every role's (ruling 142).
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
    'team.view',
    'issues.report',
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
  ],
  viewer: [
    'credit.view',
    'deliveries.view',
    'documents.list',
    'self.manage',
    'catalogue.view',
    'team.view',
    'issues.report',
  ],
};

export function can(role: Role, p: Permission): boolean {
  return PERMISSIONS[role].includes(p);
}
