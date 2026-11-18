import { describe, expect, test } from 'vitest';
import { PERMISSIONS, Permission, Role, can } from '../src/index.js';

describe('roles and permissions', () => {
  test('permission map matches security design §5', () => {
    expect(PERMISSIONS.owner).toEqual(PERMISSIONS.accounts);
    expect(can('purchaser', 'ledger.view')).toBe(false);
    expect(can('purchaser', 'documents.pdf')).toBe(true);
    expect(can('viewer', 'documents.pdf')).toBe(false);
    expect(can('viewer', 'documents.list')).toBe(true);
    for (const r of Role.options) expect(can(r, 'credit.view')).toBe(true);
  });

  test('owner and accounts hold every permission', () => {
    expect([...PERMISSIONS.owner].sort()).toEqual([...Permission.options].sort());
  });

  test('purchaser and viewer lists are exact', () => {
    expect(PERMISSIONS.purchaser).toEqual([
      'credit.view',
      'deliveries.view',
      'documents.list',
      'documents.pdf',
      'self.manage',
    ]);
    expect(PERMISSIONS.viewer).toEqual([
      'credit.view',
      'deliveries.view',
      'documents.list',
      'self.manage',
    ]);
    expect(can('viewer', 'ledger.pdf')).toBe(false);
  });
});
