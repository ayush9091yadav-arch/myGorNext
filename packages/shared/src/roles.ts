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
]);
export type Permission = z.infer<typeof Permission>;

const ALL: readonly Permission[] = Permission.options;

export const PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  owner: ALL,
  accounts: ALL,
  purchaser: ['credit.view', 'deliveries.view', 'documents.list', 'documents.pdf', 'self.manage'],
  viewer: ['credit.view', 'deliveries.view', 'documents.list', 'self.manage'],
};

export function can(role: Role, p: Permission): boolean {
  return PERMISSIONS[role].includes(p);
}
