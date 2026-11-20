import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import {
  ApiErrorBody,
  BRAND,
  CSRF_HEADER,
  DocType,
  HomeCreditResponse,
  PRICE_ON_REQUEST_NLC,
  SESSION_COOKIE,
  withAsOf,
} from '../src/index.js';

describe('contracts', () => {
  test('HomeCreditResponse requires asOf', () => {
    expect(HomeCreditResponse.safeParse({ data: { outstanding: 0, overdue: 0 } }).success).toBe(
      false,
    );
  });

  test('HomeCreditResponse accepts data with ISO asOf', () => {
    const ok = HomeCreditResponse.safeParse({
      data: { outstanding: 40, overdue: 5 },
      asOf: '2026-11-18T10:00:00.000Z',
    });
    expect(ok.success).toBe(true);
    expect(
      HomeCreditResponse.safeParse({
        data: { outstanding: 0, overdue: 0 },
        asOf: 'yesterday',
      }).success,
    ).toBe(false);
  });

  test('HomeCreditResponse rejects a credit limit or available credit (never sent to partners)', () => {
    for (const extra of [{ creditLimit: 1 }, { availableCredit: 1 }, { credit_limit: 1 }]) {
      expect(
        HomeCreditResponse.safeParse({
          data: { outstanding: 0, overdue: 0, ...extra },
          asOf: '2026-11-18T10:00:00.000Z',
        }).success,
      ).toBe(false);
    }
  });

  test('withAsOf wraps any schema', () => {
    const s = withAsOf(z.string());
    expect(s.safeParse({ data: 'x', asOf: '2026-11-18T10:00:00Z' }).success).toBe(true);
    expect(s.safeParse({ data: 1, asOf: '2026-11-18T10:00:00Z' }).success).toBe(false);
  });

  test('ApiErrorBody shape', () => {
    const body = { error: { code: 'forbidden', message: 'No', requestId: 'r1' } };
    expect(ApiErrorBody.safeParse(body).success).toBe(true);
    expect(ApiErrorBody.safeParse({ error: { code: 'x', message: 'y' } }).success).toBe(false);
  });

  test('ApiErrorBody details may carry asOf (data_stale), as an ISO time only', () => {
    const err = (details: unknown) => ({
      error: { code: 'data_stale', message: 'm', requestId: 'r1', details },
    });
    expect(ApiErrorBody.safeParse(err({ asOf: '2026-11-18T06:30:00.000Z' })).success).toBe(true);
    expect(ApiErrorBody.safeParse(err({ asOf: 'yesterday' })).success).toBe(false);
    expect(ApiErrorBody.safeParse(err({ firmId: 'x' })).success).toBe(false);
  });

  test('DocType codes', () => {
    expect(DocType.options).toEqual(['IN', 'CN', 'GR', 'RCT', 'JE', 'PS', 'DT']);
  });

  test('constants', () => {
    expect(BRAND).toEqual({ name: 'myGroNext', shortName: 'myGroNext' });
    expect(PRICE_ON_REQUEST_NLC).toBe(0);
    expect(CSRF_HEADER).toBe('x-portal-csrf');
    expect(SESSION_COOKIE).toBe('__Host-sid');
  });
});
