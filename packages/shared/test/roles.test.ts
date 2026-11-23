import { describe, expect, test } from 'vitest';
import { PERMISSIONS, Permission, Role, can } from '../src/index.js';

describe('roles and permissions', () => {
  test('permission map matches security design §5', () => {
    expect(can('purchaser', 'receipts.view')).toBe(false);
    expect(can('purchaser', 'documents.pdf')).toBe(true);
    expect(can('viewer', 'documents.pdf')).toBe(false);
    expect(can('viewer', 'documents.list')).toBe(true);
    for (const r of Role.options) expect(can(r, 'credit.view')).toBe(true);
  });

  test('owner holds every permission; accounts every one but prices and orders', () => {
    expect([...PERMISSIONS.owner].sort()).toEqual([...Permission.options].sort());
    expect([...PERMISSIONS.accounts].sort()).toEqual(
      Permission.options
        .filter(
          (p) => !['catalogue.price', 'orders.place', 'orders.view', 'letters.view'].includes(p),
        )
        .sort(),
    );
  });

  test('only owner and purchaser may order or see orders (plan 13, Ruling 241)', () => {
    for (const p of ['orders.place', 'orders.view'] as const)
      expect(Role.options.filter((r) => can(r, p))).toEqual(['owner', 'purchaser']);
  });

  test('only owner and purchaser see letters (Ruling 401)', () => {
    expect(Role.options.filter((r) => can(r, 'letters.view'))).toEqual(['owner', 'purchaser']);
  });

  test('only owner and purchaser can see prices', () => {
    expect(Role.options.filter((r) => can(r, 'catalogue.price'))).toEqual(['owner', 'purchaser']);
  });

  test('every role can view the catalogue', () => {
    for (const r of Role.options) expect(can(r, 'catalogue.view')).toBe(true);
  });

  test('purchaser and viewer lists are exact', () => {
    expect(PERMISSIONS.purchaser).toEqual([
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
    ]);
    expect(PERMISSIONS.viewer).toEqual([
      'credit.view',
      'deliveries.view',
      'documents.list',
      'self.manage',
      'catalogue.view',
      'team.view',
      'issues.report',
      'notifications.view',
      'announcements.view',
    ]);
    expect(can('viewer', 'receipts.view')).toBe(false);
  });

  test('Ruling 411: every role sees the announcement bar', () => {
    expect(Role.options.filter((r) => can(r, 'announcements.view'))).toEqual(Role.options);
  });

  test('Ruling 399: no ledger permission; receipts.view keeps the old ledger audience', () => {
    expect(Permission.options.filter((p) => p.startsWith('ledger'))).toEqual([]);
    expect(Role.options.filter((r) => can(r, 'receipts.view'))).toEqual(['owner', 'accounts']);
  });
});
